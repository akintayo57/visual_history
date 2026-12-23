#!/usr/bin/env python3
"""
Step 3 of pipeline: Export validated staging Layers A–D into web-ready GeoJSONs,
sources.json, manifest.json, and optional Parquet for bulk analytics.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from schema.models import RegistryManifest, TerritorySummary  # noqa: E402


def export_dataset(dataset: str, staging_dir: Path, out_dir: Path, write_parquet: bool = True) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)

    terr = json.loads((staging_dir / "territories.geojson").read_text(encoding="utf-8"))
    pts = json.loads((staging_dir / "estates_points.geojson").read_text(encoding="utf-8"))
    polys = json.loads((staging_dir / "estates_polygons.geojson").read_text(encoding="utf-8"))
    sources = json.loads((staging_dir / "sources.json").read_text(encoding="utf-8"))
    lineage_path = staging_dir / "lineage_events.json"
    lineage_events = (
        json.loads(lineage_path.read_text(encoding="utf-8")) if lineage_path.exists() else []
    )

    # Write compact web-ready GeoJSONs, sources.json & lineage_events.json
    (out_dir / "territories.geojson").write_text(
        json.dumps(terr, separators=(",", ":")), encoding="utf-8"
    )
    (out_dir / "estates_points.geojson").write_text(
        json.dumps(pts, separators=(",", ":")), encoding="utf-8"
    )
    (out_dir / "estates_polygons.geojson").write_text(
        json.dumps(polys, separators=(",", ":")), encoding="utf-8"
    )
    (out_dir / "sources.json").write_text(
        json.dumps(sources, indent=2) + "\n", encoding="utf-8"
    )
    (out_dir / "lineage_events.json").write_text(
        json.dumps(lineage_events, indent=2) + "\n", encoding="utf-8"
    )

    # Compute manifest metrics (count unique polygonized estates for coverage pct)
    pt_features = pts.get("features", [])
    poly_features = polys.get("features", [])
    poly_by_estate = {f["properties"]["estate_pcode"] for f in poly_features}

    counts_total = Counter()
    counts_located = Counter()
    counts_poly = Counter()
    for f in pt_features:
        tp = f["properties"]["territory_pcode"]
        ep = f["properties"]["estate_pcode"]
        counts_total[tp] += 1
        if f.get("geometry") is not None:
            counts_located[tp] += 1
        if ep in poly_by_estate:
            counts_poly[tp] += 1

    terr_summaries: list[TerritorySummary] = []
    for tf in terr.get("features", []):
        tp = tf["properties"]["territory_pcode"]
        total_t = counts_total[tp]
        poly_t = counts_poly[tp]
        terr_summaries.append(
            TerritorySummary(
                territory_pcode=tp,
                name=tf["properties"]["name"],
                region=tf["properties"]["region"],
                estate_count=total_t,
                located_count=counts_located[tp],
                polygon_count=poly_t,
                polygon_coverage_pct=round((poly_t / total_t * 100.0), 1) if total_t else 0.0,
            )
        )

    total_estates = len(pt_features)
    located_estates = sum(1 for f in pt_features if f.get("geometry") is not None)
    unique_poly_estates = len(poly_by_estate)

    manifest = RegistryManifest(
        dataset_name=dataset,
        era_label=terr["features"][0]["properties"]["era_label"] if terr["features"] else "1834 Emancipation Snapshot",
        built_at_utc=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        total_territories=len(terr.get("features", [])),
        total_estates=total_estates,
        located_estates=located_estates,
        unlocated_estates=total_estates - located_estates,
        total_polygons=len(poly_features),
        polygon_coverage_pct=round((unique_poly_estates / total_estates * 100.0), 1) if total_estates else 0.0,
        total_sources=len(sources),
        total_lineage_events=len(lineage_events),
        territories=terr_summaries,
    )
    (out_dir / "manifest.json").write_text(
        manifest.model_dump_json(indent=2) + "\n", encoding="utf-8"
    )

    # Optional Parquet export for bulk analytics (kept in data/exports/, not public web bundle)
    if write_parquet:
        parquet_dir = REPO_ROOT / "data" / "exports" / dataset
        parquet_dir.mkdir(parents=True, exist_ok=True)
        rows = []
        for f in pt_features:
            p = f["properties"]
            coords = f["geometry"]["coordinates"] if f.get("geometry") else [None, None]
            rows.append(
                {
                    "estate_pcode": p["estate_pcode"],
                    "territory_pcode": p["territory_pcode"],
                    "name": p["name"],
                    "alt_names": "|".join(p.get("alt_names") or []),
                    "lon": coords[0],
                    "lat": coords[1],
                    "estate_type": p["estate_type"],
                    "status": p["status"],
                    "valid_from": p["valid_from"],
                    "valid_to": p["valid_to"],
                    "geocode_confidence": p["geocode_confidence"],
                    "enslaved_count": p["enslaved_count"],
                    "primary_source_ids": "|".join(p.get("primary_source_ids") or []),
                    "has_polygon": p.get("has_polygon", False),
                }
            )
        pd.DataFrame(rows).to_parquet(parquet_dir / "estates_points.parquet", index=False)

    print(
        f"[export] {dataset} -> {out_dir.relative_to(REPO_ROOT)} | "
        f"estates={total_estates} (located={located_estates}), "
        f"polygons={len(poly_features)} ({manifest.polygon_coverage_pct}% coverage), "
        f"lineage_events={len(lineage_events)}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Export validated Layers A–D to web-ready artifacts.")
    parser.add_argument("--dataset", default="guyana")
    parser.add_argument("--out-dir", type=Path, default=None)
    args = parser.parse_args()

    out_dir = args.out_dir or (
        REPO_ROOT / "public" / "data" / "sample"
        if args.dataset == "sample"
        else REPO_ROOT / "public" / "data"
    )
    export_dataset(args.dataset, REPO_ROOT / "data" / "staging" / args.dataset, out_dir)


if __name__ == "__main__":
    main()
