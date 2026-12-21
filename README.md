# Visual History — CARICOM Historical Atlas

An interactive visual history atlas of CARICOM territories, starting with **Volume I: Guyana**.

- **Live site (GitHub Pages):** https://akintayo57.github.io/visual_history/
- **Stack:** Plain HTML, CSS, JavaScript, and [Leaflet](https://leafletjs.com/) (no build step required)

## Current Starting Layer — Guyana

The initial map renders **exact geographic boundary polygons** and interactive dossiers across Guyana:

- **10 Administrative Regions** ([`data/boundaries/guyana-regions.geojson`](data/boundaries/guyana-regions.geojson)) — exact national and regional borders (Regions 1–10) from [geoBoundaries](https://www.geoboundaries.org/) (OpenStreetMap ODbL 1.0).
- **3 Historic Counties** ([`data/boundaries/guyana-counties.geojson`](data/boundaries/guyana-counties.geojson)) — river-aligned historic county polygons (*Essequibo*, *Demerara*, *Berbice*) digitized from historical maps & OpenStreetMap via [GuyNode](https://www.guynode.com/admin_boundaries.html).
- **10 Official Municipalities** ([`data/boundaries/guyana-municipalities.geojson`](data/boundaries/guyana-municipalities.geojson)) — exact municipal outer boundaries dissolved from GECOM / Bureau of Statistics census & constituency shapefiles via GuyNode:
  1. **Georgetown** (Capital City — Region 4, Demerara)
  2. **New Amsterdam** (Town — Region 6, Berbice)
  3. **Linden** (Town — Region 10, Demerara)
  4. **Anna Regina** (Town — Region 2, Essequibo)
  5. **Corriverton** (Town — Region 6, Berbice)
  6. **Rose Hall** (Town — Region 6, Berbice)
  7. **Bartica** (Town — Region 7, Essequibo)
  8. **Mabaruma** (Town — Region 1, Essequibo)
  9. **Lethem** (Town — Region 9, Essequibo)
  10. **Mahdia** (Town — Region 8, Essequibo)

Features include `Regions | Counties | Off` boundary toggles, click-to-inspect polygons, county filtering, instant search, exact municipal outline framing on zoom, Atlas/Satellite basemap switching, and Daylight/Darkroom themes.

## Local Preview

Run a lightweight static server from the repository root:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`.
