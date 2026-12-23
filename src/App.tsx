import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AtlasHeader } from "./components/AtlasHeader";
import { EstateDetailDrawer } from "./components/EstateDetailDrawer";
import { FilterSidebar } from "./components/FilterSidebar";
import { PlantationMap, type PlantationMapHandle } from "./components/PlantationMap";
import { findWardContainingPoint } from "./utils/spatial";
import {
  resolveEstateAtYear,
  selectActiveFootprints,
  type CorridorPreset,
} from "./utils/temporal";
import type {
  ArchivalSource,
  BasemapMode,
  ColorByMode,
  CorridorKey,
  DatasetKey,
  EstatePointFeature,
  EstatePolygonFeature,
  FeatureCollection,
  FilterState,
  LineageEvent,
  MunicipalWardFeature,
  RegistryManifest,
  TerritoryFeature,
  ThemeMode,
} from "./types/registry";

const DEFAULT_FILTERS: FilterState = {
  territoryPcode: "all",
  estateType: "all",
  geocodeConfidence: "all",
  useSnapshotYear: false,
  snapshotYear: 1627,
  search: "",
};

function parseInitialHash(): { dataset: DatasetKey; pcode: string | null } {
  const raw = window.location.hash.replace(/^#/, "").trim();
  if (!raw) return { dataset: "guyana", pcode: null };
  const parts = raw.split("/").filter(Boolean);
  if (parts[0] === "sample" || parts[0] === "guyana") {
    return { dataset: parts[0], pcode: parts[1] ?? null };
  }
  return { dataset: "guyana", pcode: parts[0] ?? null };
}

export default function App() {
  const initial = useMemo(() => parseInitialHash(), []);
  const mapRef = useRef<PlantationMapHandle | null>(null);

  const [dataset, setDataset] = useState<DatasetKey>(initial.dataset);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = window.localStorage.getItem("visual-history-theme");
      if (saved === "dark" || saved === "light") return saved;
    } catch {
      // Ignore storage errors
    }
    return "light";
  });
  const [basemap, setBasemap] = useState<BasemapMode>("atlas");
  const [colorBy, setColorBy] = useState<ColorByMode>("estate_type");
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [activeCorridor, setActiveCorridor] = useState<CorridorKey>("all");
  const [selectedPcode, setSelectedPcode] = useState<string | null>(initial.pcode);
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(Boolean(initial.pcode));
  const [loading, setLoading] = useState(true);

  const [territories, setTerritories] = useState<FeatureCollection<TerritoryFeature> | null>(null);
  const [estates, setEstates] = useState<EstatePointFeature[]>([]);
  const [polygons, setPolygons] = useState<FeatureCollection<EstatePolygonFeature> | null>(null);
  const [sources, setSources] = useState<ArchivalSource[]>([]);
  const [lineageEvents, setLineageEvents] = useState<LineageEvent[]>([]);
  const [manifest, setManifest] = useState<RegistryManifest | null>(null);
  const [wards, setWards] = useState<MunicipalWardFeature[]>([]);

  // Sync theme to DOM
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      window.localStorage.setItem("visual-history-theme", theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  // Load Guyana municipal wards once for cross-era Plantation <-> Ward links
  useEffect(() => {
    let active = true;
    fetch("./data/context/guyana-municipal-wards.geojson")
      .then((r) => (r.ok ? r.json() : null))
      .then((fc: FeatureCollection<MunicipalWardFeature> | null) => {
        if (active && fc?.features) setWards(fc.features);
      })
      .catch(() => {
        // Optional context file
      });
    return () => {
      active = false;
    };
  }, []);

  // Fetch active dataset (Layers A–E + manifest)
  useEffect(() => {
    let active = true;
    setLoading(true);
    const base = dataset === "sample" ? "./data/sample" : "./data";

    Promise.all([
      fetch(`${base}/territories.geojson`).then((r) => r.json()),
      fetch(`${base}/estates_points.geojson`).then((r) => r.json()),
      fetch(`${base}/estates_polygons.geojson`).then((r) => r.json()),
      fetch(`${base}/sources.json`).then((r) => r.json()),
      fetch(`${base}/manifest.json`).then((r) => r.json()),
      fetch(`${base}/lineage_events.json`)
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
    ])
      .then(([terr, pts, polys, srcs, mf, evs]) => {
        if (!active) return;
        setTerritories(terr);
        setEstates(pts.features || []);
        setPolygons(polys);
        setSources(srcs || []);
        setManifest(mf);
        setLineageEvents(evs || []);
        setLoading(false);

        // Fit map cleanly once loaded unless deep-linked to a specific estate
        window.setTimeout(() => {
          if (!active) return;
          if (selectedPcode) {
            const match = (pts.features || []).find(
              (f: EstatePointFeature) => f.properties.estate_pcode === selectedPcode
            );
            if (match) {
              const fp = (polys.features || []).find(
                (pf: EstatePolygonFeature) => pf.properties.estate_pcode === selectedPcode
              );
              mapRef.current?.flyToEstate(match, fp ?? null);
              return;
            }
          }
          mapRef.current?.fitToFeatures(pts.features || [], terr.features || []);
        }, 180);
      })
      .catch((err) => {
        console.error("Failed to load plantation registry layers:", err);
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataset]);

  // Persist URL hash deep link
  useEffect(() => {
    const nextHash = selectedPcode ? `#${dataset}/${selectedPcode}` : `#${dataset}`;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, "", nextHash);
    }
  }, [dataset, selectedPcode]);

  const sourcesById = useMemo(() => {
    const m = new Map<string, ArchivalSource>();
    sources.forEach((s) => m.set(s.source_id, s));
    return m;
  }, [sources]);

  const wardsById = useMemo(() => {
    const m = new Map<string, MunicipalWardFeature>();
    wards.forEach((w) => m.set(w.properties.ward_id, w));
    return m;
  }, [wards]);

  const estatesByPcode = useMemo(() => {
    const m = new Map<string, EstatePointFeature>();
    estates.forEach((e) => m.set(e.properties.estate_pcode, e));
    return m;
  }, [estates]);

  const eventsByPcode = useMemo(() => {
    const m = new Map<string, LineageEvent[]>();
    for (const ev of lineageEvents) {
      const involved = new Set([...ev.source_pcodes, ...ev.target_pcodes]);
      involved.forEach((pc) => {
        const list = m.get(pc);
        if (list) list.push(ev);
        else m.set(pc, [ev]);
      });
    }
    return m;
  }, [lineageEvents]);

  const activeFootprintsByEstate = useMemo(() => {
    const allIds = new Set(estates.map((e) => e.properties.estate_pcode));
    const activeList = selectActiveFootprints(
      polygons?.features ?? [],
      allIds,
      filters.useSnapshotYear,
      filters.snapshotYear
    );
    const m = new Map<string, EstatePolygonFeature>();
    activeList.forEach((pf) => m.set(pf.properties.estate_pcode, pf));
    return m;
  }, [polygons, estates, filters.useSnapshotYear, filters.snapshotYear]);

  const filteredEstates = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return estates.filter((feat) => {
      const p = feat.properties;
      if (filters.territoryPcode !== "all" && p.territory_pcode !== filters.territoryPcode) {
        return false;
      }
      if (filters.estateType !== "all" && p.estate_type !== filters.estateType) {
        return false;
      }
      if (
        filters.geocodeConfidence !== "all" &&
        p.geocode_confidence !== filters.geocodeConfidence
      ) {
        return false;
      }
      if (filters.useSnapshotYear) {
        const resolved = resolveEstateAtYear(feat, filters.snapshotYear, eventsByPcode);
        if (!resolved.isActiveAtYear) return false;
      }
      if (!q) return true;
      const hay = [
        p.estate_pcode,
        p.name,
        ...p.alt_names,
        p.district ?? "",
        p.village_name ?? "",
        p.village_pcode ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [estates, filters, eventsByPcode]);

  const selectedEstate = selectedPcode ? estatesByPcode.get(selectedPcode) ?? null : null;
  const selectedFootprint = selectedPcode
    ? activeFootprintsByEstate.get(selectedPcode) ?? null
    : null;

  const selectedEstateWard = useMemo(() => {
    if (dataset !== "guyana" || !selectedEstate?.geometry || wards.length === 0) return null;
    const [lon, lat] = selectedEstate.geometry.coordinates;
    return findWardContainingPoint(lon, lat, wards);
  }, [dataset, selectedEstate, wards]);

  const handleSelectEstate = useCallback(
    (estate: EstatePointFeature) => {
      const pcode = estate.properties.estate_pcode;
      setSelectedPcode(pcode);
      setMobileSheetOpen(true);
      mapRef.current?.flyToEstate(estate, activeFootprintsByEstate.get(pcode) ?? null);
    },
    [activeFootprintsByEstate]
  );

  const handleSelectEstateByPcode = useCallback(
    (pcode: string) => {
      const match = estatesByPcode.get(pcode);
      if (match) handleSelectEstate(match);
    },
    [estatesByPcode, handleSelectEstate]
  );

  const handleInspectWard = useCallback((ward: MunicipalWardFeature) => {
    setMobileSheetOpen(false);
    mapRef.current?.focusWard(ward);
  }, []);

  const handleInspectWardById = useCallback(
    (wardId: string) => {
      const w = wardsById.get(wardId);
      if (w) {
        setMobileSheetOpen(false);
        mapRef.current?.focusWard(w);
      }
    },
    [wardsById]
  );

  const handleSelectTerritory = useCallback(
    (territoryPcode: string) => {
      setFilters((prev) => ({ ...prev, territoryPcode }));
      if (territoryPcode === "all") {
        mapRef.current?.fitToFeatures(estates, territories?.features ?? []);
      } else {
        mapRef.current?.fitToTerritory(territoryPcode, territories?.features ?? []);
      }
    },
    [estates, territories]
  );

  const handleSetTimeline = useCallback((enabled: boolean, year?: number) => {
    setFilters((prev) => ({
      ...prev,
      useSnapshotYear: enabled,
      snapshotYear: year ?? prev.snapshotYear,
    }));
  }, []);

  const handleSelectCorridor = useCallback(
    (corridor: CorridorPreset) => {
      setActiveCorridor(corridor.key);
      setMobileSheetOpen(false);
      if (corridor.key === "all") {
        mapRef.current?.fitToFeatures(estates, territories?.features ?? []);
        return;
      }
      setFilters((prev) => ({
        ...prev,
        territoryPcode: "all",
        useSnapshotYear: true,
        snapshotYear: corridor.startYear,
      }));
      mapRef.current?.flyToView(corridor.center, corridor.zoom);
    },
    [estates, territories]
  );

  const handleResetView = useCallback(() => {
    setSelectedPcode(null);
    setActiveCorridor("all");
    setMobileSheetOpen(false);
    setFilters(DEFAULT_FILTERS);
    mapRef.current?.fitToFeatures(estates, territories?.features ?? []);
  }, [estates, territories]);

  const handleDatasetChange = useCallback((next: DatasetKey) => {
    setSelectedPcode(null);
    setActiveCorridor("all");
    setMobileSheetOpen(false);
    setFilters(DEFAULT_FILTERS);
    setDataset(next);
  }, []);

  return (
    <div className="atlas-shell">
      <AtlasHeader
        dataset={dataset}
        onDatasetChange={handleDatasetChange}
        manifest={manifest}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
      />

      <div className="workspace">
        {mobileSheetOpen && (
          <div
            className="mobile-sheet-backdrop"
            aria-hidden="true"
            onClick={() => setMobileSheetOpen(false)}
          />
        )}

        <aside
          className={`sidebar ${mobileSheetOpen ? "mobile-open" : ""}`}
          aria-label="Plantation registry filters and details"
        >
          <div className="mobile-sheet-handle-bar">
            <span className="mobile-sheet-grab" aria-hidden="true" />
            <span className="mobile-sheet-title">
              {selectedEstate ? selectedEstate.properties.name : `Estates (${filteredEstates.length.toLocaleString()})`}
            </span>
            <button
              type="button"
              id="mobile-sheet-close"
              className="mobile-sheet-close-btn"
              onClick={() => setMobileSheetOpen(false)}
            >
              Show Map ✕
            </button>
          </div>

          {selectedEstate ? (
            <EstateDetailDrawer
              estate={selectedEstate}
              footprint={selectedFootprint}
              containingWard={selectedEstateWard}
              sourcesById={sourcesById}
              estatesByPcode={estatesByPcode}
              wardsById={wardsById}
              lineageEvents={eventsByPcode.get(selectedEstate.properties.estate_pcode) ?? []}
              useTimeline={filters.useSnapshotYear}
              activeYear={filters.snapshotYear}
              onJumpToYear={(yr) => {
                handleSetTimeline(true, yr);
                setMobileSheetOpen(false);
              }}
              onClose={() => setSelectedPcode(null)}
              onZoomToEstate={() => {
                setMobileSheetOpen(false);
                mapRef.current?.flyToEstate(selectedEstate, selectedFootprint);
              }}
              onSelectEstateByPcode={handleSelectEstateByPcode}
              onInspectWard={handleInspectWard}
              onInspectWardById={handleInspectWardById}
              onResetView={handleResetView}
            />
          ) : (
            <FilterSidebar
              manifest={manifest}
              filters={filters}
              onChangeFilters={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
              filteredEstates={filteredEstates}
              eventsByPcode={eventsByPcode}
              colorBy={colorBy}
              loading={loading}
              onSelectEstate={handleSelectEstate}
              onSelectTerritory={handleSelectTerritory}
            />
          )}

          <footer className="sidebar-footer">
            <span>Decoupled Layers A–E · EPSG:4326</span>
            <a
              href="https://github.com/akintayo57/visual_history"
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub
            </a>
          </footer>
        </aside>

        <PlantationMap
          ref={mapRef}
          dataset={dataset}
          onDatasetChange={handleDatasetChange}
          theme={theme}
          basemap={basemap}
          onBasemapChange={setBasemap}
          colorBy={colorBy}
          onColorByChange={setColorBy}
          territories={territories}
          allEstates={estates}
          filteredEstates={filteredEstates}
          polygons={polygons}
          manifest={manifest}
          wards={wards}
          wardsById={wardsById}
          estatesByPcode={estatesByPcode}
          lineageEvents={lineageEvents}
          eventsByPcode={eventsByPcode}
          selectedPcode={selectedPcode}
          mobileSheetOpen={mobileSheetOpen}
          onOpenMobileSheet={() => setMobileSheetOpen(true)}
          onClearSelection={() => setSelectedPcode(null)}
          useSnapshotYear={filters.useSnapshotYear}
          snapshotYear={filters.snapshotYear}
          activeCorridor={activeCorridor}
          onSetTimeline={handleSetTimeline}
          onSelectCorridor={handleSelectCorridor}
          onSelectEstateByPcode={handleSelectEstateByPcode}
          onResetView={handleResetView}
        />
      </div>
    </div>
  );
}
