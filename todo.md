# Visual History — Guyana Slave Plantations & Village Movement TODO

Focused strictly on **slave plantations (earliest Dutch grants ~1627 through Emancipation)** and the **Village Movement (1839–1856 / 1860 closing snapshot)**.

## In Progress — Remaining Guyana Refinement
- [ ] **Wave 2: Tighten `1794–1838` Plantation Core** — Expand georeferencing for remaining unlocated slavery-era estates, disambiguate same-territory homonyms, and cleanly separate post-1860-only entries from the slavery/village-movement core.

## Backlog — CARICOM Expansion (~20 Territories)
- [ ] **Volume II+ CARICOM Territories** — Ingest and validate Barbados (`BB-*`), Jamaica (`JM-*`), Trinidad & Tobago (`TT-*`), Suriname (`SR-*`), Saint Lucia (`LC-*`), Grenada, St. Vincent, Dominica, Antigua, and St. Kitts & Nevis using `pipeline/run_pipeline.py --input-dir`.
- [ ] **PMTiles vector tile build (Tippecanoe)** — Add PMTiles export step when scaling past 5,000+ estates across all ~20 territories.

## Completed
- [x] Create public GitHub repository `akintayo57/visual_history` and enable GitHub Pages (`https://akintayo57.github.io/visual_history/`).
- [x] Add exact WGS84 GeoJSON borders for Guyana's 10 Administrative Regions, 3 Historic Counties (`Essequibo`, `Demerara`, `Berbice`), and 10 Official Municipalities.
- [x] **Refactor to Historical Plantation Spatial Registry & Web Map spec** — Decoupled Layers A–D (`schema/models.py` + JSON Schemas), reproducible Python pipeline (`pipeline/ingest.py`, `validate.py`, `export.py`), 2-territory / 10-estate synthetic seed (`data/sample/`), React + TypeScript + MapLibre GL JS progressive-zoom frontend, and verified Guyana estates.
- [x] **Shareable Deep Links (URL State)** — Persist active dataset and selected `estate_pcode` in URL hash (`#guyana/GY-DEM-E0...`).
- [x] **Add neighbourhoods, wards, and districts within Guyana's 10 towns and cities** — Built reproducible [pipeline/build_municipal_wards.py](pipeline/build_municipal_wards.py) exporting 147 exact `EPSG:4326` MultiPolygon subdivisions across all 10 towns and cities.
- [x] **Disambiguate plantations vs. civic layers & complete Notable Plantation polygons** — Split controls into independent `Plantations`, `Notable (49)` (default), `Villages`, `Regions`, `Towns`, and `Wards` layers with hatched footprints vs. outline-only ALL-CAPS wards, era-tagged tooltips, two-way Plantation ↔ Ward links, and validated polygons for all 49 notable Guyana plantations.
- [x] **Wave 1: Earliest Dutch Riverine Plantations (`1627–1769`)** — Built [pipeline/build_early_plantations.py](pipeline/build_early_plantations.py) → `data/guyana/early_plantations_pre1794.csv` (46 verified pre-1794 estates from 1627 Fort Nassau / Van Pere, 1658 Pomeroon / Nova Zeelandia, 1669 Kyk-Over-Al, 1736–1769 Essequibo grants, and 1763 Berbice Uprising estates including *Peereboom* and *Lilienburg*).
- [x] **Wave 3: Complete Village Movement Registry (`1839–1860`)** — Built [pipeline/build_village_movement.py](pipeline/build_village_movement.py) → `data/guyana/village_purchases.csv` (150 verified Village Movement records: 17 communal estates, 4 proprietary frontland subdivisions, and 129 1860 Free Village census entries; 128 located, 91 with Layer C footprints, linked via `estate_pcode` with purchase year, price, purchaser count, and acreage).
- [x] **Wave 4: `Villages` Map Layer & `1627–1860` Timeline UI** — Added independent emerald `Villages` layer (`#layer-villages`) with hatched footprints and chronological emergence, structured Village Movement card in the Estate Detail Drawer, and `1627–1860` Year slider with quick-jump buttons (`1627`, `1763`, `1823`, `1834`, `1839`, `1848`, `1860`, `All`).
