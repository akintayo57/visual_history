#!/usr/bin/env python3
"""
Build and validate public/data/context/guyana-municipal-wards.geojson from
official GuyNode / Guyana Bureau of Statistics & GECOM municipal shapefiles
covering all 10 towns and cities in Guyana.
"""

from __future__ import annotations

import json
import re
import sys
import urllib.parse
import urllib.request
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import shapefile
from pyproj import Transformer
from shapely.geometry import mapping, shape
from shapely.ops import transform, unary_union
from shapely.validation import make_valid

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from pipeline.common import compute_area_hectares, to_multipolygon  # noqa: E402

RAW_DIR = REPO_ROOT / "data" / "staging" / "wards_raw"
OUT_PATH = REPO_ROOT / "public" / "data" / "context" / "guyana-municipal-wards.geojson"

GUYNODE_BASE = "https://guynode.com/"
USER_AGENT = "VisualHistoryAtlas/2.0 (+https://github.com/akintayo57/visual_history)"

# Guyana outer bounding box sanity bounds (EPSG:4326)
GUYANA_BBOX = (-61.6, 1.0, -56.2, 8.7)

WEB_MERCATOR_TO_WGS84 = Transformer.from_crs("EPSG:3857", "EPSG:4326", always_xy=True).transform


@dataclass(frozen=True)
class TownSourceSpec:
    zip_name: str
    municipality_id: str
    municipality_name: str
    region_number: int
    subdivision_type: str
    dissolve_by_name: bool = False


TOWN_SOURCES: list[TownSourceSpec] = [
    TownSourceSpec(
        zip_name="Georgetown_Districts.zip",
        municipality_id="georgetown",
        municipality_name="Georgetown",
        region_number=4,
        subdivision_type="Neighbourhood / Ward",
        dissolve_by_name=True,
    ),
    TownSourceSpec(
        zip_name="Linden_Census_Districts.zip",
        municipality_id="linden",
        municipality_name="Linden",
        region_number=10,
        subdivision_type="District / Neighbourhood",
    ),
    TownSourceSpec(
        zip_name="New_Amsterdam_Census_Districts.zip",
        municipality_id="new-amsterdam",
        municipality_name="New Amsterdam",
        region_number=6,
        subdivision_type="Ward / District",
    ),
    TownSourceSpec(
        zip_name="Anna_Regina.zip",
        municipality_id="anna-regina",
        municipality_name="Anna Regina",
        region_number=2,
        subdivision_type="Constituency",
    ),
    TownSourceSpec(
        zip_name="Municipality of Bartica.zip",
        municipality_id="bartica",
        municipality_name="Bartica",
        region_number=7,
        subdivision_type="Constituency",
    ),
    TownSourceSpec(
        zip_name="Corriverton.zip",
        municipality_id="corriverton",
        municipality_name="Corriverton",
        region_number=6,
        subdivision_type="Constituency",
    ),
    TownSourceSpec(
        zip_name="Rosehall.zip",
        municipality_id="rose-hall",
        municipality_name="Rose Hall",
        region_number=6,
        subdivision_type="Constituency",
    ),
    TownSourceSpec(
        zip_name="Maburama_Constituencies.zip",
        municipality_id="mabaruma",
        municipality_name="Mabaruma",
        region_number=1,
        subdivision_type="Constituency",
    ),
    TownSourceSpec(
        zip_name="LethemConstituencies.zip",
        municipality_id="lethem",
        municipality_name="Lethem",
        region_number=9,
        subdivision_type="Constituency",
    ),
    TownSourceSpec(
        zip_name="Mahdia.zip",
        municipality_id="mahdia",
        municipality_name="Mahdia",
        region_number=8,
        subdivision_type="Municipal Township",
    ),
]

# Clean known minor DBF truncation/typo artifacts while keeping official names faithful
NAME_CLEANUPS: dict[str, str] = {
    "Mabaruma Township/ Mabaruma Compound/Broomes Estat": "Mabaruma Township / Compound / Broomes Estate",
    "Mabarum Settlement /Barimanobo": "Mabaruma Settlement / Barimanobo",
    "Moco Moco / Manar1 (Culvert City)": "Moco Moco / Manari (Culvert City)",
    "Moco Moco / Lethem/Takutu / Wind Milll Rd": "Moco Moco / Lethem / Takutu / Wind Mill Rd",
    "Moco Moco / Lethem/Takutu River": "Moco Moco / Lethem / Takutu River",
    "3 and 4": "Constituencies 3 & 4 (Springlands / No. 78)",
    "Prashad Nagan": "Prashad Nagar",
    "Campbelville": "Campbellville",
    "Non Pariel Park": "Non Pareil Park",
    "Lahama Springs": "Lamaha Springs",
    "Werk En Rust": "Werk-en-Rust",
}


def clean_label(raw: str) -> str:
    text = re.sub(r"\s+", " ", (raw or "").strip())
    if text in NAME_CLEANUPS:
        return NAME_CLEANUPS[text]
    return text


def round_coords(obj: Any, precision: int = 5) -> Any:
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(float(obj[0]), precision), round(float(obj[1]), precision)]
        return [round_coords(x, precision) for x in obj]
    return obj


def download_and_extract(zip_name: str) -> Path:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    zip_path = RAW_DIR / zip_name
    if not zip_path.exists():
        url = GUYNODE_BASE + urllib.parse.quote(zip_name)
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=30) as resp:
            zip_path.write_bytes(resp.read())
    extract_dir = RAW_DIR / zip_name.replace(".zip", "")
    if not list(extract_dir.rglob("*.shp")):
        extract_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zip_path) as zf:
            zf.extractall(extract_dir)
    return next(extract_dir.rglob("*.shp"))


def is_web_mercator(shp_path: Path, bbox: list[float]) -> bool:
    prj_path = shp_path.with_suffix(".prj")
    if prj_path.exists():
        prj = prj_path.read_text(errors="ignore").lower()
        if "mercator" in prj or "3857" in prj:
            return True
    return abs(bbox[0]) > 180 or abs(bbox[2]) > 180


def extract_record_fields(spec: TownSourceSpec, rec: dict[str, Any]) -> tuple[str, str | None, int | None]:
    mid = spec.municipality_id
    if mid == "georgetown":
        name = clean_label(str(rec.get("name", "")))
        pop = int(round(float(rec["Pop_2012"]))) if rec.get("Pop_2012") not in (None, "") else None
        return name, None, pop
    if mid == "linden":
        name = clean_label(str(rec.get("Name", "")))
        const = clean_label(str(rec.get("Constituen", ""))) or None
        raw_pop = rec.get("Pop_2012")
        pop = int(round(float(raw_pop))) if raw_pop not in (None, "", 0, 0.0) else None
        return name, const, pop
    if mid == "new-amsterdam":
        name = clean_label(str(rec.get("District", "")))
        raw_pop = rec.get("Total_2012")
        pop = int(round(float(raw_pop))) if raw_pop not in (None, "") else None
        return name, None, pop
    if mid == "anna-regina":
        name = clean_label(str(rec.get("Constit_", "")))
        cid = str(rec.get("id", "")).strip()
        const = f"Constituency {cid[-1]}" if cid else None
        return name, const, None
    if mid == "bartica":
        name = clean_label(str(rec.get("Name", "")))
        const = clean_label(str(rec.get("Constituen", ""))) or None
        return name, const, None
    if mid == "corriverton":
        name = clean_label(str(rec.get("Constit", "")))
        cid = rec.get("id")
        const = f"Constituency #{cid}" if cid not in (None, "") else None
        return name, const, None
    if mid == "rose-hall":
        name = clean_label(str(rec.get("Consit", "")))
        cid = rec.get("id")
        const = f"Constituency #{cid}" if cid not in (None, "") else None
        return name, const, None
    if mid == "mabaruma":
        name = clean_label(str(rec.get("Consitut_", "")))
        cid = str(rec.get("Consit_id", "")).strip()
        const = f"Constituency #{cid[-1]}" if cid else None
        return name, const, None
    if mid == "lethem":
        name = clean_label(str(rec.get("Name", "")))
        const = clean_label(str(rec.get("Constiuenc", ""))) or None
        return name, const, None
    if mid == "mahdia":
        return "Mahdia Township", None, None
    raise ValueError(f"Unsupported municipality_id: {mid}")


def reproject_to_wgs84(geom: Any) -> Any:
    def _reproj_coords(coords):
        xs, ys = WEB_MERCATOR_TO_WGS84(coords[:, 0], coords[:, 1])
        coords[:, 0] = xs
        coords[:, 1] = ys
        return coords

    import shapely
    return shapely.transform(geom, _reproj_coords)


def build_wards() -> list[dict[str, Any]]:
    all_features: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for spec in TOWN_SOURCES:
        shp_path = download_and_extract(spec.zip_name)
        reader = shapefile.Reader(str(shp_path))
        needs_reproj = is_web_mercator(shp_path, list(reader.bbox))

        raw_rows: list[dict[str, Any]] = []
        for sr in reader.iterShapeRecords():
            shp_obj = sr.shape
            if shp_obj.shapeType == shapefile.NULL or not shp_obj.points:
                continue
            geom = shape(shp_obj.__geo_interface__)
            if needs_reproj:
                geom = reproject_to_wgs84(geom)
            geom = make_valid(geom)
            if geom.is_empty:
                continue
            name, constituency, pop = extract_record_fields(spec, sr.record.as_dict())
            if not name:
                continue
            raw_rows.append(
                {
                    "name": name,
                    "constituency": constituency,
                    "population_2012": pop,
                    "geom": geom,
                }
            )

        # Dissolve exact duplicate-named split parcels (e.g., Botanical Gardens, West Ruimveldt)
        if spec.dissolve_by_name:
            grouped: dict[str, list[dict[str, Any]]] = {}
            for row in raw_rows:
                grouped.setdefault(row["name"], []).append(row)
            merged_rows: list[dict[str, Any]] = []
            for name, items in grouped.items():
                if len(items) == 1:
                    merged_rows.append(items[0])
                else:
                    merged_geom = make_valid(unary_union([x["geom"] for x in items]))
                    if merged_geom.is_empty:
                        continue
                    pops = [x["population_2012"] for x in items if x["population_2012"] is not None]
                    merged_rows.append(
                        {
                            "name": name,
                            "constituency": items[0]["constituency"],
                            "population_2012": pops[0] if pops else None,
                            "geom": merged_geom,
                        }
                    )
            raw_rows = merged_rows

        raw_rows.sort(key=lambda r: r["name"].lower())
        town_slug = spec.municipality_id.upper().replace("-", "_")

        for idx, row in enumerate(raw_rows, start=1):
            geom = row["geom"]
            geom_dict = to_multipolygon(geom, simplify_tol=0.00003, ndigits=5)
            final_shape = shape(geom_dict)
            minx, miny, maxx, maxy = final_shape.bounds
            if not (
                GUYANA_BBOX[0] <= minx <= GUYANA_BBOX[2]
                and GUYANA_BBOX[0] <= maxx <= GUYANA_BBOX[2]
                and GUYANA_BBOX[1] <= miny <= GUYANA_BBOX[3]
                and GUYANA_BBOX[1] <= maxy <= GUYANA_BBOX[3]
            ):
                raise ValueError(
                    f"Out-of-bounds geometry for {spec.municipality_name} / {row['name']}: {final_shape.bounds}"
                )

            rep = final_shape.representative_point()
            area_ha = compute_area_hectares(geom_dict)
            ward_id = f"GY-WARD-{town_slug}-{idx:03d}"
            assert ward_id not in seen_ids
            seen_ids.add(ward_id)

            all_features.append(
                {
                    "type": "Feature",
                    "geometry": geom_dict,
                    "properties": {
                        "ward_id": ward_id,
                        "name": row["name"],
                        "municipality_id": spec.municipality_id,
                        "municipality_name": spec.municipality_name,
                        "region_number": spec.region_number,
                        "subdivision_type": spec.subdivision_type,
                        "constituency": row["constituency"],
                        "population_2012": row["population_2012"],
                        "area_hectares": area_ha,
                        "centroid_lon": round(rep.x, 5),
                        "centroid_lat": round(rep.y, 5),
                        "source": "GuyNode (Guyana Bureau of Statistics / GECOM)",
                    },
                }
            )

    return all_features


def main() -> None:
    features = build_wards()
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {"type": "FeatureCollection", "features": features}
    OUT_PATH.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")

    # Summary stats
    by_town: dict[str, int] = {}
    for f in features:
        m = f["properties"]["municipality_name"]
        by_town[m] = by_town.get(m, 0) + 1
    size_kb = OUT_PATH.stat().st_size / 1024
    print(f"[build_municipal_wards] Wrote {len(features)} subdivisions across {len(by_town)} towns ({size_kb:.1f} KB) -> {OUT_PATH}")
    for town, count in by_town.items():
        print(f"  - {town}: {count}")


if __name__ == "__main__":
    main()
