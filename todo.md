# Visual History — CARICOM Historical Atlas TODO

## Up Next
- [ ] **Georeference remaining `unlocated` Guyana estates** — Match the remaining 582 unlocated early-gazette & Berbice/Demerara/Essequibo estates against 1798/1834/1860 colonial charts to expand Layer C footprint coverage beyond 38.4% (531 footprints).

## Backlog — Volume I: Guyana
- [ ] **Historical locations & heritage pins** — Plot forts (Fort Kyk-Over-Al, Fort Zeelandia, Fort Nassau), 1763 Berbice Uprising sites, 1834/1842 Village Movement sites, and historic monuments.
- [ ] **Additional geographic & administrative boundary layers** — 65 NDCs, Amerindian titled lands, and major river corridors.
- [ ] **Rich media & primary sources** — Attach archival photography and georeferenced historical map overlays (1781 / 1896 / 1914 charts).

## Backlog — CARICOM Expansion (~20 Territories)
- [ ] **Volume II+ CARICOM Territories** — Ingest and validate Barbados (`BB-*`), Jamaica (`JM-*`), Trinidad & Tobago (`TT-*`), Suriname (`SR-*`), Saint Lucia (`LC-*`), Grenada, St. Vincent, Dominica, Antigua, and St. Kitts & Nevis using `pipeline/run_pipeline.py --input-dir`.
- [ ] **PMTiles vector tile build (Tippecanoe)** — Add PMTiles export step when scaling past 5,000+ estates across all ~20 territories.

## Completed
- [x] Create public GitHub repository `akintayo57/visual_history` and enable GitHub Pages (`https://akintayo57.github.io/visual_history/`).
- [x] Add exact WGS84 GeoJSON borders for Guyana's 10 Administrative Regions, 3 Historic Counties (`Essequibo`, `Demerara`, `Berbice`), and 10 Official Municipalities.
- [x] **Refactor to Historical Plantation Spatial Registry & Web Map spec** — Decoupled Layers A–D (`schema/models.py` + JSON Schemas), reproducible Python pipeline (`pipeline/ingest.py`, `validate.py`, `export.py`), 2-territory / 10-estate synthetic seed (`data/sample/`), React + TypeScript + MapLibre GL JS progressive-zoom frontend, and 1,382 verified Guyana estates (800 located, 531 `MultiPolygon` footprints).
- [x] **Shareable Deep Links (URL State)** — Persist active dataset and selected `estate_pcode` in URL hash (`#guyana/GY-DEM-E0...`).
- [x] **Add neighbourhoods, wards, and districts within Guyana's 10 towns and cities** — Built reproducible [pipeline/build_municipal_wards.py](pipeline/build_municipal_wards.py) exporting 147 exact `EPSG:4326` MultiPolygon subdivisions across all 10 towns and cities with a 10-town quick-jump strip and interactive Ward Inspector Card.
- [x] **Disambiguate plantations vs. civic layers & complete 44/44 Notable Plantation polygons** — Split controls into independent `Plantations`, `Notable (44)` (default), `Regions`, `Towns`, and `Wards` layers with hatched footprints vs. outline-only ALL-CAPS wards, era-tagged tooltips, two-way Plantation ↔ Ward links, and validated polygons for all 44 notable Guyana plantations.
