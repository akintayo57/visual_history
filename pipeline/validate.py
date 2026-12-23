#!/usr/bin/env python3
"""
Step 2 of pipeline: Enforce Pydantic v2 schema validation, EPSG:4326 CRS bounds,
foreign-key integrity (territory_pcode, estate_pcode, source_id), duplicate estate
name flagging within the same territory, and spatial containment checks.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

from shapely.geometry import Point, shape
from shapely.validation import make_valid

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from pipeline.common import normalize_name  # noqa: E402
from schema.models import (  # noqa: E402
    ArchivalSource,
    EstatePointFeature,
    EstatePolygonFeature,
    LineageEvent,
    TerritoryFeature,
)


def validate_staging(staging_dir: Path, strict_warnings: bool = False) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []

    terr_raw = json.loads((staging_dir / "territories.geojson").read_text(encoding="utf-8"))
    pts_raw = json.loads((staging_dir / "estates_points.geojson").read_text(encoding="utf-8"))
    polys_raw = json.loads((staging_dir / "estates_polygons.geojson").read_text(encoding="utf-8"))
    src_raw = json.loads((staging_dir / "sources.json").read_text(encoding="utf-8"))
    lineage_path = staging_dir / "lineage_events.json"
    lineage_raw = json.loads(lineage_path.read_text(encoding="utf-8")) if lineage_path.exists() else []

    # 1. Layer D: Sources
    source_ids: set[str] = set()
    for idx, s in enumerate(src_raw):
        try:
            model = ArchivalSource.model_validate(s)
            if model.source_id in source_ids:
                errors.append(f"Duplicate source_id: {model.source_id}")
            source_ids.add(model.source_id)
        except Exception as exc:
            errors.append(f"sources[{idx}] schema error: {exc}")

    # 2. Layer A: Territories
    territory_pcodes: set[str] = set()
    territory_geoms: dict[str, object] = {}
    for idx, feat in enumerate(terr_raw.get("features", [])):
        try:
            model = TerritoryFeature.model_validate(feat)
            tp = model.properties.territory_pcode
            if tp in territory_pcodes:
                errors.append(f"Duplicate territory_pcode: {tp}")
            territory_pcodes.add(tp)
            if model.geometry is not None:
                # 0.06 deg coastal/river tolerance for historical boundary digitization
                territory_geoms[tp] = make_valid(shape(feat["geometry"])).buffer(0.06)
        except Exception as exc:
            errors.append(f"territories[{idx}] schema error: {exc}")

    # 3. Layer B: Estates Points
    estate_pcodes: set[str] = set()
    names_per_territory: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    out_of_bounds_count = 0

    for idx, feat in enumerate(pts_raw.get("features", [])):
        try:
            model = EstatePointFeature.model_validate(feat)
            p = model.properties
            if p.estate_pcode in estate_pcodes:
                errors.append(f"Duplicate estate_pcode: {p.estate_pcode}")
            estate_pcodes.add(p.estate_pcode)

            # FK -> Layer A
            if p.territory_pcode not in territory_pcodes:
                errors.append(f"{p.estate_pcode}: missing territory_pcode FK '{p.territory_pcode}'")

            # FK -> Layer D
            for sid in p.primary_source_ids:
                if sid not in source_ids:
                    errors.append(f"{p.estate_pcode}: missing source_id FK '{sid}'")

            # Consistency between geometry and geocode_confidence
            if model.geometry is None and p.geocode_confidence.value != "unlocated":
                errors.append(f"{p.estate_pcode}: null geometry must have geocode_confidence='unlocated'")
            if model.geometry is not None and p.geocode_confidence.value == "unlocated":
                errors.append(f"{p.estate_pcode}: non-null geometry cannot have geocode_confidence='unlocated'")

            # Spatial bounds check against parent territory MultiPolygon
            if model.geometry is not None and p.territory_pcode in territory_geoms:
                lon, lat = model.geometry.coordinates
                if not territory_geoms[p.territory_pcode].contains(Point(lon, lat)):
                    out_of_bounds_count += 1
                    warnings.append(
                        f"Out-of-bounds point: {p.estate_pcode} ({p.name}) at ({lat}, {lon}) outside {p.territory_pcode}"
                    )

            names_per_territory[p.territory_pcode][normalize_name(p.name)].append(p.estate_pcode)
        except Exception as exc:
            errors.append(f"estates_points[{idx}] schema error: {exc}")

    # Flag duplicate normalized names within the same territory (distinguishing known homonyms)
    dup_name_groups = 0
    for tp, name_map in names_per_territory.items():
        for nkey, pcodes in name_map.items():
            if len(pcodes) > 1:
                dup_name_groups += 1
                warnings.append(
                    f"Same-territory duplicate normalized name in {tp}: '{nkey}' -> {', '.join(pcodes)}"
                )

    # 4. Layer C: Estates Polygons
    footprint_ids: set[str] = set()
    for idx, feat in enumerate(polys_raw.get("features", [])):
        try:
            model = EstatePolygonFeature.model_validate(feat)
            p = model.properties
            if p.footprint_id in footprint_ids:
                errors.append(f"Duplicate footprint_id: {p.footprint_id}")
            footprint_ids.add(p.footprint_id)
            if p.estate_pcode not in estate_pcodes:
                errors.append(f"{p.footprint_id}: missing estate_pcode FK '{p.estate_pcode}'")
        except Exception as exc:
            errors.append(f"estates_polygons[{idx}] schema error: {exc}")

    # 5. Layer E: Lineage Events (optional)
    ward_ids: set[str] = set()
    wards_path = REPO_ROOT / "public" / "data" / "context" / "guyana-municipal-wards.geojson"
    if wards_path.exists():
        for wf in json.loads(wards_path.read_text(encoding="utf-8")).get("features", []):
            wid = wf.get("properties", {}).get("ward_id")
            if wid:
                ward_ids.add(wid)

    event_ids: set[str] = set()
    for idx, ev in enumerate(lineage_raw):
        try:
            model = LineageEvent.model_validate(ev)
            if model.event_id in event_ids:
                errors.append(f"Duplicate lineage event_id: {model.event_id}")
            event_ids.add(model.event_id)
            for sid in model.source_ids:
                if sid not in source_ids:
                    errors.append(f"{model.event_id}: missing source_id FK '{sid}'")
            for pc in model.source_pcodes:
                if pc not in estate_pcodes and pc not in ward_ids:
                    errors.append(f"{model.event_id}: unknown source_pcode '{pc}'")
            for pc in model.target_pcodes:
                if pc not in estate_pcodes and pc not in ward_ids:
                    errors.append(f"{model.event_id}: unknown target_pcode '{pc}'")
        except Exception as exc:
            errors.append(f"lineage_events[{idx}] schema error: {exc}")

    print(
        f"[validate] {staging_dir.name}: "
        f"{len(territory_pcodes)} territories, {len(estate_pcodes)} estates, "
        f"{len(footprint_ids)} footprints, {len(source_ids)} sources, {len(event_ids)} lineage_events | "
        f"errors={len(errors)}, warnings={len(warnings)} "
        f"(out_of_bounds={out_of_bounds_count}, same_territory_homonyms={dup_name_groups})"
    )
    for err in errors[:20]:
        print(f"  ERROR: {err}")
    for w in warnings[:10]:
        print(f"  WARN:  {w}")
    if len(warnings) > 10:
        print(f"  ... ({len(warnings) - 10} additional warnings logged)")

    if errors or (strict_warnings and warnings):
        raise SystemExit(1)
    return errors, warnings


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate staged Layers A–D.")
    parser.add_argument("--dataset", default="guyana")
    parser.add_argument("--strict-warnings", action="store_true")
    args = parser.parse_args()
    validate_staging(REPO_ROOT / "data" / "staging" / args.dataset, strict_warnings=args.strict_warnings)


if __name__ == "__main__":
    main()
