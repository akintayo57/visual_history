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

    # Load Tier 1 Coastal Village polygons (1949 Colonial Survey)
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
            for nm in dict.fromkeys(names):
                nk = normalize_name(nm)
                if len(nk) >= 2:
                    t1_by_terr[tp].append(
                        {
                            "ref_name": nm,
                            "norm_key": nk,
                            "lon": round(c.x, 5),
                            "lat": round(c.y, 5),
                            "territory_pcode": tp,
                            "geom": geom,
                        }
                    )

    # Load Tier 2 GeoNames (EST/ESTSG/PPL) + GuyNode Gazetteer
    t2_by_terr: dict[str, list[dict[str, Any]]] = defaultdict(list)
    gn_path = GUYANA_RAW_DIR / "GeoName_Places.csv"
    if gn_path.exists():
        cols = [
            "geonameid", "name", "asciiname", "alternatenames", "lat", "lng",
            "fclass", "fcode", "cc", "cc2", "admin1", "admin2", "admin3", "admin4",
            "pop", "elev", "dem", "tz", "moddate",
        ]
        df = pd.read_csv(gn_path, header=None, names=cols, encoding_errors="ignore")
        allowed = {"EST", "ESTSG", "PPL", "PPLL", "PPLX", "PPLQ", "PPLA", "PPLC", "LCTY", "FRM"}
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
            names = [str(row.get("name", "")).strip()]
            alts = str(row.get("alternatenames", "") or "")
            if alts and alts != "nan":
                names.extend([a.strip() for a in alts.split(",")[:6] if a.strip()])
            for nm in dict.fromkeys(names):
                nk = normalize_name(nm)
                if len(nk) >= 2:
                    t2_by_terr[tp].append(
                        {
                            "ref_name": nm,
                            "norm_key": nk,
                            "lon": round(lon, 5),
                            "lat": round(lat, 5),
                            "territory_pcode": tp,
                            "is_estate_code": is_est,
                            "priority": 0 if is_est else 2,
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
            if len(nk) >= 2:
                tp = infer_tpcode_from_point(lon, lat)
                t2_by_terr[tp].append(
                    {
                        "ref_name": nm,
                        "norm_key": nk,
                        "lon": round(lon, 5),
                        "lat": round(lat, 5),
                        "territory_pcode": tp,
                        "is_estate_code": False,
                        "priority": 2,
                    }
                )

    for tp in t2_by_terr:
        t2_by_terr[tp].sort(key=lambda x: x["priority"])

    def match_pool(qkey: str, tp: str, pool_map: dict[str, list[dict[str, Any]]], min_score: int):
        if tp in ("GY-DEM", "GY-ESS", "GY-BER"):
            pool = pool_map.get(tp, [])
        else:
            # For GY-BG unknown county, only accept an unambiguous exact match in a single county
            exact_hits = [
                item
                for sub_tp, sub in pool_map.items()
                if sub_tp != "GY-BG"
                for item in sub
                if item["norm_key"] == qkey
            ]
            hit_counties = {h["territory_pcode"] for h in exact_hits}
            if len(hit_counties) == 1:
                return exact_hits[0], 100
            return None, 0

        if not pool:
            return None, 0
        for item in pool:
            if item["norm_key"] == qkey:
                return item, 100
        choices = [item["norm_key"] for item in pool]
        res = process.extractOne(qkey, choices, scorer=fuzz.token_set_ratio)
        if not res:
            return None, 0
        matched_key, score, idx = res
        strict = fuzz.ratio(qkey, matched_key)
        blended = int(round(0.65 * score + 0.35 * strict))
        if score >= min_score and blended >= min_score and abs(len(qkey) - len(matched_key)) <= max(5, int(len(qkey) * 0.45)):
            return pool[idx], int(round(score))
        return None, 0

    # Load verified 1,382-estate registry
    raw_items = json.loads(GUYANA_REGISTRY_JSON.read_text(encoding="utf-8"))
    sources_map: dict[str, dict[str, Any]] = {}
    estates_points: list[dict[str, Any]] = []
    estates_polygons: list[dict[str, Any]] = []

    # Sort deterministically for stable PCode allocation
    raw_items.sort(key=lambda x: (x.get("county", "Unknown"), normalize_name(x.get("name", ""))))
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

        # Attempt spatial geocoding (Tier 1 polygons -> Tier 2 GeoNames/Gazetteer)
        geo_key = historical_geo_aliases.get((tpcode, nkey), nkey)
        # Disambiguate East Bank Demerara Diamond from Mahaica Creek Diamond
        if (tpcode, nkey) == ("GY-DEM", "diamond") and "east bank" in (item.get("district") or "").lower():
            geo_key = "great diamond"
        m1, s1 = match_pool(geo_key, tpcode, t1_by_terr, 80)
        if not m1 and geo_key != nkey:
            m1, s1 = match_pool(nkey, tpcode, t1_by_terr, 80)
        m2, s2 = (None, 0)
        if not m1 or s1 < 92:
            m2, s2 = match_pool(geo_key, tpcode, t2_by_terr, 80)
            if not m2 and geo_key != nkey:
                m2, s2 = match_pool(nkey, tpcode, t2_by_terr, 80)

        chosen = None
        geo_conf = "unlocated"
        has_poly = False
        chosen_geom = None
        poly_conf = "georeferenced_map"
        poly_source_map = "Directorate of Colonial Surveys, 1949 Coastal Villages (digitized via GuyNode)"
        poly_valid_year = 1949

        if m1 and (s1 >= 85 or (not m2 or s1 >= s2)):
            chosen = m1
            geo_conf = "historical_map_georef"
            has_poly = True
            chosen_geom = m1["geom"]
            if tpcode == "GY-BG" and m1["territory_pcode"] != "GY-BG":
                tpcode = m1["territory_pcode"]
        elif m2:
            chosen = m2
            geo_conf = (
                "historical_map_georef"
                if (m2.get("is_estate_code") and s2 >= 95)
                else "estimated_linear_order"
            )
            if tpcode == "GY-BG" and m2["territory_pcode"] != "GY-BG":
                tpcode = m2["territory_pcode"]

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
                },
            }
        )

    sources_list = sorted(sources_map.values(), key=lambda x: x["source_id"])
    allocator.save()
    write_staging(staging_dir, territories, estates_points, estates_polygons, sources_list)
    print(
        f"[ingest] guyana: {len(territories)} territories, {len(estates_points)} estates "
        f"({sum(1 for e in estates_points if e['geometry'])} located), "
        f"{len(estates_polygons)} footprints, {len(sources_list)} sources"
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
