#!/usr/bin/env python3
"""
Step 1 of pipeline: Normalize raw territory CSV/GeoJSON or Guyana archival registry
inputs into the canonical four-layer staging format (Layers A–D).
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

import pandas as pd
import shapefile
from pyproj import Geod
from rapidfuzz import fuzz, process
from shapely.geometry import Point, Polygon, shape
from shapely.ops import unary_union
from shapely.validation import make_valid

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from pipeline.common import (  # noqa: E402
    PCodeAllocator,
    compute_area_hectares,
    normalize_name,
    to_multipolygon,
)
from pipeline.build_lineage import build_guyana_lineage_and_footprints  # noqa: E402
from pipeline.wave2_refine import (  # noqa: E402
    district_aware_match_pool,
    dutch_fold,
    extract_explicit_lot_nums,
    filter_and_deduplicate_raw_items,
    infer_subcoast_from_point,
    interpolate_linear_order_sequences,
    split_name_candidates,
)

# External pilot raw sources in this workspace (when building the full Guyana volume)
GUYANA_REGISTRY_JSON = Path("/home/antigravity/guyana-plantation-registry/data/processed/guyana_plantations.json")
GUYANA_RAW_DIR = Path("/home/antigravity/guyana-plantations-1834/data/raw/guynode")


def make_source_id(source_name: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "-", source_name).strip("-").upper()
    slug = re.sub(r"-+", "-", slug)[:42]
    return f"SRC-{slug}"


def parse_enslaved_int(notes: str | None) -> int | None:
    if not notes:
        return None
    m = re.search(r"\b(\d{1,4})\s+(?:enslaved|slaves?|negroes?)\b", notes, flags=re.IGNORECASE)
    if m:
        return int(m.group(1))
    return None


def map_estate_type(crops: list[str]) -> str:
    norm = {c.strip().lower() for c in crops if c and c.strip()}
    if not norm:
        return "unknown"
    has_sugar = any("sugar" in c for c in norm)
    has_coffee = any("coffee" in c for c in norm)
    has_cotton = any("cotton" in c for c in norm)
    has_prov = any(k in c for c in norm for k in ("plantain", "provision", "rice", "coconut", "cocoa"))
    has_pen = any(k in c for c in norm for k in ("cattle", "pen", "grazing", "pasture"))

    primary_cash = sum([has_sugar, has_coffee, has_cotton])
    if primary_cash >= 2:
        return "mixed"
    if has_sugar:
        return "sugar"
    if has_coffee:
        return "coffee"
    if has_cotton:
        return "cotton"
    if has_prov and has_pen:
        return "mixed"
    if has_prov:
        return "provision"
    if has_pen:
        return "pen"
    return "unknown"


def map_estate_status(item: dict[str, Any]) -> str:
    notes_blob = " ".join(
        [str(s.get("evidence_note", "")) for s in item.get("sources", [])]
        + [str(c) for c in item.get("crops", [])]
    ).lower()
    if "negro village" in notes_blob or "post-emancipation village" in notes_blob:
        return "subdivided"
    if "abandoned" in notes_blob and not any(
        k in notes_blob for k in ("cultivation: sugar", "1860 sugar estate", "1870 sugar")
    ):
        return "abandoned"
    if "amalgamated" in notes_blob or "united with" in notes_blob:
        return "amalgamated"
    if item.get("latest_documented_year") and int(item["latest_documented_year"]) >= 1834:
        return "active"
    return "active" if item.get("crops") else "unknown"


def write_staging(
    staging_dir: Path,
    territories: list[dict[str, Any]],
    estates_points: list[dict[str, Any]],
    estates_polygons: list[dict[str, Any]],
    sources: list[dict[str, Any]],
    lineage_events: list[dict[str, Any]] | None = None,
) -> None:
    staging_dir.mkdir(parents=True, exist_ok=True)
    (staging_dir / "territories.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": territories}, indent=2) + "\n",
        encoding="utf-8",
    )
    (staging_dir / "estates_points.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": estates_points}, indent=2) + "\n",
        encoding="utf-8",
    )
    (staging_dir / "estates_polygons.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": estates_polygons}, indent=2) + "\n",
        encoding="utf-8",
    )
    (staging_dir / "sources.json").write_text(
        json.dumps(sources, indent=2) + "\n", encoding="utf-8"
    )
    (staging_dir / "lineage_events.json").write_text(
        json.dumps(lineage_events or [], indent=2) + "\n", encoding="utf-8"
    )


def ingest_generic_folder(input_dir: Path, staging_dir: Path, pcode_path: Path | None = None) -> None:
    """
    Ingest any standard territory folder containing:
      - territories.geojson
      - estates.csv
      - estates_polygons.geojson (optional)
      - sources.json
    """
    allocator = PCodeAllocator(pcode_path)

    raw_territories = json.loads((input_dir / "territories.geojson").read_text(encoding="utf-8"))
    territories = []
    for feat in raw_territories.get("features", []):
        geom = to_multipolygon(feat["geometry"]) if feat.get("geometry") else None
        territories.append(
            {
                "type": "Feature",
                "geometry": geom,
                "properties": feat["properties"],
            }
        )

    sources = json.loads((input_dir / "sources.json").read_text(encoding="utf-8"))

    # Parse estates.csv
    estates_points = []
    pcode_by_key: dict[tuple[str, str], str] = {}
    with (input_dir / "estates.csv").open(encoding="utf-8", newline="") as fh:
        rows = list(csv.DictReader(fh))

    # Deterministic ordering before allocating PCodes
    rows.sort(key=lambda r: (r["territory_pcode"], normalize_name(r["name"])))

    for row in rows:
        tpcode = row["territory_pcode"].strip()
        name = row["name"].strip()
        nkey = normalize_name(name)
        epcode = allocator.allocate(tpcode, nkey)
        pcode_by_key[(tpcode, nkey)] = epcode

        lon_s = (row.get("lon") or "").strip()
        lat_s = (row.get("lat") or "").strip()
        geom = (
            {"type": "Point", "coordinates": [round(float(lon_s), 5), round(float(lat_s), 5)]}
            if lon_s and lat_s
            else None
        )
        alt_names = [a.strip() for a in (row.get("alt_names") or "").split("|") if a.strip()]
        src_ids = [s.strip() for s in (row.get("primary_source_ids") or "").split("|") if s.strip()]
        vf = int(row["valid_from"]) if (row.get("valid_from") or "").strip() else None
        vt = int(row["valid_to"]) if (row.get("valid_to") or "").strip() else None
        ens = int(row["enslaved_count"]) if (row.get("enslaved_count") or "").strip() else None

        estates_points.append(
            {
                "type": "Feature",
                "geometry": geom,
                "properties": {
                    "estate_pcode": epcode,
                    "territory_pcode": tpcode,
                    "name": name,
                    "alt_names": alt_names,
                    "estate_type": (row.get("estate_type") or "unknown").strip(),
                    "status": (row.get("status") or "unknown").strip(),
                    "valid_from": vf,
                    "valid_to": vt,
                    "geocode_confidence": (
                        (row.get("geocode_confidence") or "unlocated").strip()
                        if geom
                        else "unlocated"
                    ),
                    "enslaved_count": ens,
                    "primary_source_ids": src_ids,
                    "district": (row.get("district") or "").strip() or None,
                    "enslaved_count_notes": None,
                    "has_polygon": False,
                },
            }
        )

    # Parse optional estates_polygons.geojson
    estates_polygons = []
    poly_path = input_dir / "estates_polygons.geojson"
    linked_pcodes: set[str] = set()
    if poly_path.exists():
        raw_polys = json.loads(poly_path.read_text(encoding="utf-8"))
        for feat in raw_polys.get("features", []):
            props = feat["properties"]
            epcode = props.get("estate_pcode")
            if not epcode:
                tpcode = props["territory_pcode"].strip()
                nkey = normalize_name(props["estate_name"])
                epcode = pcode_by_key.get((tpcode, nkey))
            if not epcode:
                continue
            mpoly = to_multipolygon(feat["geometry"])
            year = props.get("valid_year") or 1834
            fid = props.get("footprint_id") or f"POLY-{epcode}-{year}"
            linked_pcodes.add(epcode)
            estates_polygons.append(
                {
                    "type": "Feature",
                    "geometry": mpoly,
                    "properties": {
                        "footprint_id": fid,
                        "estate_pcode": epcode,
                        "area_hectares": compute_area_hectares(mpoly),
                        "boundary_confidence": props["boundary_confidence"],
                        "source_map": props["source_map"],
                        "valid_year": year,
                    },
                }
            )

    for pt in estates_points:
        pt["properties"]["has_polygon"] = pt["properties"]["estate_pcode"] in linked_pcodes

    allocator.save()
    write_staging(staging_dir, territories, estates_points, estates_polygons, sources)
    print(
        f"[ingest] {input_dir.name}: {len(territories)} territories, "
        f"{len(estates_points)} estates, {len(estates_polygons)} footprints, {len(sources)} sources"
    )


def ingest_guyana(staging_dir: Path, pcode_path: Path) -> None:
    """
    Ingest the verified 1,382-estate multi-source Guyana plantation registry into
    Layers A–D with 3-tier spatial county-constrained geocoding & exact 1949 lot MultiPolygons.
    """
    if not GUYANA_REGISTRY_JSON.exists():
        raise FileNotFoundError(f"Expected Guyana registry at {GUYANA_REGISTRY_JSON}")

    allocator = PCodeAllocator(pcode_path)

    # Layer A: Load Guyana's 3 Historic Counties + GY-BG fallback for unspecified-county records
    counties_gj = json.loads(
        (REPO_ROOT / "data" / "boundaries" / "guyana-counties.geojson").read_text(encoding="utf-8")
    )
    county_to_pcode = {
        "Demerara": "GY-DEM",
        "Essequibo": "GY-ESS",
        "Berbice": "GY-BER",
    }
    county_exact: dict[str, Any] = {}
    county_buffers: dict[str, Any] = {}
    territories: list[dict[str, Any]] = []

    for feat in counties_gj["features"]:
        cname = feat["properties"]["name"].strip()
        tpcode = county_to_pcode[cname]
        mpoly = to_multipolygon(feat["geometry"], simplify_tol=0.0015, ndigits=5)
        exact_shape = make_valid(shape(mpoly))
        county_exact[tpcode] = exact_shape
        county_buffers[tpcode] = exact_shape.buffer(0.045)
        territories.append(
            {
                "type": "Feature",
                "geometry": mpoly,
                "properties": {
                    "territory_pcode": tpcode,
                    "name": cname,
                    "region": "British Guiana",
                    "era_label": "1834 Emancipation Snapshot",
                },
            }
        )

    territories.append(
        {
            "type": "Feature",
            "geometry": None,
            "properties": {
                "territory_pcode": "GY-BG",
                "name": "British Guiana (County Unspecified)",
                "region": "British Guiana",
                "era_label": "1834 Emancipation Snapshot",
            },
        }
    )

    def infer_tpcode_from_point(lon: float, lat: float) -> str:
        pt = Point(lon, lat)
        for tpcode, poly in county_exact.items():
            if poly.contains(pt):
                return tpcode
        for tpcode, poly in county_buffers.items():
            if poly.contains(pt):
                return tpcode
        return "GY-BG"

    # Load Tier 1 Coastal Village polygons (1949 Colonial Survey) with compound splitting & lot numbers
    t1_by_terr: dict[str, list[dict[str, Any]]] = defaultdict(list)
    cv_shapes_by_idx: dict[int, Any] = {}
    cv_shp = (
        GUYANA_RAW_DIR
        / "unpacked"
        / "Coastal_Villages_Guyana"
        / "Coastal_Villages_Guyana"
        / "Coastal_Villages.shp"
    )
    if cv_shp.exists():
        sf = shapefile.Reader(str(cv_shp))
        fields = [f[0] for f in sf.fields[1:]]
        for i in range(len(sf)):
            rec = dict(zip(fields, sf.record(i)))
            shp_obj = sf.shape(i)
            if shp_obj.shapeType == shapefile.NULL or not shp_obj.points:
                continue
            geom = make_valid(shape(shp_obj.__geo_interface__))
            cv_shapes_by_idx[i] = geom
            decision = (rec.get("DECISION") or "").strip().upper()
            if decision == "SKIP":
                continue
            # Only trust PDF_NAME when DECISION == ACCEPT; REVIEW rows often hold unrelated OCR joins
            cols_to_read = ("NAME", "PDF_NAME") if decision == "ACCEPT" else ("NAME",)
            names = [
                (rec.get(col) or "").strip()
                for col in cols_to_read
                if (rec.get(col) or "").strip()
                and (rec.get(col) or "").strip() != "None"
                and not (rec.get(col) or "").strip().startswith("Region ")
            ]
            if not names:
                continue
            c = geom.centroid
            tp = infer_tpcode_from_point(c.x, c.y)
            subcoast = infer_subcoast_from_point(c.x, c.y, tp)
            seen_fks: set[str] = set()
            all_lots: set[int] = set()
            for nm in dict.fromkeys(names):
                all_lots.update(extract_explicit_lot_nums(nm))
                for part in split_name_candidates(nm):
                    nk = normalize_name(part)
                    fk = dutch_fold(part)
                    if len(fk) >= 2 and fk not in seen_fks:
                        seen_fks.add(fk)
                        t1_by_terr[tp].append(
                            {
                                "ref_name": nm,
                                "norm_key": nk,
                                "fold_key": fk,
                                "lot_nums": tuple(sorted(extract_explicit_lot_nums(nm))),
                                "subcoast": subcoast,
                                "lon": round(c.x, 5),
                                "lat": round(c.y, 5),
                                "territory_pcode": tp,
                                "geom": geom,
                                "poly_conf": "georeferenced_map",
                                "poly_source_map": "Directorate of Colonial Surveys, 1949 Coastal Villages (digitized via GuyNode)",
                                "poly_valid_year": 1949,
                            }
                        )
            # Also register pure lot-only rows ("No. 10", "No. 41") so lot-number lookup sees them
            if all_lots and not seen_fks:
                t1_by_terr[tp].append(
                    {
                        "ref_name": names[0],
                        "norm_key": normalize_name(names[0]),
                        "fold_key": f"__lot_{min(all_lots)}",
                        "lot_nums": tuple(sorted(all_lots)),
                        "subcoast": subcoast,
                        "lon": round(c.x, 5),
                        "lat": round(c.y, 5),
                        "territory_pcode": tp,
                        "geom": geom,
                        "poly_conf": "georeferenced_map",
                        "poly_source_map": "Directorate of Colonial Surveys, 1949 Coastal Villages (digitized via GuyNode)",
                        "poly_valid_year": 1949,
                    }
                )

    # Supplement Tier 1 with municipal wards for historic urban plantations (Georgetown, New Amsterdam, Corriverton, Anna Regina)
    wards_path = REPO_ROOT / "public" / "data" / "context" / "guyana-municipal-wards.geojson"
    ward_feats: list[dict[str, Any]] = []
    if wards_path.exists():
        ward_feats = json.loads(wards_path.read_text(encoding="utf-8")).get("features", [])
        for wf in ward_feats:
            wp = wf.get("properties", {})
            if wp.get("municipality_id") not in {"georgetown", "new-amsterdam", "corriverton", "anna-regina"}:
                continue
            wn = (wp.get("name") or "").strip()
            if not wn:
                continue
            wgeom = make_valid(shape(wf["geometry"]))
            wc = wgeom.centroid
            wtp = infer_tpcode_from_point(wc.x, wc.y)
            wsub = infer_subcoast_from_point(wc.x, wc.y, wtp)
            for part in split_name_candidates(wn):
                fk = dutch_fold(part)
                if len(fk) >= 3:
                    t1_by_terr[wtp].append(
                        {
                            "ref_name": wn,
                            "norm_key": normalize_name(part),
                            "fold_key": fk,
                            "lot_nums": (),
                            "subcoast": wsub,
                            "lon": round(wc.x, 5),
                            "lat": round(wc.y, 5),
                            "territory_pcode": wtp,
                            "geom": wgeom,
                            "poly_conf": "inferred_adjacent_strips",
                            "poly_source_map": f"Guyana Municipal Wards ({wp.get('municipality_name', 'Urban')} census/constituency parcel)",
                            "poly_valid_year": 2012,
                        }
                    )

    # Load Tier 2 GeoNames (EST/ESTSG/PPL/LCTY/FRM/LDNG/ISL + creek-only STM) + GuyNode Gazetteer
    t2_by_terr: dict[str, list[dict[str, Any]]] = defaultdict(list)
    gn_path = GUYANA_RAW_DIR / "GeoName_Places.csv"
    if gn_path.exists():
        cols = [
            "geonameid", "name", "asciiname", "alternatenames", "lat", "lng",
            "fclass", "fcode", "cc", "cc2", "admin1", "admin2", "admin3", "admin4",
            "pop", "elev", "dem", "tz", "moddate",
        ]
        df = pd.read_csv(gn_path, header=None, names=cols, encoding_errors="ignore")
        allowed = {
            "EST", "ESTSG", "PPL", "PPLL", "PPLX", "PPLQ", "PPLA", "PPLC",
            "PPLH", "LCTY", "FRM", "LDNG", "ISL", "RUIN", "STM", "STMI",
        }
        for _, row in df.iterrows():
            fcode = str(row.get("fcode", "")).strip()
            if fcode not in allowed:
                continue
            try:
                lat, lon = float(row["lat"]), float(row["lng"])
            except Exception:
                continue
            if not (1.0 <= lat <= 8.7 and -61.5 <= lon <= -56.3):
                continue
            tp = infer_tpcode_from_point(lon, lat)
            is_est = fcode.startswith("EST")
            is_stream = fcode in {"STM", "STMI"}
            names = [str(row.get("name", "")).strip()]
            alts = str(row.get("alternatenames", "") or "")
            if alts and alts != "nan":
                names.extend([a.strip() for a in alts.split(",")[:8] if a.strip()])
            for nm in dict.fromkeys(names):
                nk = normalize_name(nm)
                fk = dutch_fold(nm)
                if len(fk) >= 2:
                    t2_by_terr[tp].append(
                        {
                            "ref_name": nm,
                            "norm_key": nk,
                            "fold_key": fk,
                            "lon": round(lon, 5),
                            "lat": round(lat, 5),
                            "territory_pcode": tp,
                            "is_estate_code": is_est,
                            "is_stream": is_stream,
                            "priority": 0 if is_est else (3 if is_stream else 1),
                        }
                    )

    gaz_path = GUYANA_RAW_DIR / "Gazeteer_Places.csv"
    if gaz_path.exists():
        df_g = pd.read_csv(gaz_path, encoding_errors="ignore")
        for _, row in df_g.iterrows():
            nm = str(row.get("Places", "") or "").strip()
            try:
                lat, lon = float(row["Latitude"]), float(row["Longitude"])
            except Exception:
                continue
            if not nm or nm == "nan" or not (1.0 <= lat <= 8.7 and -61.5 <= lon <= -56.3):
                continue
            nk = normalize_name(nm)
            fk = dutch_fold(nm)
            if len(fk) >= 2:
                tp = infer_tpcode_from_point(lon, lat)
                t2_by_terr[tp].append(
                    {
                        "ref_name": nm,
                        "norm_key": nk,
                        "fold_key": fk,
                        "lon": round(lon, 5),
                        "lat": round(lat, 5),
                        "territory_pcode": tp,
                        "is_estate_code": False,
                        "is_stream": False,
                        "priority": 2,
                    }
                )

    for tp in t2_by_terr:
        t2_by_terr[tp].sort(key=lambda x: x["priority"])

    # Load verified multi-source registry & apply Wave 2 scope enforcement + deduplication
    raw_items_all = json.loads(GUYANA_REGISTRY_JSON.read_text(encoding="utf-8"))
    raw_items, wave2_dedup_stats = filter_and_deduplicate_raw_items(raw_items_all, county_to_pcode)
    sources_map: dict[str, dict[str, Any]] = {}
    estates_points: list[dict[str, Any]] = []
    estates_polygons: list[dict[str, Any]] = []

    # Sort deterministically (with district tie-breaker) for stable PCode allocation
    raw_items.sort(
        key=lambda x: (
            x.get("county", "Unknown"),
            normalize_name(x.get("name", "")),
            (x.get("district") or "").strip(),
        )
    )
    seen_pcode_in_run: set[str] = set()

    # Verified historical estate -> modern village / GeoNames lookup aliases (no fabricated coordinates)
    historical_geo_aliases: dict[tuple[str, str], str] = {
        ("GY-DEM", "northbrook"): "victoria",
        ("GY-DEM", "new orange nassau"): "buxton",
        ("GY-DEM", "schoon ord"): "schoonord",
        ("GY-DEM", "thomas"): "thomas lands",
        ("GY-DEM", "nonpareil"): "non pariel",
        ("GY-BER", "hollandia en zeelandia"): "hollandia",
        ("GY-BER", "de dageraad"): "old dageraad",
        ("GY-BER", "anverwagt no 17"): "onverwagt",
        ("GY-BER", "braham or no 35"): "brahan",
        ("GY-BER", "el dorado"): "eldorado",
        ("GY-BER", "zuidwych"): "zuidwyk",
        ("GY-DEM", "pouderoyen half"): "klien pouderoyen",
        ("GY-DEM", "pouderoyen"): "klien pouderoyen",
    }

    # Build authoritative footprint supplements for urban/adjacent notable estates from official GIS layers
    notable_footprint_overrides: dict[str, dict[str, Any]] = {}
    if 468 in cv_shapes_by_idx:
        # Exact 1949 colonial lot strip immediately south of Walton Hall containing GeoNames' Devonshire Castle point
        dc_geom = cv_shapes_by_idx[468]
        dc_c = dc_geom.centroid
        notable_footprint_overrides["GY-ESS-E0083"] = {
            "geom": dc_geom,
            "lon": round(dc_c.x, 5),
            "lat": round(dc_c.y, 5),
            "boundary_confidence": "inferred_adjacent_strips",
            "source_map": "Directorate of Colonial Surveys, 1949 Coastal Villages (unlabeled strip immediately south of Walton Hall matching GeoNames Devonshire Castle)",
            "valid_year": 1949,
        }

    wards_path = REPO_ROOT / "public" / "data" / "context" / "guyana-municipal-wards.geojson"
    if wards_path.exists():
        ward_feats = json.loads(wards_path.read_text(encoding="utf-8")).get("features", [])
        municipal_unions = [
            (
                "GY-DEM-E0039",
                lambda w: w["properties"]["municipality_id"] == "georgetown"
                and "bel air" in w["properties"]["name"].lower(),
                "Guyana Bureau of Statistics Georgetown Census Districts (dissolved Bel Air estate parcels via GuyNode)",
                2012,
            ),
            (
                "GY-DEM-E0401",
                lambda w: w["properties"]["municipality_id"] == "georgetown"
                and "ruimveldt" in w["properties"]["name"].lower(),
                "Guyana Bureau of Statistics Georgetown Census Districts (dissolved Ruimveldt estate parcels via GuyNode)",
                2012,
            ),
            (
                "GY-DEM-E0256",
                lambda w: w["properties"]["municipality_id"] == "georgetown"
                and "la penitence" in w["properties"]["name"].lower(),
                "Guyana Bureau of Statistics Georgetown Census Districts (dissolved La Penitence estate parcels via GuyNode)",
                2012,
            ),
            (
                "GY-BER-E0359",
                lambda w: w["properties"]["municipality_id"] == "corriverton"
                and "skeldon" in w["properties"]["name"].lower(),
                "GECOM / GuyNode Corriverton Municipal Constituencies (Skeldon – Line Path parcel)",
                2016,
            ),
        ]
        for target_pcode, pred, src_label, yr in municipal_unions:
            matched_wards = [w for w in ward_feats if pred(w)]
            if matched_wards:
                u_geom = make_valid(unary_union([shape(w["geometry"]) for w in matched_wards]))
                u_c = u_geom.centroid
                notable_footprint_overrides[target_pcode] = {
                    "geom": u_geom,
                    "lon": round(u_c.x, 5),
                    "lat": round(u_c.y, 5),
                    "boundary_confidence": "inferred_adjacent_strips",
                    "source_map": src_label,
                    "valid_year": yr,
                }

    # Upriver Berbice/Canje notable estates outside the 1949 coastal strip survey:
    # provide honest indicative ~250 ha riverfront buffer tagged strictly as approximate_buffer
    upriver_buffer_pcodes = {
        "GY-BER-E0188",  # Highbury (East Bank Berbice)
        "GY-BER-E0259",  # Magdalenenburg (Upper Canje)
        "GY-BER-E0097",  # De Dageraad (Berbice River)
        "GY-BER-E0192",  # Hollandia en Zeelandia (Berbice River)
    }
    geod = Geod(ellps="WGS84")

    def make_geodesic_buffer(lon: float, lat: float, radius_m: float = 890.0, vertices: int = 24) -> Polygon:
        ring: list[tuple[float, float]] = []
        for k in range(vertices):
            az = (360.0 * k) / vertices
            blon, blat, _ = geod.fwd(lon, lat, az, radius_m)
            ring.append((round(blon, 5), round(blat, 5)))
        ring.append(ring[0])
        return Polygon(ring)

    for item in raw_items:
        raw_county = (item.get("county") or "Unknown").strip()
        tpcode = county_to_pcode.get(raw_county, "GY-BG")
        name = (item.get("name") or "").strip()
        nkey = normalize_name(name)
        if not nkey:
            continue

        # Attempt spatial geocoding (Tier 1 polygons/wards -> Tier 2 GeoNames/Gazetteer, district-aware)
        item_district = (item.get("district") or "").strip() or None
        item_alts = list(item.get("alternate_names") or [])
        geo_alias = historical_geo_aliases.get((tpcode, nkey))
        # Disambiguate East Bank Demerara Diamond from Mahaica Creek Diamond
        if (tpcode, nkey) == ("GY-DEM", "diamond") and item_district and "east bank" in item_district.lower():
            geo_alias = "great diamond"
        query_name = geo_alias if geo_alias else name
        query_alts = ([name] + item_alts) if geo_alias else item_alts

        m1, s1 = district_aware_match_pool(
            query_name, query_alts, tpcode, item_district, t1_by_terr, min_score=84, allow_lot_numbers=True
        )
        m2, s2 = (None, 0)
        if not m1 or s1 < 92:
            m2, s2 = district_aware_match_pool(
                query_name, query_alts, tpcode, item_district, t2_by_terr, min_score=84, allow_lot_numbers=False
            )

        chosen = None
        geo_conf = "unlocated"
        has_poly = False
        chosen_geom = None
        poly_conf = "georeferenced_map"
        poly_source_map = "Directorate of Colonial Surveys, 1949 Coastal Villages (digitized via GuyNode)"
        poly_valid_year = 1949

        if m1 and (s1 >= 86 or (not m2 or s1 >= s2)):
            chosen = m1
            geo_conf = "historical_map_georef"
            has_poly = True
            chosen_geom = m1["geom"]
            poly_conf = m1.get("poly_conf", "georeferenced_map")
            poly_source_map = m1.get(
                "poly_source_map",
                "Directorate of Colonial Surveys, 1949 Coastal Villages (digitized via GuyNode)",
            )
            poly_valid_year = m1.get("poly_valid_year", 1949)
            if chosen["territory_pcode"] != tpcode and (
                tpcode == "GY-BG"
                or (
                    tpcode in county_buffers
                    and not county_buffers[tpcode].contains(Point(chosen["lon"], chosen["lat"]))
                )
            ):
                tpcode = chosen["territory_pcode"]
        elif m2:
            chosen = m2
            geo_conf = (
                "historical_map_georef"
                if (m2.get("is_estate_code") and s2 >= 94)
                else "estimated_linear_order"
            )
            if chosen["territory_pcode"] != tpcode and (
                tpcode == "GY-BG"
                or (
                    tpcode in county_buffers
                    and not county_buffers[tpcode].contains(Point(chosen["lon"], chosen["lat"]))
                )
            ):
                tpcode = chosen["territory_pcode"]

        # Allocate unique deterministic estate_pcode (handle rare district homonyms cleanly)
        alloc_key = nkey
        epcode = allocator.allocate(tpcode, alloc_key)
        if epcode in seen_pcode_in_run:
            dist_slug = normalize_name(item.get("district") or item.get("id") or "alt")
            epcode = allocator.allocate(tpcode, f"{nkey}__{dist_slug}")
        seen_pcode_in_run.add(epcode)

        # Apply authoritative municipal/adjacent-strip override if present for this PCode
        if epcode in notable_footprint_overrides:
            ov = notable_footprint_overrides[epcode]
            chosen = {"lon": ov["lon"], "lat": ov["lat"]}
            geo_conf = "historical_map_georef"
            has_poly = True
            chosen_geom = ov["geom"]
            poly_conf = ov["boundary_confidence"]
            poly_source_map = ov["source_map"]
            poly_valid_year = ov["valid_year"]
        elif epcode in upriver_buffer_pcodes and chosen is not None and not has_poly:
            has_poly = True
            chosen_geom = make_geodesic_buffer(chosen["lon"], chosen["lat"], radius_m=890.0)
            poly_conf = "approximate_buffer"
            poly_source_map = (
                "Indicative ~250 ha riverfront buffer around verified GeoNames/Gazetteer point "
                "(awaiting 1763/1834 Berbice survey georeferencing)"
            )
            poly_valid_year = 1834

        # Register normalized archival sources (Layer D)
        src_ids: list[str] = []
        for s in item.get("sources", []):
            sname = (s.get("source_name") or "Archival Source").strip()
            surl = (s.get("url") or "").strip() or None
            sid = make_source_id(sname)
            if sid not in sources_map:
                repo = (
                    "Guyana / British Guiana Genealogical Society (GBGGS)"
                    if "gbggs" in sname.lower() or (surl and "gbggs.org" in surl)
                    else "Essequibo & Demerary Gazette (vc.id.au)"
                    if "edg" in sname.lower() or "derg" in sname.lower() or "gazette" in sname.lower()
                    else "GuyNode Open Geospatial Data Portal"
                    if "guynode" in sname.lower()
                    else "Dutch-British Colonial Plantation Archive (Koulen 2014 / TNA)"
                )
                sources_map[sid] = {
                    "source_id": sid,
                    "title": sname,
                    "repository": repo,
                    "url": surl,
                    "citation_text": f"{sname}. Archived in {repo}.",
                }
            if sid not in src_ids:
                src_ids.append(sid)

        if not src_ids:
            continue

        vf = item.get("earliest_documented_year")
        vt = item.get("latest_documented_year")
        if vf is not None and vt is not None and vt < vf:
            vf, vt = vt, vf

        point_geom = (
            {"type": "Point", "coordinates": [chosen["lon"], chosen["lat"]]}
            if chosen
            else None
        )

        # Layer C footprint if matched to 1949 colonial lot, municipal parcel union, or indicative buffer
        if has_poly and chosen_geom is not None:
            mpoly = to_multipolygon(chosen_geom, simplify_tol=0.00018, ndigits=5)
            estates_polygons.append(
                {
                    "type": "Feature",
                    "geometry": mpoly,
                    "properties": {
                        "footprint_id": f"POLY-{epcode}-{poly_valid_year}",
                        "estate_pcode": epcode,
                        "area_hectares": compute_area_hectares(mpoly),
                        "boundary_confidence": poly_conf,
                        "source_map": poly_source_map,
                        "valid_year": poly_valid_year,
                    },
                }
            )

        estates_points.append(
            {
                "type": "Feature",
                "geometry": point_geom,
                "properties": {
                    "estate_pcode": epcode,
                    "territory_pcode": tpcode,
                    "name": name,
                    "alt_names": item.get("alternate_names") or [],
                    "estate_type": map_estate_type(item.get("crops") or []),
                    "status": map_estate_status(item),
                    "valid_from": vf,
                    "valid_to": vt,
                    "geocode_confidence": geo_conf,
                    "enslaved_count": parse_enslaved_int(item.get("enslaved_count_notes")),
                    "primary_source_ids": src_ids,
                    "district": item.get("district") or None,
                    "enslaved_count_notes": item.get("enslaved_count_notes") or None,
                    "has_polygon": has_poly,
                    "is_village_movement": False,
                    "village_pcode": None,
                    "village_name": None,
                    "village_purchase_type": None,
                    "village_purchase_year": None,
                    "village_purchase_price": None,
                    "village_purchaser_count": None,
                    "village_acreage": None,
                },
            }
        )

    # Helper indexes over already-built estates_points & estates_polygons
    by_terr_norm: dict[tuple[str, str], dict[str, Any]] = {}
    poly_pcodes: set[str] = {pf["properties"]["estate_pcode"] for pf in estates_polygons}
    for ef in estates_points:
        p = ef["properties"]
        key = (p["territory_pcode"], normalize_name(p["name"]))
        if key not in by_terr_norm:
            by_terr_norm[key] = ef

    def register_source(title: str, url: str | None) -> str:
        sid = make_source_id(title)
        if sid not in sources_map:
            repo = (
                "The Guyana Story (Odeen Ishmael)"
                if "guyana story" in title.lower()
                else "Louverture.ch — Dutch-Swiss Berbice Colonial Archive"
                if "louverture" in title.lower()
                else "Guyana / British Guiana Genealogical Society (GBGGS)"
                if "gbggs" in title.lower() or (url and "gbggs.org" in url)
                else "Internet Archive / ACLS Historical Archive"
            )
            sources_map[sid] = {
                "source_id": sid,
                "title": title,
                "repository": repo,
                "url": url or None,
                "citation_text": f"{title}. Archived in {repo}.",
            }
        return sid

    # ------------------------------------------------------------------
    # Wave 1: Merge pre-1794 Dutch slave plantations (1627-1769)
    # ------------------------------------------------------------------
    early_csv = REPO_ROOT / "data" / "guyana" / "early_plantations_pre1794.csv"
    early_buffer_names = {
        "lilienburg",
        "peereboom",
        "fort nassau van pere plantations",
        "nova zeelandia new middelburg plantations",
        "kyk over al wic company plantations",
    }
    if early_csv.exists():
        with early_csv.open(encoding="utf-8") as ef_in:
            for row in csv.DictReader(ef_in):
                ename = (row.get("name") or "").strip()
                tp = (row.get("territory_pcode") or "GY-BG").strip()
                nk = normalize_name(ename)
                if not ename or not nk:
                    continue
                vf = int(row["valid_from"]) if (row.get("valid_from") or "").strip() else None
                vt = int(row["valid_to"]) if (row.get("valid_to") or "").strip() else None
                sid = register_source(row["source_title"].strip(), (row.get("source_url") or "").strip() or None)
                alts = [a.strip() for a in (row.get("alt_names") or "").split("|") if a.strip()]

                existing = by_terr_norm.get((tp, nk))
                if existing is not None:
                    ep = existing["properties"]
                    if vf is not None and (ep["valid_from"] is None or vf < ep["valid_from"]):
                        ep["valid_from"] = vf
                    if sid not in ep["primary_source_ids"]:
                        ep["primary_source_ids"].append(sid)
                    for a in alts:
                        if a != ep["name"] and a not in ep["alt_names"]:
                            ep["alt_names"].append(a)
                    continue

                # New pre-1794 estate record
                epcode = allocator.allocate(tp, f"early__{nk}")
                seen_pcode_in_run.add(epcode)

                lon_s = (row.get("fallback_lon") or "").strip()
                lat_s = (row.get("fallback_lat") or "").strip()
                pt_geom = None
                geo_conf_e = "unlocated"
                has_poly_e = False
                if lon_s and lat_s:
                    lon_f, lat_f = round(float(lon_s), 5), round(float(lat_s), 5)
                    pt_geom = {"type": "Point", "coordinates": [lon_f, lat_f]}
                    geo_conf_e = "historical_map_georef" if row.get("geo_lookup_alias") else "estimated_linear_order"
                    if nk in early_buffer_names and epcode not in poly_pcodes:
                        buf = make_geodesic_buffer(lon_f, lat_f, radius_m=890.0)
                        mpoly = to_multipolygon(buf, simplify_tol=0.00018, ndigits=5)
                        estates_polygons.append(
                            {
                                "type": "Feature",
                                "geometry": mpoly,
                                "properties": {
                                    "footprint_id": f"POLY-{epcode}-{vf or 1763}",
                                    "estate_pcode": epcode,
                                    "area_hectares": compute_area_hectares(mpoly),
                                    "boundary_confidence": "approximate_buffer",
                                    "source_map": "Indicative ~250 ha riverfront buffer around verified GeoNames historical coordinate",
                                    "valid_year": vf or 1763,
                                },
                            }
                        )
                        poly_pcodes.add(epcode)
                        has_poly_e = True

                ens_val = int(row["enslaved_count"]) if (row.get("enslaved_count") or "").strip() else None
                new_feat = {
                    "type": "Feature",
                    "geometry": pt_geom,
                    "properties": {
                        "estate_pcode": epcode,
                        "territory_pcode": tp,
                        "name": ename,
                        "alt_names": alts,
                        "estate_type": (row.get("estate_type") or "unknown").strip(),
                        "status": "abandoned" if (vt is not None and vt <= 1790) else "active",
                        "valid_from": vf,
                        "valid_to": vt,
                        "geocode_confidence": geo_conf_e,
                        "enslaved_count": ens_val,
                        "primary_source_ids": [sid],
                        "district": (row.get("district") or "").strip() or None,
                        "enslaved_count_notes": f"{ens_val} enslaved (early colonial record)" if ens_val else None,
                        "has_polygon": has_poly_e,
                        "is_village_movement": False,
                        "village_pcode": None,
                        "village_name": None,
                        "village_purchase_type": None,
                        "village_purchase_year": None,
                        "village_purchase_price": None,
                        "village_purchaser_count": None,
                        "village_acreage": None,
                    },
                }
                estates_points.append(new_feat)
                by_terr_norm[(tp, nk)] = new_feat

    # ------------------------------------------------------------------
    # Wave 3: Merge Village Movement records (1839-1860) linked by estate_pcode
    # ------------------------------------------------------------------
    villages_csv = REPO_ROOT / "data" / "guyana" / "village_purchases.csv"
    explicit_village_parent_pcode: dict[tuple[str, str], str] = {
        ("GY-DEM", "victoria"): "GY-DEM-E0338",           # Northbrook
        ("GY-DEM", "buxton"): "GY-DEM-E0326",             # New Orange Nassau
        ("GY-DEM", "friendship"): "GY-DEM-E0160",         # Friendship
        ("GY-DEM", "plaisance"): "GY-DEM-E0365",          # Plaisance
        ("GY-DEM", "den amstel"): "GY-DEM-E0117",         # Den Amstel
        ("GY-DEM", "kitty"): "GY-DEM-E0236",              # Kitty
        ("GY-DEM", "bachelors adventure"): "GY-DEM-E0028",
        ("GY-ESS", "queenstown"): "GY-ESS-E0068",         # Dageraad & Mocca frontlands
        ("GY-ESS", "williamstown"): "GY-ESS-E0011",       # Aberdeen frontlands
        ("GY-BER", "providence berbice"): "GY-BER-E0328", # Providence
    }
    by_pcode_map: dict[str, dict[str, Any]] = {ef["properties"]["estate_pcode"]: ef for ef in estates_points}
    village_linked_count = 0
    village_created_count = 0

    if villages_csv.exists():
        with villages_csv.open(encoding="utf-8") as vf_in:
            for row in csv.DictReader(vf_in):
                vpcode = (row.get("village_pcode") or "").strip()
                vname = (row.get("village_name") or "").strip()
                former = (row.get("former_plantation_name") or vname).strip()
                tp = (row.get("territory_pcode") or "GY-BG").strip()
                dist = (row.get("district") or "").strip() or None
                ptype = (row.get("purchase_type") or "village_1860_census").strip()
                pyear = int(row["purchase_year"]) if (row.get("purchase_year") or "").strip() else None
                pprice = (row.get("purchase_price_raw") or "").strip() or None
                pcount = int(row["purchaser_count"]) if (row.get("purchaser_count") or "").strip() else None
                pacres = float(row["acreage"]) if (row.get("acreage") or "").strip() else None
                sid = register_source(row["source_title"].strip(), (row.get("source_url") or "").strip() or None)

                vnk = normalize_name(vname)
                fnk = normalize_name(former)
                target_ef = None

                if (tp, vnk) in explicit_village_parent_pcode:
                    target_ef = by_pcode_map.get(explicit_village_parent_pcode[(tp, vnk)])
                if target_ef is None:
                    target_ef = by_terr_norm.get((tp, fnk)) or by_terr_norm.get((tp, vnk))
                if target_ef is None:
                    # Fuzzy fallback within same county (high threshold >= 90)
                    cand_keys = [k[1] for k in by_terr_norm if k[0] == tp]
                    if cand_keys:
                        res = process.extractOne(fnk or vnk, cand_keys, scorer=fuzz.ratio)
                        if res and res[1] >= 90:
                            target_ef = by_terr_norm.get((tp, res[0]))

                if target_ef is not None:
                    ep = target_ef["properties"]
                    ep["status"] = "subdivided"
                    ep["is_village_movement"] = True
                    ep["village_pcode"] = vpcode
                    ep["village_name"] = vname
                    ep["village_purchase_type"] = ptype
                    ep["village_purchase_year"] = pyear
                    ep["village_purchase_price"] = pprice
                    ep["village_purchaser_count"] = pcount
                    ep["village_acreage"] = pacres
                    if vname != ep["name"] and vname not in ep["alt_names"]:
                        ep["alt_names"].append(vname)
                    start_yr = pyear or 1860
                    if ep["valid_from"] is None or ep["valid_from"] > start_yr:
                        ep["valid_from"] = start_yr
                    end_yr = max(pyear or 1860, 1860)
                    if ep["valid_to"] is None or ep["valid_to"] < end_yr:
                        ep["valid_to"] = end_yr
                    if sid not in ep["primary_source_ids"]:
                        ep["primary_source_ids"].append(sid)

                    # Try to attach a 1949 polygon if this village's estate didn't have one yet
                    epcode = ep["estate_pcode"]
                    if epcode not in poly_pcodes:
                        v_alias = historical_geo_aliases.get((tp, vnk))
                        v_qname = v_alias or vname
                        v_alts = [x for x in [vname, former, ep["name"]] if x and x != v_qname]
                        m1, s1 = district_aware_match_pool(
                            v_qname, v_alts, tp, dist or ep.get("district"), t1_by_terr, min_score=84, allow_lot_numbers=True
                        )
                        if m1 and s1 >= 86:
                            if target_ef["geometry"] is None:
                                target_ef["geometry"] = {"type": "Point", "coordinates": [m1["lon"], m1["lat"]]}
                                ep["geocode_confidence"] = "historical_map_georef"
                            mpoly = to_multipolygon(m1["geom"], simplify_tol=0.00018, ndigits=5)
                            estates_polygons.append(
                                {
                                    "type": "Feature",
                                    "geometry": mpoly,
                                    "properties": {
                                        "footprint_id": f"POLY-{epcode}-{m1.get('poly_valid_year', 1949)}",
                                        "estate_pcode": epcode,
                                        "area_hectares": compute_area_hectares(mpoly),
                                        "boundary_confidence": m1.get("poly_conf", "georeferenced_map"),
                                        "source_map": m1.get(
                                            "poly_source_map",
                                            "Directorate of Colonial Surveys, 1949 Coastal Villages (digitized via GuyNode)",
                                        ),
                                        "valid_year": m1.get("poly_valid_year", 1949),
                                    },
                                }
                            )
                            poly_pcodes.add(epcode)
                            ep["has_polygon"] = True
                        elif target_ef["geometry"] is None:
                            m2, s2 = district_aware_match_pool(
                                v_qname, v_alts, tp, dist or ep.get("district"), t2_by_terr, min_score=84, allow_lot_numbers=False
                            )
                            if m2:
                                target_ef["geometry"] = {"type": "Point", "coordinates": [m2["lon"], m2["lat"]]}
                                ep["geocode_confidence"] = (
                                    "historical_map_georef"
                                    if (m2.get("is_estate_code") and s2 >= 94)
                                    else "estimated_linear_order"
                                )
                    village_linked_count += 1
                else:
                    # Create a clean village-estate record for 1860 Free Villages without a prior plantation entry
                    epcode = allocator.allocate(tp, f"village__{vnk}")
                    v_alias = historical_geo_aliases.get((tp, vnk))
                    v_qname = v_alias or vname
                    v_alts = [x for x in [vname, former] if x and x != v_qname]
                    m1, s1 = district_aware_match_pool(
                        v_qname, v_alts, tp, dist, t1_by_terr, min_score=84, allow_lot_numbers=True
                    )
                    m2, s2 = (
                        (None, 0)
                        if (m1 and s1 >= 90)
                        else district_aware_match_pool(
                            v_qname, v_alts, tp, dist, t2_by_terr, min_score=84, allow_lot_numbers=False
                        )
                    )
                    pt_geom = None
                    geo_conf_v = "unlocated"
                    has_poly_v = False
                    if m1 and s1 >= 86:
                        pt_geom = {"type": "Point", "coordinates": [m1["lon"], m1["lat"]]}
                        geo_conf_v = "historical_map_georef"
                        mpoly = to_multipolygon(m1["geom"], simplify_tol=0.00018, ndigits=5)
                        estates_polygons.append(
                            {
                                "type": "Feature",
                                "geometry": mpoly,
                                "properties": {
                                    "footprint_id": f"POLY-{epcode}-{m1.get('poly_valid_year', 1949)}",
                                    "estate_pcode": epcode,
                                    "area_hectares": compute_area_hectares(mpoly),
                                    "boundary_confidence": m1.get("poly_conf", "georeferenced_map"),
                                    "source_map": m1.get(
                                        "poly_source_map",
                                        "Directorate of Colonial Surveys, 1949 Coastal Villages (digitized via GuyNode)",
                                    ),
                                    "valid_year": m1.get("poly_valid_year", 1949),
                                },
                            }
                        )
                        poly_pcodes.add(epcode)
                        has_poly_v = True
                    elif m2:
                        pt_geom = {"type": "Point", "coordinates": [m2["lon"], m2["lat"]]}
                        geo_conf_v = (
                            "historical_map_georef"
                            if (m2.get("is_estate_code") and s2 >= 94)
                            else "estimated_linear_order"
                        )

                    new_v_feat = {
                        "type": "Feature",
                        "geometry": pt_geom,
                        "properties": {
                            "estate_pcode": epcode,
                            "territory_pcode": tp,
                            "name": vname,
                            "alt_names": [former] if former and former != vname else [],
                            "estate_type": "provision",
                            "status": "subdivided",
                            "valid_from": pyear or 1860,
                            "valid_to": 1860,
                            "geocode_confidence": geo_conf_v,
                            "enslaved_count": None,
                            "primary_source_ids": [sid],
                            "district": dist,
                            "enslaved_count_notes": None,
                            "has_polygon": has_poly_v,
                            "is_village_movement": True,
                            "village_pcode": vpcode,
                            "village_name": vname,
                            "village_purchase_type": ptype,
                            "village_purchase_year": pyear,
                            "village_purchase_price": pprice,
                            "village_purchaser_count": pcount,
                            "village_acreage": pacres,
                        },
                    }
                    estates_points.append(new_v_feat)
                    by_terr_norm[(tp, vnk)] = new_v_feat
                    by_pcode_map[epcode] = new_v_feat
                    village_created_count += 1

    # Wave 2 Part D: Primary-source linear coastal/river sequence interpolation (1794 Berbice & 1815 DERG)
    linear_interpolated = interpolate_linear_order_sequences(estates_points, county_buffers)

    # Layer E: Temporal lineage events & reconstructed amalgamation footprints (4 pilot corridors)
    lineage_events = build_guyana_lineage_and_footprints(
        estates_points, estates_polygons, register_source
    )

    sources_list = sorted(sources_map.values(), key=lambda x: x["source_id"])
    allocator.save()
    write_staging(
        staging_dir,
        territories,
        estates_points,
        estates_polygons,
        sources_list,
        lineage_events=lineage_events,
    )
    vm_total = sum(1 for e in estates_points if e["properties"].get("is_village_movement"))
    vm_loc = sum(1 for e in estates_points if e["properties"].get("is_village_movement") and e["geometry"] is not None)
    vm_polys = sum(1 for e in estates_points if e["properties"].get("is_village_movement") and e["properties"].get("has_polygon"))
    print(
        f"[ingest] guyana: {len(territories)} territories, {len(estates_points)} estates "
        f"({sum(1 for e in estates_points if e['geometry'])} located, +{linear_interpolated} linear-order), "
        f"{len(estates_polygons)} footprints, {len(sources_list)} sources, {len(lineage_events)} lineage_events | "
        f"Wave2 cleanup: {wave2_dedup_stats} | "
        f"Village Movement: {vm_total} ({vm_loc} located, {vm_polys} polygons)"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest raw plantation datasets into Layers A–D.")
    parser.add_argument("--dataset", choices=["sample", "guyana"], default="guyana")
    parser.add_argument("--input-dir", type=Path, default=None, help="Optional custom territory folder")
    args = parser.parse_args()

    if args.input_dir:
        name = args.input_dir.name
        ingest_generic_folder(args.input_dir, REPO_ROOT / "data" / "staging" / name, REPO_ROOT / "data" / f"pcode_registry_{name}.json")
    elif args.dataset == "sample":
        ingest_generic_folder(REPO_ROOT / "data" / "sample", REPO_ROOT / "data" / "staging" / "sample", None)
    else:
        ingest_guyana(REPO_ROOT / "data" / "staging" / "guyana", REPO_ROOT / "data" / "pcode_registry.json")


if __name__ == "__main__":
    main()
