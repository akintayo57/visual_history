# Visual History — CARICOM Historical Atlas

An interactive visual history atlas of CARICOM territories, starting with **Volume I: Guyana**.

- **Live site (GitHub Pages):** https://akintayo57.github.io/visual_history/
- **Stack:** Plain HTML, CSS, JavaScript, and [Leaflet](https://leafletjs.com/) (no build step required)

## Current Starting Layer — Guyana

The initial map plots all **10 official municipalities** of the Co-operative Republic of Guyana:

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

Features include historic county filters (`Essequibo`, `Demerara`, `Berbice`), instant search, Atlas/Satellite basemap switching, Daylight/Darkroom themes, and historical location dossiers.

## Local Preview

Run a lightweight static server from the repository root:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`.
