import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import maplibregl, { type GeoJSONSource, type StyleSpecification } from "maplibre-gl";
import { NOTABLE_ESTATE_MAP } from "../constants/notableEstates";
import {
  ESTATE_TYPE_META,
  GEOCODE_CONFIDENCE_META,
  TERRITORY_COLORS,
} from "../constants/styles";
import { createPopupCard, joinPopupParts } from "../utils/popupCard";
import { findEstatesInsideWard } from "../utils/spatial";
import {
  buildLineageArcsGeoJson,
  resolveEstateAtYear,
  selectActiveFootprints,
  type CorridorPreset,
} from "../utils/temporal";
import { TimelineDock } from "./TimelineDock";
import type {
  BasemapMode,
  ColorByMode,
  CorridorKey,
  DatasetKey,
  EstatePointFeature,
  EstatePolygonFeature,
  FeatureCollection,
  LineageEvent,
  MultiPolygonGeometry,
  MunicipalityFeature,
  MunicipalWardFeature,
  PolygonGeometry,
  RegistryManifest,
  TerritoryFeature,
  ThemeMode,
} from "../types/registry";

export interface PlantationMapHandle {
  flyToEstate: (estate: EstatePointFeature, footprint: EstatePolygonFeature | null) => void;
  flyToView: (center: [number, number], zoom: number) => void;
  fitToFeatures: (estates: EstatePointFeature[], territories: TerritoryFeature[]) => void;
  fitToTerritory: (territoryPcode: string, territories: TerritoryFeature[]) => void;
  focusWard: (ward: MunicipalWardFeature) => void;
}

interface PlantationMapProps {
  dataset: DatasetKey;
  onDatasetChange: (next: DatasetKey) => void;
  theme: ThemeMode;
  basemap: BasemapMode;
  onBasemapChange: (mode: BasemapMode) => void;
  colorBy: ColorByMode;
  onColorByChange: (mode: ColorByMode) => void;
  territories: FeatureCollection<TerritoryFeature> | null;
  allEstates: EstatePointFeature[];
  filteredEstates: EstatePointFeature[];
  polygons: FeatureCollection<EstatePolygonFeature> | null;
  manifest: RegistryManifest | null;
  wards: MunicipalWardFeature[];
  wardsById: Map<string, MunicipalWardFeature>;
  estatesByPcode: Map<string, EstatePointFeature>;
  lineageEvents: LineageEvent[];
  eventsByPcode: Map<string, LineageEvent[]>;
  selectedPcode: string | null;
  mobileSheetOpen: boolean;
  onOpenMobileSheet: () => void;
  onClearSelection: () => void;
  useSnapshotYear: boolean;
  snapshotYear: number;
  activeCorridor: CorridorKey;
  onSetTimeline: (enabled: boolean, year?: number) => void;
  onSelectCorridor: (corridor: CorridorPreset) => void;
  onSelectEstateByPcode: (pcode: string) => void;
  onResetView: () => void;
}

const PLANTATION_LAYER_IDS = [
  "territories-fill",
  "territories-outline",
  "territory-badges",
  "estates-polygons-tint",
  "estates-polygons-fill",
  "estates-polygons-surveyed",
  "estates-polygons-georef",
  "estates-polygons-inferred",
  "estates-polygons-amalg",
  "estates-polygons-buffer",
  "estates-polygons-selected",
  "clusters",
  "cluster-count",
  "unclustered-point",
  "selected-point-ring",
];

const NOTABLE_LAYER_IDS = [
  "notable-polygons-fill",
  "notable-polygons-georef",
  "notable-polygons-inferred",
  "notable-polygons-amalg",
  "notable-polygons-buffer",
  "notable-polygons-selected",
  "notable-halo",
  "notable-point",
  "notable-label",
];

const VILLAGE_LAYER_IDS = [
  "village-polygons-fill",
  "village-polygons-line",
  "village-polygons-selected",
  "village-halo",
  "village-point",
  "village-label",
];

function createHatchImageData(isDark: boolean): { width: number; height: number; data: Uint8Array } {
  const size = 12;
  const data = new Uint8Array(size * size * 4);
  // Warm terracotta hatch stripes on transparent backing
  const r = isDark ? 235 : 163;
  const g = isDark ? 128 : 61;
  const b = isDark ? 92 : 32;
  const stripeAlpha = isDark ? 112 : 95;
  const baseAlpha = isDark ? 22 : 18;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const diag = (x + y) % size;
      const onStripe = diag === 0 || diag === 1;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = onStripe ? stripeAlpha : baseAlpha;
    }
  }
  return { width: size, height: size, data };
}

function createVillageHatchImageData(isDark: boolean): {
  width: number;
  height: number;
  data: Uint8Array;
} {
  const size = 12;
  const data = new Uint8Array(size * size * 4);
  // Emerald diagonal hatch for post-Emancipation Village Movement free villages
  const r = isDark ? 88 : 27;
  const g = isDark ? 214 : 122;
  const b = isDark ? 152 : 82;
  const stripeAlpha = isDark ? 120 : 102;
  const baseAlpha = isDark ? 26 : 20;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const diag = (x - y + size * 2) % size;
      const onStripe = diag === 0 || diag === 1;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = onStripe ? stripeAlpha : baseAlpha;
    }
  }
  return { width: size, height: size, data };
}

function computeGeometryBounds(
  geom: PolygonGeometry | MultiPolygonGeometry | null
): [[number, number], [number, number]] | null {
  if (!geom) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  for (const poly of polys) {
    for (const ring of poly) {
      for (const [lon, lat] of ring) {
        if (lon < minX) minX = lon;
        if (lat < minY) minY = lat;
        if (lon > maxX) maxX = lon;
        if (lat > maxY) maxY = lat;
      }
    }
  }
  if (!Number.isFinite(minX)) return null;
  return [
    [minX, minY],
    [maxX, maxY],
  ];
}

function computeTerritoryLabelPoints(
  territories: FeatureCollection<TerritoryFeature> | null,
  manifest: RegistryManifest | null
) {
  const counts = new Map<string, number>();
  (manifest?.territories ?? []).forEach((t) => counts.set(t.territory_pcode, t.estate_count));
  const features = (territories?.features ?? [])
    .filter((f) => f.geometry !== null)
    .map((f) => {
      const b = computeGeometryBounds(f.geometry);
      if (!b) return null;
      const cx = (b[0][0] + b[1][0]) / 2;
      const cy = (b[0][1] + b[1][1]) / 2;
      const cnt = counts.get(f.properties.territory_pcode) ?? 0;
      return {
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [cx, cy] },
        properties: {
          territory_pcode: f.properties.territory_pcode,
          badge_label: `${f.properties.name} (${cnt})`,
        },
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  return { type: "FeatureCollection" as const, features };
}

function buildBasemapStyle(basemap: BasemapMode, theme: ThemeMode): StyleSpecification {
  const isDark = theme === "dark";
  const tileUrl =
    basemap === "satellite"
      ? "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
      : isDark
        ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
        : "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}";

  const sources: StyleSpecification["sources"] = {
    basemap: {
      type: "raster",
      tiles: [tileUrl],
      tileSize: 256,
      maxzoom: 18,
      attribution:
        basemap === "satellite"
          ? "Imagery © Esri · Visual History PCode Registry"
          : "Tiles © Esri · Borders: OSM / GuyNode · Visual History",
    },
  };

  const layers: StyleSpecification["layers"] = [
    {
      id: "basemap-layer",
      type: "raster",
      source: "basemap",
      paint:
        basemap === "atlas" && !isDark
          ? { "raster-saturation": -0.22, "raster-contrast": -0.02 }
          : {},
    },
  ];

  if (basemap === "atlas" && isDark) {
    sources["basemap-dark-ref"] = {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 16,
    };
    layers.push({
      id: "basemap-dark-ref-layer",
      type: "raster",
      source: "basemap-dark-ref",
      paint: { "raster-opacity": 0.72 },
    });
  }

  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources,
    layers,
  };
}

function colorMatchExpression(colorBy: ColorByMode) {
  if (colorBy === "estate_type") {
    return [
      "match",
      ["get", "estate_type"],
      "sugar",
      ESTATE_TYPE_META.sugar.color,
      "coffee",
      ESTATE_TYPE_META.coffee.color,
      "cotton",
      ESTATE_TYPE_META.cotton.color,
      "provision",
      ESTATE_TYPE_META.provision.color,
      "mixed",
      ESTATE_TYPE_META.mixed.color,
      "pen",
      ESTATE_TYPE_META.pen.color,
      ESTATE_TYPE_META.unknown.color,
    ];
  }
  return [
    "match",
    ["get", "geocode_confidence"],
    "verified_survey",
    GEOCODE_CONFIDENCE_META.verified_survey.color,
    "historical_map_georef",
    GEOCODE_CONFIDENCE_META.historical_map_georef.color,
    "parish_centroid",
    GEOCODE_CONFIDENCE_META.parish_centroid.color,
    "estimated_linear_order",
    GEOCODE_CONFIDENCE_META.estimated_linear_order.color,
    GEOCODE_CONFIDENCE_META.unlocated.color,
  ];
}

export const PlantationMap = React.forwardRef<PlantationMapHandle, PlantationMapProps>(
  (
    {
      dataset,
      onDatasetChange,
      theme,
      basemap,
      onBasemapChange,
      colorBy,
      onColorByChange,
      territories,
      allEstates,
      filteredEstates,
      polygons,
      manifest,
      wards,
      wardsById,
      estatesByPcode,
      lineageEvents,
      eventsByPcode,
      selectedPcode,
      mobileSheetOpen,
      onOpenMobileSheet,
      onClearSelection,
      useSnapshotYear,
      snapshotYear,
      activeCorridor,
      onSetTimeline,
      onSelectCorridor,
      onSelectEstateByPcode,
      onResetView,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const popupRef = useRef<maplibregl.Popup | null>(null);

    const [styleReadyVersion, setStyleReadyVersion] = useState(0);
    const [zoomLevel, setZoomLevel] = useState(6.6);
    const [cursorCoords, setCursorCoords] = useState("6.801° N, 58.155° W");
    const [mobileControlsOpen, setMobileControlsOpen] = useState(false);

    useEffect(() => {
      if (mobileSheetOpen) {
        setMobileControlsOpen(false);
      }
    }, [mobileSheetOpen]);

    // Independent layer visibility toggles (Notable Plantations is default on Guyana)
    const [showPlantations, setShowPlantations] = useState(dataset !== "guyana");
    const [showNotable, setShowNotable] = useState(dataset === "guyana");
    const [showVillages, setShowVillages] = useState(false);
    const [showRegions, setShowRegions] = useState(false);
    const [showTowns, setShowTowns] = useState(false);
    const [showWards, setShowWards] = useState(false);

    // Keep Spec Seed visible when switching datasets, and default Guyana to Notable
    useEffect(() => {
      if (dataset === "sample") {
        setShowPlantations(true);
        setShowVillages(false);
      } else {
        setShowNotable(true);
        setShowPlantations(false);
      }
    }, [dataset]);

    const [regionsFc, setRegionsFc] = useState<GeoJSON.FeatureCollection | null>(null);
    const [municipalities, setMunicipalities] = useState<MunicipalityFeature[]>([]);
    const [activeTownId, setActiveTownId] = useState<string | null>(null);
    const [selectedWard, setSelectedWard] = useState<MunicipalWardFeature | null>(null);
    const [hoveredWardId, setHoveredWardId] = useState<string>("");

    const munisRef = useRef<MunicipalityFeature[]>(municipalities);
    munisRef.current = municipalities;
    const wardsRef = useRef<MunicipalWardFeature[]>(wards);
    wardsRef.current = wards;

    // Fetch regions & municipalities GeoJSON once when any civic layer is enabled
    useEffect(() => {
      if (dataset !== "guyana") return;
      if (!showRegions && !showTowns && !showWards) return;
      if (regionsFc && municipalities.length > 0) return;

      let cancelled = false;
      Promise.all([
        fetch("./data/context/guyana-regions.geojson").then((r) => r.json()),
        fetch("./data/context/guyana-municipalities.geojson").then((r) => r.json()),
      ])
        .then(([reg, munis]: [GeoJSON.FeatureCollection, FeatureCollection<MunicipalityFeature>]) => {
          if (cancelled) return;
          setRegionsFc(reg);
          setMunicipalities(munis.features ?? []);
        })
        .catch(() => {
          // Optional civic context layers
        });
      return () => {
        cancelled = true;
      };
    }, [dataset, showRegions, showTowns, showWards, regionsFc, municipalities.length]);

    const wardCountsByTown = useMemo(() => {
      const counts = new Map<string, number>();
      wards.forEach((w) => {
        const id = w.properties.municipality_id;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      });
      return counts;
    }, [wards]);

    // Filter out geometry: null before feeding MapLibre clustered GeoJSONSource
    const locatedGeoJson = useMemo(
      () => ({
        type: "FeatureCollection" as const,
        features: filteredEstates
          .filter((f) => f.geometry !== null)
          .map((f) => {
            if (!useSnapshotYear) return f;
            const res = resolveEstateAtYear(f, snapshotYear, eventsByPcode);
            return {
              ...f,
              properties: {
                ...f.properties,
                name: res.displayName,
              },
            };
          }),
      }),
      [filteredEstates, useSnapshotYear, snapshotYear, eventsByPcode]
    );

    const visiblePolygonsGeoJson = useMemo(() => {
      const visibleIds = new Set(filteredEstates.map((f) => f.properties.estate_pcode));
      return {
        type: "FeatureCollection" as const,
        features: selectActiveFootprints(
          polygons?.features ?? [],
          visibleIds,
          useSnapshotYear,
          snapshotYear
        ),
      };
    }, [polygons, filteredEstates, useSnapshotYear, snapshotYear]);

    const territoryLabelsGeoJson = useMemo(
      () => computeTerritoryLabelPoints(territories, manifest),
      [territories, manifest]
    );

    // Independent Notable Historic Estates GeoJSON (Guyana only; morphs labels & footprints chronologically)
    const notableGeoJson = useMemo(() => {
      if (dataset !== "guyana") {
        return { type: "FeatureCollection" as const, features: [] };
      }
      const features = allEstates
        .filter((e) => {
          if (e.geometry === null || !NOTABLE_ESTATE_MAP.has(e.properties.estate_pcode)) return false;
          if (useSnapshotYear) {
            return resolveEstateAtYear(e, snapshotYear, eventsByPcode).isActiveAtYear;
          }
          return true;
        })
        .map((e) => {
          const entry = NOTABLE_ESTATE_MAP.get(e.properties.estate_pcode)!;
          const resolved = useSnapshotYear
            ? resolveEstateAtYear(e, snapshotYear, eventsByPcode)
            : null;
          return {
            type: "Feature" as const,
            geometry: e.geometry!,
            properties: {
              estate_pcode: e.properties.estate_pcode,
              name: resolved ? resolved.displayName : (entry.label ?? e.properties.name),
              estate_type: e.properties.estate_type,
              enslaved_count: e.properties.enslaved_count,
              territory_pcode: e.properties.territory_pcode,
              temporal_state: resolved?.temporalState ?? "plantation",
            },
          };
        });
      return { type: "FeatureCollection" as const, features };
    }, [dataset, allEstates, useSnapshotYear, snapshotYear, eventsByPcode]);

    const notablePolygonsGeoJson = useMemo(() => {
      if (dataset !== "guyana") {
        return { type: "FeatureCollection" as const, features: [] };
      }
      const visibleNotableIds = new Set(notableGeoJson.features.map((f) => f.properties.estate_pcode));
      return {
        type: "FeatureCollection" as const,
        features: selectActiveFootprints(
          polygons?.features ?? [],
          visibleNotableIds,
          useSnapshotYear,
          snapshotYear
        ),
      };
    }, [dataset, polygons, notableGeoJson, useSnapshotYear, snapshotYear]);

    // Independent Village Movement Layer (1839-1860 Free Villages; emerges chronologically with snapshotYear)
    const villageGeoJson = useMemo(() => {
      if (dataset !== "guyana") {
        return { type: "FeatureCollection" as const, features: [] };
      }
      const features = filteredEstates
        .filter(
          (e) =>
            e.geometry !== null &&
            e.properties.is_village_movement &&
            (!useSnapshotYear || (e.properties.village_purchase_year ?? 1860) <= snapshotYear)
        )
        .map((e) => ({
          type: "Feature" as const,
          geometry: e.geometry!,
          properties: {
            estate_pcode: e.properties.estate_pcode,
            village_pcode: e.properties.village_pcode ?? "",
            name: e.properties.village_name ?? e.properties.name,
            former_name: e.properties.name,
            village_purchase_year: e.properties.village_purchase_year,
            village_purchase_price: e.properties.village_purchase_price ?? "",
            village_purchaser_count: e.properties.village_purchaser_count,
            village_purchase_type: e.properties.village_purchase_type ?? "village_1860_census",
          },
        }));
      return { type: "FeatureCollection" as const, features };
    }, [dataset, filteredEstates, useSnapshotYear, snapshotYear]);

    const villagePolygonsGeoJson = useMemo(() => {
      if (dataset !== "guyana") {
        return { type: "FeatureCollection" as const, features: [] };
      }
      const visibleVillageIds = new Set(villageGeoJson.features.map((f) => f.properties.estate_pcode));
      return {
        type: "FeatureCollection" as const,
        features: selectActiveFootprints(
          polygons?.features ?? [],
          visibleVillageIds,
          useSnapshotYear,
          snapshotYear
        ),
      };
    }, [dataset, polygons, villageGeoJson, useSnapshotYear, snapshotYear]);

    const lineageArcsGeoJson = useMemo(
      () => buildLineageArcsGeoJson(selectedPcode, lineageEvents, estatesByPcode, wardsById),
      [selectedPcode, lineageEvents, estatesByPcode, wardsById]
    );

    const overlappingEstatesForWard = useMemo(() => {
      if (!selectedWard || dataset !== "guyana") return [];
      return findEstatesInsideWard(selectedWard, allEstates);
    }, [selectedWard, dataset, allEstates]);

    const selectCallbackRef = useRef(onSelectEstateByPcode);
    selectCallbackRef.current = onSelectEstateByPcode;

    const latestRef = useRef({
      territories,
      territoryLabelsGeoJson,
      locatedGeoJson,
      visiblePolygonsGeoJson,
      notableGeoJson,
      notablePolygonsGeoJson,
      villageGeoJson,
      villagePolygonsGeoJson,
      lineageArcsGeoJson,
      colorBy,
      selectedPcode,
      theme,
      showPlantations,
      showNotable,
      showVillages,
    });
    latestRef.current = {
      territories,
      territoryLabelsGeoJson,
      locatedGeoJson,
      visiblePolygonsGeoJson,
      notableGeoJson,
      notablePolygonsGeoJson,
      villageGeoJson,
      villagePolygonsGeoJson,
      lineageArcsGeoJson,
      colorBy,
      selectedPcode,
      theme,
      showPlantations,
      showNotable,
      showVillages,
    };

    // Initialize MapLibre instance
    useEffect(() => {
      if (!containerRef.current || mapRef.current) return;
      const isMobileViewport = window.innerWidth <= 960;
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: buildBasemapStyle(basemap, theme),
        center: [-58.45, 6.25],
        zoom: 6.6,
        minZoom: 4,
        maxZoom: 16,
        attributionControl: false,
      });

      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
      map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: "metric" }), "bottom-right");
      map.addControl(
        new maplibregl.AttributionControl({ compact: isMobileViewport }),
        "bottom-right"
      );
      if (isMobileViewport) {
        const collapseAttrib = () => {
          const attribEl = containerRef.current?.querySelector(".maplibregl-ctrl-attrib");
          attribEl?.classList.remove("maplibregl-compact-show");
          attribEl?.removeAttribute("open");
        };
        collapseAttrib();
        map.on("load", collapseAttrib);
      }

      const popup = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 10,
      });
      popupRef.current = popup;

      map.on("zoom", () => {
        setZoomLevel(Number(map.getZoom().toFixed(2)));
      });
      map.on("mousemove", (ev) => {
        const { lat, lng } = ev.lngLat;
        const ns = lat >= 0 ? "N" : "S";
        const ew = lng >= 0 ? "E" : "W";
        setCursorCoords(`${Math.abs(lat).toFixed(3)}° ${ns}, ${Math.abs(lng).toFixed(3)}° ${ew}`);
      });

      // Register interaction handlers once (persisted across setStyle)
      map.on("click", "clusters", async (e) => {
        const features = map.queryRenderedFeatures(e.point, { layers: ["clusters"] });
        const clusterId = features[0]?.properties?.cluster_id;
        const src = map.getSource("estates-points") as GeoJSONSource | undefined;
        if (!src || clusterId === undefined) return;
        const zoom = await src.getClusterExpansionZoom(Number(clusterId));
        const geom = features[0].geometry;
        if (geom.type === "Point") {
          map.easeTo({
            center: geom.coordinates as [number, number],
            zoom: Math.min(zoom + 0.5, 13),
          });
        }
      });

      map.on("click", "notable-point", (e) => {
        const pcode = e.features?.[0]?.properties?.estate_pcode;
        if (pcode) selectCallbackRef.current(String(pcode));
      });

      map.on("click", "notable-polygons-fill", (e) => {
        const priority = ["notable-point", "village-point", "unclustered-point", "clusters"].filter(
          (id) => Boolean(map.getLayer(id))
        );
        if (priority.length > 0 && map.queryRenderedFeatures(e.point, { layers: priority }).length > 0) {
          return;
        }
        const pcode = e.features?.[0]?.properties?.estate_pcode;
        if (pcode) selectCallbackRef.current(String(pcode));
      });

      map.on("click", "village-point", (e) => {
        const pcode = e.features?.[0]?.properties?.estate_pcode;
        if (pcode) selectCallbackRef.current(String(pcode));
      });

      map.on("click", "village-polygons-fill", (e) => {
        const priority = ["notable-point", "village-point", "unclustered-point", "clusters"].filter(
          (id) => Boolean(map.getLayer(id))
        );
        if (priority.length > 0 && map.queryRenderedFeatures(e.point, { layers: priority }).length > 0) {
          return;
        }
        const pcode = e.features?.[0]?.properties?.estate_pcode;
        if (pcode) selectCallbackRef.current(String(pcode));
      });

      map.on("click", "unclustered-point", (e) => {
        const pcode = e.features?.[0]?.properties?.estate_pcode;
        if (pcode) selectCallbackRef.current(String(pcode));
      });

      map.on("click", "estates-polygons-fill", (e) => {
        const priority = ["notable-point", "village-point", "unclustered-point", "clusters"].filter(
          (id) => Boolean(map.getLayer(id))
        );
        if (priority.length > 0 && map.queryRenderedFeatures(e.point, { layers: priority }).length > 0) {
          return;
        }
        const pcode = e.features?.[0]?.properties?.estate_pcode;
        if (pcode) selectCallbackRef.current(String(pcode));
      });

      // Click a town boundary to zoom into that town
      map.on("click", "ctx-munis-hit", (e) => {
        const priority = [
          "notable-point",
          "village-point",
          "unclustered-point",
          "clusters",
          "ctx-wards-hit",
        ].filter((id) => Boolean(map.getLayer(id)));
        if (priority.length > 0 && map.queryRenderedFeatures(e.point, { layers: priority }).length > 0) {
          return;
        }
        const mid = e.features?.[0]?.properties?.id;
        const match = munisRef.current.find((m) => m.properties.id === mid);
        if (!match) return;
        const b = computeGeometryBounds(match.geometry);
        if (b) {
          setActiveTownId(match.properties.id);
          map.fitBounds(b, { padding: 64, maxZoom: 13.2, duration: 750 });
        }
      });

      // Click a municipal ward to inspect it (yields to point markers when directly overlapping)
      map.on("click", "ctx-wards-hit", (e) => {
        const priority = ["notable-point", "village-point", "unclustered-point", "clusters"].filter(
          (id) => Boolean(map.getLayer(id))
        );
        if (priority.length > 0 && map.queryRenderedFeatures(e.point, { layers: priority }).length > 0) {
          return;
        }
        const wid = e.features?.[0]?.properties?.ward_id;
        const match = wardsRef.current.find((w) => w.properties.ward_id === wid);
        if (match) {
          setSelectedWard(match);
          setActiveTownId(match.properties.municipality_id);
        }
      });

      // Hover tooltips with explicit era pill badges
      map.on("mouseenter", "notable-point", (e) => {
        map.getCanvas().style.cursor = "pointer";
        const f = e.features?.[0];
        if (!f || f.geometry.type !== "Point") return;
        const p = f.properties ?? {};
        const ens = p.enslaved_count ? `${p.enslaved_count} enslaved` : null;
        popup
          .setLngLat(f.geometry.coordinates as [number, number])
          .setDOMContent(
            createPopupCard({
              eraClass: "notable",
              badgeText: "Notable Plantation",
              title: p.name != null ? String(p.name) : "",
              subtitle: joinPopupParts([p.estate_pcode, p.estate_type, ens]),
            })
          )
          .addTo(map);
      });
      map.on("mouseleave", "notable-point", () => {
        map.getCanvas().style.cursor = "";
        popup.remove();
      });

      map.on("mouseenter", "village-point", (e) => {
        map.getCanvas().style.cursor = "pointer";
        const f = e.features?.[0];
        if (!f || f.geometry.type !== "Point") return;
        const p = f.properties ?? {};
        const name = p.name != null ? String(p.name) : "";
        const yr = p.village_purchase_year ? `(${p.village_purchase_year})` : "(1860 Census)";
        const title = name ? `${name} ${yr}` : yr;
        const former =
          p.former_name && p.former_name !== p.name ? `fmr. ${p.former_name}` : null;
        popup
          .setLngLat(f.geometry.coordinates as [number, number])
          .setDOMContent(
            createPopupCard({
              eraClass: "village",
              badgeText: "Free Village · Village Movement",
              title,
              subtitle: joinPopupParts([
                p.village_pcode || p.estate_pcode,
                p.village_purchase_price,
                former,
              ]),
            })
          )
          .addTo(map);
      });
      map.on("mouseleave", "village-point", () => {
        map.getCanvas().style.cursor = "";
        popup.remove();
      });

      map.on("mouseenter", "unclustered-point", (e) => {
        map.getCanvas().style.cursor = "pointer";
        const f = e.features?.[0];
        if (!f || f.geometry.type !== "Point") return;
        const p = f.properties ?? {};
        const ens = p.enslaved_count ? `${p.enslaved_count} enslaved` : null;
        popup
          .setLngLat(f.geometry.coordinates as [number, number])
          .setDOMContent(
            createPopupCard({
              eraClass: "plantation",
              badgeText: "Historical Plantation",
              title: p.name != null ? String(p.name) : "",
              subtitle: joinPopupParts([p.estate_pcode, p.estate_type, ens]),
            })
          )
          .addTo(map);
      });
      map.on("mouseleave", "unclustered-point", () => {
        map.getCanvas().style.cursor = "";
        popup.remove();
      });

      map.on("mousemove", "ctx-wards-hit", (e) => {
        const pointLayers = ["notable-point", "village-point", "unclustered-point"].filter((id) =>
          Boolean(map.getLayer(id))
        );
        if (
          pointLayers.length > 0 &&
          map.queryRenderedFeatures(e.point, { layers: pointLayers }).length > 0
        ) {
          setHoveredWardId("");
          return;
        }
        map.getCanvas().style.cursor = "pointer";
        const p = e.features?.[0]?.properties;
        if (!p) return;
        setHoveredWardId(String(p.ward_id ?? ""));
        const popNum =
          p.population_2012 != null && p.population_2012 !== "" ? Number(p.population_2012) : NaN;
        const popNote =
          Number.isFinite(popNum) && popNum !== 0 ? `Pop. ${popNum.toLocaleString()}` : null;
        const areaNum =
          p.area_hectares != null && p.area_hectares !== "" ? Number(p.area_hectares) : NaN;
        const areaNote =
          Number.isFinite(areaNum) && areaNum !== 0 ? `${areaNum.toLocaleString()} ha` : null;
        popup
          .setLngLat(e.lngLat)
          .setDOMContent(
            createPopupCard({
              eraClass: "ward",
              badgeText: joinPopupParts(["Modern Ward", p.municipality_name]),
              title: p.name != null ? String(p.name) : "",
              subtitle: joinPopupParts([p.subdivision_type, areaNote, popNote]),
            })
          )
          .addTo(map);
      });
      map.on("mouseleave", "ctx-wards-hit", () => {
        map.getCanvas().style.cursor = "";
        setHoveredWardId("");
        popup.remove();
      });

      map.on("mouseenter", "clusters", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "clusters", () => {
        map.getCanvas().style.cursor = "";
      });
      map.on("mouseenter", "estates-polygons-fill", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "estates-polygons-fill", () => {
        map.getCanvas().style.cursor = "";
      });
      map.on("mouseenter", "notable-polygons-fill", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "notable-polygons-fill", () => {
        map.getCanvas().style.cursor = "";
      });
      map.on("mouseenter", "village-polygons-fill", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "village-polygons-fill", () => {
        map.getCanvas().style.cursor = "";
      });
      map.on("mouseenter", "ctx-munis-hit", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "ctx-munis-hit", () => {
        map.getCanvas().style.cursor = "";
      });

      map.on("style.load", () => {
        const cur = latestRef.current;
        const isDark = cur.theme === "dark";
        const selectedStroke = isDark ? "#f5efe4" : "#191714";
        const selectedTarget = cur.selectedPcode ?? "";
        const plantVis = cur.showPlantations ? "visible" : "none";
        const notableVis = cur.showNotable ? "visible" : "none";
        const villageVis = cur.showVillages ? "visible" : "none";

        // Register diagonal archival hatch patterns for Layer C footprints & Village Movement
        if (map.hasImage("plantation-hatch")) {
          map.removeImage("plantation-hatch");
        }
        map.addImage("plantation-hatch", createHatchImageData(isDark));
        if (map.hasImage("village-hatch")) {
          map.removeImage("village-hatch");
        }
        map.addImage("village-hatch", createVillageHatchImageData(isDark));

        // Add data sources immediately populated with latest state
        map.addSource("territories", {
          type: "geojson",
          data: (cur.territories ?? {
            type: "FeatureCollection",
            features: [],
          }) as unknown as GeoJSON.FeatureCollection,
        });
        map.addSource("territory-labels", {
          type: "geojson",
          data: cur.territoryLabelsGeoJson as unknown as GeoJSON.FeatureCollection,
        });
        map.addSource("estates-polygons", {
          type: "geojson",
          data: cur.visiblePolygonsGeoJson as unknown as GeoJSON.FeatureCollection,
        });
        map.addSource("estates-points", {
          type: "geojson",
          data: cur.locatedGeoJson as unknown as GeoJSON.FeatureCollection,
          cluster: true,
          clusterMaxZoom: 8,
          clusterRadius: 42,
        });
        map.addSource("notable-estates", {
          type: "geojson",
          data: cur.notableGeoJson as unknown as GeoJSON.FeatureCollection,
        });

        // Layer A: Historic Colony Territories
        map.addLayer({
          id: "territories-fill",
          type: "fill",
          source: "territories",
          layout: { visibility: plantVis },
          paint: {
            "fill-color": [
              "match",
              ["get", "territory_pcode"],
              "GY-ESS",
              TERRITORY_COLORS["GY-ESS"],
              "GY-DEM",
              TERRITORY_COLORS["GY-DEM"],
              "GY-BER",
              TERRITORY_COLORS["GY-BER"],
              "BB-STP",
              TERRITORY_COLORS["BB-STP"],
              "#7a6a58",
            ],
            "fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.12, 9, 0.03],
          },
        });

        map.addLayer({
          id: "territories-outline",
          type: "line",
          source: "territories",
          layout: { visibility: plantVis },
          paint: {
            "line-color": [
              "match",
              ["get", "territory_pcode"],
              "GY-ESS",
              TERRITORY_COLORS["GY-ESS"],
              "GY-DEM",
              TERRITORY_COLORS["GY-DEM"],
              "GY-BER",
              TERRITORY_COLORS["GY-BER"],
              "BB-STP",
              TERRITORY_COLORS["BB-STP"],
              "#6e6254",
            ],
            "line-width": 1.6,
            "line-dasharray": [4, 3],
            "line-opacity": 0.8,
          },
        });

        // Layer C: Plantation Footprints — warm terracotta diagonal hatch pattern
        map.addLayer({
          id: "estates-polygons-tint",
          type: "fill",
          source: "estates-polygons",
          minzoom: 9.2,
          layout: { visibility: plantVis },
          paint: {
            "fill-color": "#a33d20",
            "fill-opacity": [
              "case",
              ["==", ["get", "estate_pcode"], selectedTarget],
              0.24,
              0.04,
            ],
          },
        });

        map.addLayer({
          id: "estates-polygons-fill",
          type: "fill",
          source: "estates-polygons",
          minzoom: 9.2,
          layout: { visibility: plantVis },
          paint: {
            "fill-pattern": "plantation-hatch",
            "fill-opacity": [
              "case",
              ["==", ["get", "estate_pcode"], selectedTarget],
              1,
              ["==", ["get", "boundary_confidence"], "approximate_buffer"],
              0.65,
              0.88,
            ],
          },
        });

        // Distinct stroke/dash styles per boundary_confidence enum
        map.addLayer({
          id: "estates-polygons-surveyed",
          type: "line",
          source: "estates-polygons",
          minzoom: 9.2,
          filter: ["==", ["get", "boundary_confidence"], "surveyed_plan"],
          layout: { visibility: plantVis },
          paint: {
            "line-color": isDark ? "#f08a66" : "#7f2710",
            "line-width": 2.6,
            "line-opacity": 0.95,
          },
        });

        map.addLayer({
          id: "estates-polygons-georef",
          type: "line",
          source: "estates-polygons",
          minzoom: 9.2,
          filter: ["==", ["get", "boundary_confidence"], "georeferenced_map"],
          layout: { visibility: plantVis },
          paint: {
            "line-color": isDark ? "#e07a5f" : "#a33d20",
            "line-width": 1.8,
            "line-opacity": 0.9,
          },
        });

        map.addLayer({
          id: "estates-polygons-inferred",
          type: "line",
          source: "estates-polygons",
          minzoom: 9.2,
          filter: [
            "all",
            ["==", ["get", "boundary_confidence"], "inferred_adjacent_strips"],
            ["!=", ["get", "reconstruction_method"], "reconstructed_amalgamation"],
          ],
          layout: { visibility: plantVis },
          paint: {
            "line-color": isDark ? "#c98b5b" : "#9c4b1e",
            "line-width": 1.8,
            "line-dasharray": [5, 3],
            "line-opacity": 0.9,
          },
        });

        map.addLayer({
          id: "estates-polygons-amalg",
          type: "line",
          source: "estates-polygons",
          minzoom: 8.2,
          filter: ["==", ["get", "reconstruction_method"], "reconstructed_amalgamation"],
          layout: { visibility: plantVis },
          paint: {
            "line-color": isDark ? "#f59e0b" : "#b45309",
            "line-width": 2.8,
            "line-dasharray": [6, 2, 2, 2],
            "line-opacity": 0.95,
          },
        });

        map.addLayer({
          id: "estates-polygons-buffer",
          type: "line",
          source: "estates-polygons",
          minzoom: 9.2,
          filter: ["==", ["get", "boundary_confidence"], "approximate_buffer"],
          layout: { visibility: plantVis },
          paint: {
            "line-color": isDark ? "#e6b86a" : "#94641f",
            "line-width": 1.6,
            "line-dasharray": [2, 3],
            "line-opacity": 0.88,
          },
        });

        map.addLayer({
          id: "estates-polygons-selected",
          type: "line",
          source: "estates-polygons",
          filter: ["==", ["get", "estate_pcode"], selectedTarget],
          layout: { visibility: plantVis },
          paint: {
            "line-color": selectedStroke,
            "line-width": 3,
          },
        });

        // Low-zoom territory count badges
        map.addLayer({
          id: "territory-badges",
          type: "symbol",
          source: "territory-labels",
          maxzoom: 8.5,
          layout: {
            visibility: plantVis,
            "text-field": ["get", "badge_label"],
            "text-font": ["Noto Sans Bold"],
            "text-size": 11.5,
            "text-offset": [0, 1.4],
          },
          paint: {
            "text-color": isDark ? "#f2ece1" : "#2a241e",
            "text-halo-color": isDark ? "#1a1714" : "#f7f3eb",
            "text-halo-width": 1.8,
          },
        });

        // Layer B: Low-zoom Clusters
        map.addLayer({
          id: "clusters",
          type: "circle",
          source: "estates-points",
          filter: ["has", "point_count"],
          layout: { visibility: plantVis },
          paint: {
            "circle-color": [
              "step",
              ["get", "point_count"],
              "#b86c3a",
              25,
              "#a33d20",
              100,
              "#762712",
            ],
            "circle-radius": ["step", ["get", "point_count"], 15, 25, 20, 100, 26],
            "circle-stroke-width": 2,
            "circle-stroke-color": isDark ? "#231e19" : "#f7f3eb",
            "circle-opacity": 0.92,
          },
        });

        map.addLayer({
          id: "cluster-count",
          type: "symbol",
          source: "estates-points",
          filter: ["has", "point_count"],
          layout: {
            visibility: plantVis,
            "text-field": ["get", "point_count_abbreviated"],
            "text-font": ["Noto Sans Bold"],
            "text-size": 11.5,
          },
          paint: {
            "text-color": "#faf7f2",
          },
        });

        // Layer B: Mid/High-zoom Unclustered Estate Points
        map.addLayer({
          id: "unclustered-point",
          type: "circle",
          source: "estates-points",
          filter: ["!", ["has", "point_count"]],
          layout: { visibility: plantVis },
          paint: {
            "circle-color": colorMatchExpression(cur.colorBy) as maplibregl.ExpressionSpecification,
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 4.5, 11, 6, 14, 7.5],
            "circle-stroke-width": 1.3,
            "circle-stroke-color": isDark ? "#1c1916" : "#f7f3eb",
            "circle-opacity": 0.92,
          },
        });

        map.addLayer({
          id: "selected-point-ring",
          type: "circle",
          source: "estates-points",
          filter: ["==", ["get", "estate_pcode"], selectedTarget],
          layout: { visibility: plantVis },
          paint: {
            "circle-radius": 11,
            "circle-color": "transparent",
            "circle-stroke-width": 2.6,
            "circle-stroke-color": selectedStroke,
          },
        });

        // Separate Notable Plantations landmark layer (44 notable polygons + pins + concise name labels)
        map.addSource("notable-polygons", {
          type: "geojson",
          data: cur.notablePolygonsGeoJson as unknown as GeoJSON.FeatureCollection,
        });

        map.addLayer({
          id: "notable-polygons-fill",
          type: "fill",
          source: "notable-polygons",
          minzoom: 8.2,
          layout: { visibility: notableVis },
          paint: {
            "fill-pattern": "plantation-hatch",
            "fill-opacity": [
              "case",
              ["==", ["get", "estate_pcode"], selectedTarget],
              1,
              ["==", ["get", "boundary_confidence"], "approximate_buffer"],
              0.55,
              0.92,
            ],
          },
        });

        map.addLayer({
          id: "notable-polygons-georef",
          type: "line",
          source: "notable-polygons",
          minzoom: 8.2,
          filter: ["==", ["get", "boundary_confidence"], "georeferenced_map"],
          layout: { visibility: notableVis },
          paint: {
            "line-color": isDark ? "#f2b84b" : "#9c590a",
            "line-width": 2.1,
            "line-opacity": 0.95,
          },
        });

        map.addLayer({
          id: "notable-polygons-inferred",
          type: "line",
          source: "notable-polygons",
          minzoom: 8.2,
          filter: [
            "all",
            ["==", ["get", "boundary_confidence"], "inferred_adjacent_strips"],
            ["!=", ["get", "reconstruction_method"], "reconstructed_amalgamation"],
          ],
          layout: { visibility: notableVis },
          paint: {
            "line-color": isDark ? "#f2b84b" : "#9c590a",
            "line-width": 2.0,
            "line-dasharray": [5, 3],
            "line-opacity": 0.92,
          },
        });

        map.addLayer({
          id: "notable-polygons-amalg",
          type: "line",
          source: "notable-polygons",
          minzoom: 7.5,
          filter: ["==", ["get", "reconstruction_method"], "reconstructed_amalgamation"],
          layout: { visibility: notableVis },
          paint: {
            "line-color": isDark ? "#fbbf24" : "#b45309",
            "line-width": 3.0,
            "line-dasharray": [6, 2, 2, 2],
            "line-opacity": 0.98,
          },
        });

        map.addLayer({
          id: "notable-polygons-buffer",
          type: "line",
          source: "notable-polygons",
          minzoom: 8.2,
          filter: ["==", ["get", "boundary_confidence"], "approximate_buffer"],
          layout: { visibility: notableVis },
          paint: {
            "line-color": isDark ? "#f0c975" : "#8f6218",
            "line-width": 1.8,
            "line-dasharray": [2, 3],
            "line-opacity": 0.9,
          },
        });

        map.addLayer({
          id: "notable-polygons-selected",
          type: "line",
          source: "notable-polygons",
          minzoom: 8.2,
          filter: ["==", ["get", "estate_pcode"], selectedTarget],
          layout: { visibility: notableVis },
          paint: {
            "line-color": selectedStroke,
            "line-width": 3,
          },
        });

        map.addLayer({
          id: "notable-halo",
          type: "circle",
          source: "notable-estates",
          layout: { visibility: notableVis },
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 9, 12, 12],
            "circle-color": isDark ? "#e5a93c" : "#c78316",
            "circle-opacity": 0.24,
            "circle-stroke-width": 1.6,
            "circle-stroke-color": isDark ? "#f0bc58" : "#9c620a",
          },
        });

        map.addLayer({
          id: "notable-point",
          type: "circle",
          source: "notable-estates",
          layout: { visibility: notableVis },
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 4.5, 12, 6.2],
            "circle-color": isDark ? "#f2b84b" : "#b86b0b",
            "circle-stroke-width": 1.6,
            "circle-stroke-color": isDark ? "#1b1713" : "#fffaf0",
          },
        });

        map.addLayer({
          id: "notable-label",
          type: "symbol",
          source: "notable-estates",
          layout: {
            visibility: notableVis,
            "text-field": ["get", "name"],
            "text-font": ["Noto Sans Bold"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 6, 10, 11, 11.5],
            "text-offset": [0, 1.35],
            "text-max-width": 11,
            "text-allow-overlap": false,
          },
          paint: {
            "text-color": isDark ? "#f7d58b" : "#6e3d05",
            "text-halo-color": isDark ? "#1a1714" : "#fffaf0",
            "text-halo-width": 1.8,
          },
        });

        // Independent Village Movement Layer (1839-1860 Free Villages — emerald hatch footprints + pins)
        map.addSource("village-polygons", {
          type: "geojson",
          data: cur.villagePolygonsGeoJson as unknown as GeoJSON.FeatureCollection,
        });
        map.addSource("village-estates", {
          type: "geojson",
          data: cur.villageGeoJson as unknown as GeoJSON.FeatureCollection,
        });

        map.addLayer({
          id: "village-polygons-fill",
          type: "fill",
          source: "village-polygons",
          minzoom: 8.2,
          layout: { visibility: villageVis },
          paint: {
            "fill-pattern": "village-hatch",
            "fill-opacity": [
              "case",
              ["==", ["get", "estate_pcode"], selectedTarget],
              1,
              0.92,
            ],
          },
        });

        map.addLayer({
          id: "village-polygons-line",
          type: "line",
          source: "village-polygons",
          minzoom: 8.2,
          layout: { visibility: villageVis },
          paint: {
            "line-color": isDark ? "#58d698" : "#156341",
            "line-width": 2.0,
            "line-opacity": 0.94,
          },
        });

        map.addLayer({
          id: "village-polygons-selected",
          type: "line",
          source: "village-polygons",
          minzoom: 8.2,
          filter: ["==", ["get", "estate_pcode"], selectedTarget],
          layout: { visibility: villageVis },
          paint: {
            "line-color": selectedStroke,
            "line-width": 3,
          },
        });

        map.addLayer({
          id: "village-halo",
          type: "circle",
          source: "village-estates",
          layout: { visibility: villageVis },
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 8.5, 12, 11.5],
            "circle-color": isDark ? "#4fd190" : "#1b7a52",
            "circle-opacity": 0.22,
            "circle-stroke-width": 1.5,
            "circle-stroke-color": isDark ? "#6be0a6" : "#145e3e",
          },
        });

        map.addLayer({
          id: "village-point",
          type: "circle",
          source: "village-estates",
          layout: { visibility: villageVis },
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 4.2, 12, 6.0],
            "circle-color": isDark ? "#58d698" : "#1b7a52",
            "circle-stroke-width": 1.5,
            "circle-stroke-color": isDark ? "#131f19" : "#f4fbf7",
          },
        });

        map.addLayer({
          id: "village-label",
          type: "symbol",
          source: "village-estates",
          layout: {
            visibility: villageVis,
            "text-field": ["get", "name"],
            "text-font": ["Noto Sans Bold"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 6, 9.8, 11, 11.2],
            "text-offset": [0, 1.35],
            "text-max-width": 11,
            "text-allow-overlap": false,
          },
          paint: {
            "text-color": isDark ? "#9bf2c6" : "#0f4f33",
            "text-halo-color": isDark ? "#131c17" : "#f4fbf7",
            "text-halo-width": 1.8,
          },
        });

        // Layer E: Curved dashed lineage connector arcs for selected estate
        map.addSource("lineage-arcs", {
          type: "geojson",
          data: cur.lineageArcsGeoJson as unknown as GeoJSON.FeatureCollection,
        });

        map.addLayer({
          id: "lineage-arcs-line",
          type: "line",
          source: "lineage-arcs",
          paint: {
            "line-color": [
              "match",
              ["get", "event_type"],
              "merged",
              isDark ? "#fbbf24" : "#b45309",
              "village_purchase",
              isDark ? "#58d698" : "#156341",
              "frontland_split",
              isDark ? "#58d698" : "#156341",
              "municipal_absorption",
              isDark ? "#6cc1e3" : "#146b87",
              isDark ? "#f09574" : "#a33d20",
            ],
            "line-width": 2.4,
            "line-dasharray": [4, 2.5],
            "line-opacity": 0.92,
          },
        });

        setStyleReadyVersion((v) => v + 1);
      });

      mapRef.current = map;
      return () => {
        popup.remove();
        map.remove();
        mapRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Switch basemap / theme style cleanly
    const prevStyleRef = useRef(`${basemap}:${theme}`);
    useEffect(() => {
      const key = `${basemap}:${theme}`;
      if (prevStyleRef.current === key || !mapRef.current) return;
      prevStyleRef.current = key;
      mapRef.current.setStyle(buildBasemapStyle(basemap, theme));
    }, [basemap, theme]);

    // Sync GeoJSON sources whenever data or style updates
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !map.getSource("estates-points")) return;

      const terrSrc = map.getSource("territories") as GeoJSONSource | undefined;
      if (terrSrc && territories) {
        terrSrc.setData(territories as unknown as GeoJSON.FeatureCollection);
      }

      const lblSrc = map.getSource("territory-labels") as GeoJSONSource | undefined;
      if (lblSrc) {
        lblSrc.setData(territoryLabelsGeoJson as unknown as GeoJSON.FeatureCollection);
      }

      const ptsSrc = map.getSource("estates-points") as GeoJSONSource | undefined;
      if (ptsSrc) {
        ptsSrc.setData(locatedGeoJson as unknown as GeoJSON.FeatureCollection);
      }

      const polySrc = map.getSource("estates-polygons") as GeoJSONSource | undefined;
      if (polySrc) {
        polySrc.setData(visiblePolygonsGeoJson as unknown as GeoJSON.FeatureCollection);
      }

      const notableSrc = map.getSource("notable-estates") as GeoJSONSource | undefined;
      if (notableSrc) {
        notableSrc.setData(notableGeoJson as unknown as GeoJSON.FeatureCollection);
      }

      const notablePolySrc = map.getSource("notable-polygons") as GeoJSONSource | undefined;
      if (notablePolySrc) {
        notablePolySrc.setData(notablePolygonsGeoJson as unknown as GeoJSON.FeatureCollection);
      }

      const villageSrc = map.getSource("village-estates") as GeoJSONSource | undefined;
      if (villageSrc) {
        villageSrc.setData(villageGeoJson as unknown as GeoJSON.FeatureCollection);
      }

      const villagePolySrc = map.getSource("village-polygons") as GeoJSONSource | undefined;
      if (villagePolySrc) {
        villagePolySrc.setData(villagePolygonsGeoJson as unknown as GeoJSON.FeatureCollection);
      }

      const arcsSrc = map.getSource("lineage-arcs") as GeoJSONSource | undefined;
      if (arcsSrc) {
        arcsSrc.setData(lineageArcsGeoJson as unknown as GeoJSON.FeatureCollection);
      }
    }, [
      styleReadyVersion,
      territories,
      territoryLabelsGeoJson,
      locatedGeoJson,
      visiblePolygonsGeoJson,
      notableGeoJson,
      notablePolygonsGeoJson,
      villageGeoJson,
      villagePolygonsGeoJson,
      lineageArcsGeoJson,
    ]);

    // Toggle Plantations, Notable & Villages layer visibility independently
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !map.getLayer("unclustered-point")) return;
      const plantVis = showPlantations ? "visible" : "none";
      PLANTATION_LAYER_IDS.forEach((id) => {
        if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", plantVis);
      });
      const notableVis = showNotable && dataset === "guyana" ? "visible" : "none";
      NOTABLE_LAYER_IDS.forEach((id) => {
        if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", notableVis);
      });
      const villageVis = showVillages && dataset === "guyana" ? "visible" : "none";
      VILLAGE_LAYER_IDS.forEach((id) => {
        if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", villageVis);
      });
    }, [showPlantations, showNotable, showVillages, dataset, styleReadyVersion]);

    // Sync point coloring mode (estate_type vs geocode_confidence)
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !map.getLayer("unclustered-point")) return;
      map.setPaintProperty(
        "unclustered-point",
        "circle-color",
        colorMatchExpression(colorBy) as maplibregl.ExpressionSpecification
      );
    }, [colorBy, styleReadyVersion]);

    // Sync selected estate highlight on points and polygons
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !map.getLayer("selected-point-ring")) return;
      const target = selectedPcode ?? "";
      map.setFilter("selected-point-ring", ["==", ["get", "estate_pcode"], target]);
      if (map.getLayer("estates-polygons-selected")) {
        map.setFilter("estates-polygons-selected", ["==", ["get", "estate_pcode"], target]);
      }
      if (map.getLayer("notable-polygons-selected")) {
        map.setFilter("notable-polygons-selected", ["==", ["get", "estate_pcode"], target]);
      }
      if (map.getLayer("village-polygons-selected")) {
        map.setFilter("village-polygons-selected", ["==", ["get", "estate_pcode"], target]);
      }
      if (map.getLayer("estates-polygons-tint")) {
        map.setPaintProperty("estates-polygons-tint", "fill-opacity", [
          "case",
          ["==", ["get", "estate_pcode"], target],
          0.24,
          0.04,
        ]);
      }
      if (map.getLayer("estates-polygons-fill")) {
        map.setPaintProperty("estates-polygons-fill", "fill-opacity", [
          "case",
          ["==", ["get", "estate_pcode"], target],
          1,
          ["==", ["get", "boundary_confidence"], "approximate_buffer"],
          0.65,
          0.88,
        ]);
      }
    }, [selectedPcode, styleReadyVersion]);

    // Independent Layer: Guyana 10 Administrative Regions
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !map.getLayer("territories-outline")) return;

      const cleanup = () => {
        ["ctx-regions-line", "ctx-regions-labels"].forEach((id) => {
          if (map.getLayer(id)) map.removeLayer(id);
        });
        ["ctx-regions", "ctx-regions-centroids"].forEach((id) => {
          if (map.getSource(id)) map.removeSource(id);
        });
      };

      cleanup();
      if (!showRegions || dataset !== "guyana" || !regionsFc) return;

      const isDark = theme === "dark";
      const regCentroids: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: regionsFc.features
          .map((f) => {
            const b = computeGeometryBounds(f.geometry as PolygonGeometry | MultiPolygonGeometry);
            if (!b) return null;
            const props = (f.properties ?? {}) as Record<string, unknown>;
            return {
              type: "Feature" as const,
              geometry: {
                type: "Point" as const,
                coordinates: [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2],
              },
              properties: {
                label: `R${props.regionNumber ?? ""} · ${props.name ?? ""}`,
              },
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null),
      };

      map.addSource("ctx-regions", { type: "geojson", data: regionsFc });
      map.addSource("ctx-regions-centroids", { type: "geojson", data: regCentroids });
      map.addLayer(
        {
          id: "ctx-regions-line",
          type: "line",
          source: "ctx-regions",
          paint: {
            "line-color": isDark ? "#a89f93" : "#5c5349",
            "line-width": 1.35,
            "line-dasharray": [6, 3],
            "line-opacity": 0.72,
          },
        },
        "territories-outline"
      );
      map.addLayer({
        id: "ctx-regions-labels",
        type: "symbol",
        source: "ctx-regions-centroids",
        maxzoom: 9.8,
        layout: {
          "text-field": ["upcase", ["get", "label"]],
          "text-font": ["Noto Sans Bold"],
          "text-size": 9.5,
          "text-letter-spacing": 0.06,
          "text-max-width": 10,
        },
        paint: {
          "text-color": isDark ? "#c8bfb2" : "#4a433b",
          "text-halo-color": isDark ? "#1a1714" : "#f7f3eb",
          "text-halo-width": 1.5,
        },
      });

      return () => {
        if (mapRef.current && mapRef.current.getSource("ctx-regions")) cleanup();
      };
    }, [showRegions, dataset, regionsFc, theme, styleReadyVersion]);

    // Independent Layer: Guyana 10 Official Towns & Cities (bold outer boundaries, no interior fill)
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !map.getLayer("territories-outline")) return;

      const cleanup = () => {
        ["ctx-munis-hit", "ctx-munis-line", "ctx-munis-labels"].forEach((id) => {
          if (map.getLayer(id)) map.removeLayer(id);
        });
        ["ctx-munis", "ctx-munis-centroids"].forEach((id) => {
          if (map.getSource(id)) map.removeSource(id);
        });
      };

      cleanup();
      if (!showTowns || dataset !== "guyana" || municipalities.length === 0) return;

      const isDark = theme === "dark";
      const townStroke = isDark ? "#8ea8f8" : "#2d437a";
      const haloColor = isDark ? "#1a1714" : "#f7f3eb";

      const munisFc: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: municipalities as unknown as GeoJSON.Feature[],
      };
      const muniCentroids: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: municipalities.map((m) => ({
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [m.properties.centroidLng, m.properties.centroidLat],
          },
          properties: {
            id: m.properties.id,
            label: m.properties.name,
          },
        })),
      };

      map.addSource("ctx-munis", { type: "geojson", data: munisFc });
      map.addSource("ctx-munis-centroids", { type: "geojson", data: muniCentroids });

      // Transparent hit target so clicking a town zooms in without tinting the map
      map.addLayer(
        {
          id: "ctx-munis-hit",
          type: "fill",
          source: "ctx-munis",
          paint: { "fill-color": townStroke, "fill-opacity": 0.01 },
        },
        "estates-polygons-tint"
      );
      map.addLayer(
        {
          id: "ctx-munis-line",
          type: "line",
          source: "ctx-munis",
          paint: {
            "line-color": townStroke,
            "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.8, 12, 2.8],
            "line-opacity": 0.92,
          },
        },
        "notable-halo"
      );
      map.addLayer({
        id: "ctx-munis-labels",
        type: "symbol",
        source: "ctx-munis-centroids",
        maxzoom: 12.2,
        layout: {
          "text-field": ["upcase", ["get", "label"]],
          "text-font": ["Noto Sans Bold"],
          "text-size": 10.5,
          "text-letter-spacing": 0.08,
          "text-offset": [0, -1.15],
        },
        paint: {
          "text-color": isDark ? "#c8d7ff" : "#1f3263",
          "text-halo-color": haloColor,
          "text-halo-width": 1.8,
        },
      });

      return () => {
        if (mapRef.current && mapRef.current.getSource("ctx-munis")) cleanup();
      };
    }, [showTowns, dataset, municipalities, theme, styleReadyVersion]);

    // Independent Layer: Guyana 147 Municipal Wards / Neighbourhoods (outline-only + hover/select fill + ALL-CAPS labels)
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !map.getLayer("territories-outline")) return;

      const cleanup = () => {
        [
          "ctx-wards-hit",
          "ctx-wards-hover",
          "ctx-wards-selected-fill",
          "ctx-wards-line",
          "ctx-wards-selected-line",
          "ctx-wards-labels",
        ].forEach((id) => {
          if (map.getLayer(id)) map.removeLayer(id);
        });
        ["ctx-wards", "ctx-wards-centroids"].forEach((id) => {
          if (map.getSource(id)) map.removeSource(id);
        });
      };

      cleanup();
      if (!showWards || dataset !== "guyana" || wards.length === 0) {
        setSelectedWard(null);
        setHoveredWardId("");
        return;
      }

      const isDark = theme === "dark";
      const wardStroke = isDark ? "#6cc1e3" : "#146b87";
      const wardLabelColor = isDark ? "#c4ecfc" : "#0e4d63";
      const haloColor = isDark ? "#1a1714" : "#f7f3eb";

      const wardsFc: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: wards as unknown as GeoJSON.Feature[],
      };
      const wardCentroids: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: wards.map((w) => ({
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [w.properties.centroid_lon, w.properties.centroid_lat],
          },
          properties: {
            ward_id: w.properties.ward_id,
            name: w.properties.name,
          },
        })),
      };

      map.addSource("ctx-wards", { type: "geojson", data: wardsFc });
      map.addSource("ctx-wards-centroids", { type: "geojson", data: wardCentroids });

      // Outline-only by default: zero fill unless hovered or selected!
      map.addLayer(
        {
          id: "ctx-wards-hit",
          type: "fill",
          source: "ctx-wards",
          minzoom: 9.2,
          paint: { "fill-color": wardStroke, "fill-opacity": 0.001 },
        },
        "estates-polygons-tint"
      );

      map.addLayer(
        {
          id: "ctx-wards-hover",
          type: "fill",
          source: "ctx-wards",
          minzoom: 9.2,
          filter: ["==", ["get", "ward_id"], hoveredWardId],
          paint: { "fill-color": wardStroke, "fill-opacity": isDark ? 0.16 : 0.11 },
        },
        "estates-polygons-tint"
      );

      map.addLayer(
        {
          id: "ctx-wards-selected-fill",
          type: "fill",
          source: "ctx-wards",
          minzoom: 9.2,
          filter: ["==", ["get", "ward_id"], selectedWard?.properties.ward_id ?? ""],
          paint: { "fill-color": wardStroke, "fill-opacity": isDark ? 0.22 : 0.14 },
        },
        "estates-polygons-tint"
      );

      map.addLayer(
        {
          id: "ctx-wards-line",
          type: "line",
          source: "ctx-wards",
          minzoom: 9.2,
          paint: {
            "line-color": wardStroke,
            "line-width": ["interpolate", ["linear"], ["zoom"], 9.5, 1.0, 13, 1.8],
            "line-dasharray": [3, 2],
            "line-opacity": 0.92,
          },
        },
        "notable-halo"
      );

      map.addLayer(
        {
          id: "ctx-wards-selected-line",
          type: "line",
          source: "ctx-wards",
          minzoom: 9.2,
          filter: ["==", ["get", "ward_id"], selectedWard?.properties.ward_id ?? ""],
          paint: {
            "line-color": isDark ? "#e6f8ff" : "#0b3647",
            "line-width": 2.8,
          },
        },
        "notable-halo"
      );

      // ALL-CAPS civic typography to stay unmistakable from title-case historical plantations
      map.addLayer({
        id: "ctx-wards-labels",
        type: "symbol",
        source: "ctx-wards-centroids",
        minzoom: 10.8,
        layout: {
          "text-field": ["upcase", ["get", "name"]],
          "text-font": ["Noto Sans Bold"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 11, 9, 14, 11],
          "text-letter-spacing": 0.08,
          "text-max-width": 10,
          "text-allow-overlap": false,
        },
        paint: {
          "text-color": wardLabelColor,
          "text-halo-color": haloColor,
          "text-halo-width": 1.6,
        },
      });

      return () => {
        if (mapRef.current && mapRef.current.getSource("ctx-wards")) cleanup();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showWards, dataset, wards, theme, styleReadyVersion]);

    // Sync hovered & selected municipal ward filters without remounting layers
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;
      if (map.getLayer("ctx-wards-hover")) {
        map.setFilter("ctx-wards-hover", ["==", ["get", "ward_id"], hoveredWardId]);
      }
      const wid = selectedWard?.properties.ward_id ?? "";
      if (map.getLayer("ctx-wards-selected-fill")) {
        map.setFilter("ctx-wards-selected-fill", ["==", ["get", "ward_id"], wid]);
      }
      if (map.getLayer("ctx-wards-selected-line")) {
        map.setFilter("ctx-wards-selected-line", ["==", ["get", "ward_id"], wid]);
      }
    }, [hoveredWardId, selectedWard, styleReadyVersion]);

    const jumpToTown = (muni: MunicipalityFeature) => {
      const map = mapRef.current;
      if (!map) return;
      setActiveTownId(muni.properties.id);
      setSelectedWard(null);
      const b = computeGeometryBounds(muni.geometry);
      if (b) {
        map.fitBounds(b, { padding: 60, maxZoom: 13.2, duration: 750 });
      }
    };

    const zoomToWard = (ward: MunicipalWardFeature) => {
      const map = mapRef.current;
      if (!map) return;
      const b = computeGeometryBounds(ward.geometry);
      if (b) {
        map.fitBounds(b, { padding: 80, maxZoom: 14.5, duration: 650 });
      }
    };

    // Imperative zoom methods exposed to parent App
    useImperativeHandle(ref, () => ({
      flyToEstate(estate, footprint) {
        const map = mapRef.current;
        if (!map) return;
        const p = estate.properties;
        const isNotable = dataset === "guyana" && NOTABLE_ESTATE_MAP.has(p.estate_pcode);
        if (dataset === "guyana" && p.is_village_movement && !isNotable) {
          setShowVillages(true);
        } else if (!isNotable) {
          setShowPlantations(true);
        }
        if (footprint) {
          const b = computeGeometryBounds(footprint.geometry);
          if (b) {
            map.fitBounds(b, { padding: 90, maxZoom: 14, duration: 750 });
            return;
          }
        }
        if (estate.geometry) {
          map.flyTo({
            center: estate.geometry.coordinates,
            zoom: Math.max(map.getZoom(), 12.2),
            duration: 750,
          });
        }
      },
      flyToView(center, zoom) {
        const map = mapRef.current;
        if (!map) return;
        map.flyTo({ center, zoom, duration: 800 });
      },
      fitToFeatures(estates, terrs) {
        const map = mapRef.current;
        if (!map) return;
        const pts = estates.filter((e) => e.geometry !== null);
        if (pts.length > 0) {
          const bounds = new maplibregl.LngLatBounds();
          pts.forEach((e) => bounds.extend(e.geometry!.coordinates));
          map.fitBounds(bounds, { padding: 54, maxZoom: 11, duration: 700 });
          return;
        }
        const bounds = new maplibregl.LngLatBounds();
        let hasAny = false;
        terrs.forEach((t) => {
          const b = computeGeometryBounds(t.geometry);
          if (b) {
            bounds.extend(b[0]);
            bounds.extend(b[1]);
            hasAny = true;
          }
        });
        if (hasAny) map.fitBounds(bounds, { padding: 48, duration: 700 });
      },
      fitToTerritory(territoryPcode, terrs) {
        const map = mapRef.current;
        if (!map) return;
        const match = terrs.find((t) => t.properties.territory_pcode === territoryPcode);
        const b = computeGeometryBounds(match?.geometry ?? null);
        if (b) {
          map.fitBounds(b, { padding: 52, maxZoom: 11, duration: 700 });
        }
      },
      focusWard(ward) {
        setShowWards(true);
        setSelectedWard(ward);
        setActiveTownId(ward.properties.municipality_id);
        zoomToWard(ward);
      },
    }));

    const activeLayerNames: string[] = [];
    if (showPlantations) activeLayerNames.push("Plantations");
    if (showNotable && dataset === "guyana") activeLayerNames.push("Notable");
    if (showVillages && dataset === "guyana") activeLayerNames.push("Villages");
    if (showRegions && dataset === "guyana") activeLayerNames.push("Regions");
    if (showTowns && dataset === "guyana") activeLayerNames.push("Towns");
    if (showWards && dataset === "guyana") activeLayerNames.push("Wards");

    const zoomTierLabel =
      activeLayerNames.length === 0
        ? "Basemap Only"
        : zoomLevel < 8.5
          ? `Overview · ${activeLayerNames.join(" + ")}`
          : `Detail · ${activeLayerNames.join(" + ")}`;

    const showTownJumpStrip =
      dataset === "guyana" && (showTowns || showWards) && municipalities.length > 0;

    const selectedEstateSummary = selectedPcode ? estatesByPcode.get(selectedPcode) ?? null : null;
    const selectedPeekName = selectedEstateSummary
      ? useSnapshotYear
        ? resolveEstateAtYear(selectedEstateSummary, snapshotYear, eventsByPcode).displayName
        : selectedEstateSummary.properties.name
      : null;

    return (
      <main className="map-stage" aria-label="Interactive plantation map">
        <div ref={containerRef} className="map-canvas" />

        <div className="mobile-map-fab-row" role="group" aria-label="Mobile map controls">
          <button
            type="button"
            id="mobile-layers-btn"
            className={`mobile-fab-btn ${mobileControlsOpen ? "active" : ""}`}
            aria-expanded={mobileControlsOpen}
            aria-controls="map-controls-stack"
            onClick={() => setMobileControlsOpen((v) => !v)}
          >
            {mobileControlsOpen ? "Close ✕" : `Layers (${activeLayerNames.length})`}
          </button>
          <button
            type="button"
            id="mobile-browse-btn"
            className="mobile-fab-btn primary"
            onClick={() => {
              setMobileControlsOpen(false);
              onOpenMobileSheet();
            }}
          >
            {selectedEstateSummary
              ? "Details"
              : `Estates (${filteredEstates.length.toLocaleString()})`}
          </button>
        </div>

        <div
          id="map-controls-stack"
          className={`map-controls-stack ${mobileControlsOpen ? "mobile-open" : ""}`}
        >
          <div className="mobile-controls-header">
            <div className="mobile-dataset-row" role="group" aria-label="Dataset switch">
              <span className="bar-label">Dataset:</span>
              <div className="seg-group">
                <button
                  type="button"
                  id="mobile-dataset-guyana"
                  className={`seg-btn ${dataset === "guyana" ? "active" : ""}`}
                  onClick={() => {
                    onDatasetChange("guyana");
                    setMobileControlsOpen(false);
                  }}
                >
                  British Guiana
                </button>
                <button
                  type="button"
                  id="mobile-dataset-sample"
                  className={`seg-btn ${dataset === "sample" ? "active" : ""}`}
                  onClick={() => {
                    onDatasetChange("sample");
                    setMobileControlsOpen(false);
                  }}
                >
                  Spec Seed
                </button>
              </div>
            </div>
            <button
              type="button"
              id="mobile-controls-done"
              className="tool-btn"
              onClick={() => setMobileControlsOpen(false)}
            >
              Done
            </button>
          </div>

          <div className="map-toolbar" role="toolbar" aria-label="Map styling controls">
            <div className="seg-group" role="group" aria-label="Point color encoding">
              <button
                type="button"
                id="color-by-type"
                className={`seg-btn ${colorBy === "estate_type" ? "active" : ""}`}
                onClick={() => onColorByChange("estate_type")}
              >
                By Type
              </button>
              <button
                type="button"
                id="color-by-confidence"
                className={`seg-btn ${colorBy === "geocode_confidence" ? "active" : ""}`}
                onClick={() => onColorByChange("geocode_confidence")}
              >
                By Confidence
              </button>
            </div>

            <div className="seg-group" role="group" aria-label="Basemap">
              <button
                type="button"
                id="basemap-atlas"
                className={`seg-btn ${basemap === "atlas" ? "active" : ""}`}
                onClick={() => onBasemapChange("atlas")}
              >
                Atlas
              </button>
              <button
                type="button"
                id="basemap-satellite"
                className={`seg-btn ${basemap === "satellite" ? "active" : ""}`}
                onClick={() => onBasemapChange("satellite")}
              >
                Satellite
              </button>
            </div>

            <button
              type="button"
              id="reset-view"
              className="tool-btn"
              onClick={() => {
                setMobileControlsOpen(false);
                onResetView();
              }}
            >
              Reset View
            </button>
          </div>

          <div className="layer-toggle-bar" role="group" aria-label="Independent map layers">
            <span className="bar-label">Layers:</span>
            <button
              type="button"
              id="layer-plantations"
              className={`layer-pill ${showPlantations ? "active plantation" : ""}`}
              aria-pressed={showPlantations}
              onClick={() => setShowPlantations((v) => !v)}
              title="Toggle all Historical Plantations (points + hatched Layer C footprints)"
            >
              <span className="layer-dot plantation" aria-hidden="true" />
              Plantations
            </button>

            {dataset === "guyana" && (
              <>
                <button
                  type="button"
                  id="layer-notable"
                  className={`layer-pill ${showNotable ? "active notable" : ""}`}
                  aria-pressed={showNotable}
                  onClick={() => setShowNotable((v) => !v)}
                  title="Toggle Notable Historic Plantations landmark pins"
                >
                  <span className="layer-dot notable" aria-hidden="true" />
                  Notable ({notableGeoJson.features.length})
                </button>
                <button
                  type="button"
                  id="layer-villages"
                  className={`layer-pill ${showVillages ? "active village" : ""}`}
                  aria-pressed={showVillages}
                  onClick={() => setShowVillages((v) => !v)}
                  title="Toggle Post-Emancipation Village Movement Free Villages (1839–1860)"
                >
                  <span className="layer-dot village" aria-hidden="true" />
                  Villages ({villageGeoJson.features.length})
                </button>
                <button
                  type="button"
                  id="layer-regions"
                  className={`layer-pill ${showRegions ? "active region" : ""}`}
                  aria-pressed={showRegions}
                  onClick={() => setShowRegions((v) => !v)}
                  title="Toggle Guyana's 10 Administrative Regions"
                >
                  <span className="layer-dot region" aria-hidden="true" />
                  Regions
                </button>
                <button
                  type="button"
                  id="layer-towns"
                  className={`layer-pill ${showTowns ? "active town" : ""}`}
                  aria-pressed={showTowns}
                  onClick={() => setShowTowns((v) => !v)}
                  title="Toggle Guyana's 10 Official Towns & Cities outer borders"
                >
                  <span className="layer-dot town" aria-hidden="true" />
                  Towns
                </button>
                <button
                  type="button"
                  id="layer-wards"
                  className={`layer-pill ${showWards ? "active ward" : ""}`}
                  aria-pressed={showWards}
                  onClick={() => setShowWards((v) => !v)}
                  title="Toggle 147 Municipal Wards, Neighbourhoods & Constituencies (outline-only)"
                >
                  <span className="layer-dot ward" aria-hidden="true" />
                  Wards
                </button>
              </>
            )}
          </div>

          {showTownJumpStrip && (
            <div className="town-jump-bar" role="region" aria-label="Jump to town or city">
              <span className="bar-label">Jump to Town:</span>
              {municipalities.map((m) => {
                const cnt = wardCountsByTown.get(m.properties.id) ?? m.properties.subdivisions;
                return (
                  <button
                    key={m.properties.id}
                    type="button"
                    id={`town-jump-${m.properties.id}`}
                    className={`town-chip ${activeTownId === m.properties.id ? "active" : ""}`}
                    onClick={() => {
                      setMobileControlsOpen(false);
                      jumpToTown(m);
                    }}
                    title={`Zoom to ${m.properties.name} (${cnt} ${cnt === 1 ? "township boundary" : "wards / districts"})`}
                  >
                    {m.properties.name} ({cnt})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {selectedWard && showWards && dataset === "guyana" && (
          <aside className="ward-inspector-card" aria-label="Selected ward details">
            <div className="ward-card-head">
              <div>
                <p className="ward-kicker">
                  MODERN WARD · {selectedWard.properties.municipality_name} · Region{" "}
                  {selectedWard.properties.region_number}
                </p>
                <h3 className="ward-title">{selectedWard.properties.name}</h3>
              </div>
              <button
                type="button"
                className="ward-close-btn"
                aria-label="Close ward details"
                onClick={() => setSelectedWard(null)}
              >
                ×
              </button>
            </div>

            <dl className="ward-meta-grid">
              <div>
                <dt>Subdivision</dt>
                <dd>{selectedWard.properties.subdivision_type}</dd>
              </div>
              <div>
                <dt>Area</dt>
                <dd>{selectedWard.properties.area_hectares.toLocaleString()} ha</dd>
              </div>
              {selectedWard.properties.constituency && (
                <div>
                  <dt>Constituency</dt>
                  <dd>{selectedWard.properties.constituency}</dd>
                </div>
              )}
              <div>
                <dt>2012 Census Pop.</dt>
                <dd>
                  {selectedWard.properties.population_2012 !== null
                    ? selectedWard.properties.population_2012.toLocaleString()
                    : "Not published"}
                </dd>
              </div>
            </dl>

            {overlappingEstatesForWard.length > 0 && (
              <div className="ward-overlap-block">
                <span className="ward-overlap-label">
                  Overlapping Historical Plantations ({overlappingEstatesForWard.length})
                </span>
                <div className="ward-overlap-list">
                  {overlappingEstatesForWard.slice(0, 5).map((est) => (
                    <button
                      key={est.properties.estate_pcode}
                      type="button"
                      className="ward-overlap-chip"
                      onClick={() => {
                        setShowPlantations(true);
                        onSelectEstateByPcode(est.properties.estate_pcode);
                      }}
                    >
                      <span className="era-tag plantation">PLN</span>
                      <span>{est.properties.name}</span>
                      <span className="mono">{est.properties.estate_pcode}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <p className="ward-source-note">
              {selectedWard.properties.ward_id} · {selectedWard.properties.source}
            </p>

            <button
              type="button"
              className="secondary-btn"
              onClick={() => zoomToWard(selectedWard)}
            >
              Zoom to Ward
            </button>
          </aside>
        )}

        <div className="map-bottom-bar">
          {selectedEstateSummary && selectedPeekName && !mobileSheetOpen && (
            <div className="mobile-selected-pill" id="mobile-selected-pill">
              <button
                type="button"
                id="mobile-selected-open"
                className="mobile-selected-open"
                onClick={onOpenMobileSheet}
              >
                <span className="mobile-selected-name">
                  {selectedPeekName}
                  {useSnapshotYear ? ` (${snapshotYear})` : ""}
                </span>
                <span className="mobile-selected-cta">Details ▲</span>
              </button>
              <button
                type="button"
                id="mobile-selected-clear"
                className="mobile-selected-clear"
                aria-label="Clear selected estate"
                onClick={onClearSelection}
              >
                ×
              </button>
            </div>
          )}

          {dataset === "guyana" && (
            <TimelineDock
              useTimeline={useSnapshotYear}
              activeYear={snapshotYear}
              activeCorridor={activeCorridor}
              lineageEvents={lineageEvents}
              onSetTimeline={onSetTimeline}
              onSelectCorridor={onSelectCorridor}
              onSelectEstateByPcode={onSelectEstateByPcode}
            />
          )}

          <div className="map-legend" aria-label="Map legend">
            {showPlantations &&
              (colorBy === "estate_type"
                ? (
                    ["sugar", "coffee", "cotton", "provision", "mixed", "pen", "unknown"] as const
                  ).map((k) => (
                    <span key={k} className="legend-entry">
                      <span
                        className="dot-swatch"
                        style={{ backgroundColor: ESTATE_TYPE_META[k].color }}
                      />
                      {ESTATE_TYPE_META[k].label}
                    </span>
                  ))
                : (
                    [
                      "verified_survey",
                      "historical_map_georef",
                      "parish_centroid",
                      "estimated_linear_order",
                    ] as const
                  ).map((k) => (
                    <span key={k} className="legend-entry">
                      <span
                        className="dot-swatch"
                        style={{ backgroundColor: GEOCODE_CONFIDENCE_META[k].color }}
                      />
                      {GEOCODE_CONFIDENCE_META[k].shortLabel}
                    </span>
                  )))}

            {showPlantations && zoomLevel >= 9.2 && (
              <>
                <span className="legend-entry">
                  <span className="hatch-swatch" /> Plantation Lot (Hatched)
                </span>
                <span className="legend-entry">
                  <span className="stroke-swatch dashed" /> Inferred
                </span>
                <span className="legend-entry">
                  <span className="stroke-swatch dotted" /> Buffer
                </span>
              </>
            )}

            {showNotable && dataset === "guyana" && (
              <span className="legend-entry">
                <span className="layer-dot notable" /> Notable Plantations
              </span>
            )}
            {useSnapshotYear && dataset === "guyana" && (
              <span className="legend-entry">
                <span className="stroke-swatch amalg" /> Reconstructed Amalgamation
              </span>
            )}
            {showVillages && dataset === "guyana" && (
              <span className="legend-entry">
                <span className="hatch-swatch village" /> Village Movement (1839–1860)
              </span>
            )}
            {showRegions && dataset === "guyana" && (
              <span className="legend-entry">
                <span className="stroke-swatch region" /> Regions (10)
              </span>
            )}
            {showTowns && dataset === "guyana" && (
              <span className="legend-entry">
                <span className="stroke-swatch town" /> Towns (10)
              </span>
            )}
            {showWards && dataset === "guyana" && (
              <span className="legend-entry">
                <span className="stroke-swatch ward" /> Wards (Outline · ALL-CAPS)
              </span>
            )}
          </div>

          <div className="status-strip">
            <span className="status-pill" id="zoom-tier-status">
              z{zoomLevel.toFixed(1)} · {zoomTierLabel}
            </span>
            <span className="status-pill">{cursorCoords}</span>
          </div>
        </div>
      </main>
    );
  }
);

PlantationMap.displayName = "PlantationMap";
