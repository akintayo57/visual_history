# Visual History — Historical Plantation Spatial Registry & Web Map

A modular, map-first data pipeline and web application built on a **decoupled four-layer spatial architecture** (inspired by UNHCR Core GIS) to model and visualize historic slave plantations across CARICOM territories, starting with **British Guiana (1834 Emancipation Snapshot)**.

- **Live Site (GitHub Pages):** https://akintayo57.github.io/visual_history/
- **Frontend Stack:** React 18 + TypeScript + Vite + [MapLibre GL JS](https://maplibre.org/)
- **Pipeline Stack:** Python 3.12 + Pydantic v2 + Shapely + PyProj + RapidFuzz + PyArrow

## Architecture (Layers A–D)

| Layer | Export File | Role |
| :--- | :--- | :--- |
| **Layer A — Territories** | `public/data/territories.geojson` | Outer `MultiPolygon` borders keyed by deterministic `territory_pcode` (e.g., `GY-DEM`, `GY-ESS`, `GY-BER`, `BB-STP`). |
| **Layer B — Estate Points** | `public/data/estates_points.geojson` | Canonical plantation identity, `estate_pcode` (e.g., `GY-DEM-E0142`), `alt_names`, `estate_type`, `status`, `valid_from`/`valid_to`, `geocode_confidence`, `enslaved_count`, and `primary_source_ids`. Unlocated estates retain `"geometry": null` rather than fabricated coordinates. |
| **Layer C — Estate Footprints** | `public/data/estates_polygons.geojson` | Optional `MultiPolygon` outer perimeters linked via `estate_pcode`, with computed geodesic `area_hectares`, `boundary_confidence`, `source_map`, and `valid_year`. |
| **Layer D — Archival Sources** | `public/data/sources.json` | Deduplicated archival citation table linked by `source_id`. |
| **Manifest** | `public/data/manifest.json` | Row counts per territory, polygon coverage %, and build timestamp. |

### Included Datasets
1. **British Guiana 1834 (`public/data/`):** `1,382` verified plantations across `GY-DEM` (534), `GY-BER` (432), `GY-ESS` (279), and `GY-BG` (137), with `776` geocoded estates, `510` exact `MultiPolygon` footprints (`36.9%` coverage), `347` estates with historical enslaved population counts, and `19` archival sources.
2. **Synthetic Multi-Territory Seed (`data/sample/` → `public/data/sample/`):** `2` territories (`GY-DEM` Demerara, `BB-STP` Saint Peter, Barbados), `10` estates (`4` with linked `MultiPolygon` footprints covering all 4 `boundary_confidence` levels including a canal-split two-part parcel, and `6` point-only including `1` `unlocated` estate) for instant end-to-end validation and testing.

## Quick Start

### 1. Run the Python Data Pipeline
```bash
python3 -m venv .venv
.venv/bin/pip install pydantic shapely pyproj pyshp rapidfuzz pandas pyarrow

# Build, validate, and export both `sample` and `guyana` datasets
.venv/bin/python pipeline/run_pipeline.py --dataset all

# Or run individual stages on the sample seed
.venv/bin/python pipeline/ingest.py --dataset sample
.venv/bin/python pipeline/validate.py --dataset sample
.venv/bin/python pipeline/export.py --dataset sample
```

### 2. Run the Web Map Locally
```bash
npm install
npm run dev
```

Build and typecheck for production:
```bash
npm run build
```

## Adding a New Territory (CSV / GeoJSON)

1. Create a folder under `data/<territory_slug>/` containing:
   - `territories.geojson` — Layer A `FeatureCollection` with `territory_pcode`, `name`, `region`, `era_label`, and `MultiPolygon` geometry (`EPSG:4326`).
   - `estates.csv` — Columns: `territory_pcode,name,alt_names,lon,lat,estate_type,status,valid_from,valid_to,geocode_confidence,enslaved_count,primary_source_ids,district` (pipe-separate multiple `alt_names` and `primary_source_ids`; leave `lon`/`lat` blank for `unlocated` estates).
   - `estates_polygons.geojson` *(optional)* — Layer C `MultiPolygon` features with `estate_name`, `territory_pcode`, `boundary_confidence`, `source_map`, and `valid_year`.
   - `sources.json` — Layer D array of `{ source_id, title, repository, url, citation_text }`.
2. Run the full ingest → validate → export pipeline:
   ```bash
   .venv/bin/python pipeline/run_pipeline.py --input-dir data/<territory_slug>
   ```
3. `pipeline/validate.py` verifies Pydantic schemas, `EPSG:4326` bounds, foreign-key integrity (`territory_pcode`, `estate_pcode`, `source_id`), same-territory duplicate names, and spatial containment before `pipeline/export.py` writes web-ready GeoJSONs, `manifest.json`, and analytics Parquet (`data/exports/<territory_slug>/estates_points.parquet`).
