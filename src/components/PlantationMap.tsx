import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import maplibregl, { type GeoJSONSource, type StyleSpecification } from "maplibre-gl";
import {
  ESTATE_TYPE_META,
  GEOCODE_CONFIDENCE_META,
  TERRITORY_COLORS,
} from "../constants/styles";
import type {
  BasemapMode,
  ColorByMode,
  DatasetKey,
  EstatePointFeature,
  EstatePolygonFeature,
  FeatureCollection,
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
  fitToFeatures: (estates: EstatePointFeature[], territories: TerritoryFeature[]) => void;
  fitToTerritory: (territoryPcode: string, territories: TerritoryFeature[]) => void;
}

interface PlantationMapProps {
  dataset: DatasetKey;
  theme: ThemeMode;
  basemap: BasemapMode;
  onBasemapChange: (mode: BasemapMode) => void;
  colorBy: ColorByMode;
  onColorByChange: (mode: ColorByMode) => void;
  territories: FeatureCollection<TerritoryFeature> | null;
  filteredEstates: EstatePointFeature[];
  polygons: FeatureCollection<EstatePolygonFeature> | null;
  manifest: RegistryManifest | null;
  selectedPcode: string | null;
  onSelectEstateByPcode: (pcode: string) => void;
  onResetView: () => void;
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
      theme,
      basemap,
      onBasemapChange,
      colorBy,
      onColorByChange,
      territories,
      filteredEstates,
      polygons,
      manifest,
      selectedPcode,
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
    const [showContext, setShowContext] = useState(false);
    const [municipalities, setMunicipalities] = useState<MunicipalityFeature[]>([]);
    const [wards, setWards] = useState<MunicipalWardFeature[]>([]);
    const [activeTownId, setActiveTownId] = useState<string | null>(null);
    const [selectedWard, setSelectedWard] = useState<MunicipalWardFeature | null>(null);

    const contextCacheRef = useRef<{
      regions: GeoJSON.FeatureCollection;
      munis: FeatureCollection<MunicipalityFeature>;
      wards: FeatureCollection<MunicipalWardFeature>;
    } | null>(null);

    const munisRef = useRef<MunicipalityFeature[]>(municipalities);
    munisRef.current = municipalities;
    const wardsRef = useRef<MunicipalWardFeature[]>(wards);
    wardsRef.current = wards;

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
        features: filteredEstates.filter((f) => f.geometry !== null),
      }),
      [filteredEstates]
    );

    const visiblePolygonsGeoJson = useMemo(() => {
      const visibleIds = new Set(filteredEstates.map((f) => f.properties.estate_pcode));
      return {
        type: "FeatureCollection" as const,
        features: (polygons?.features ?? []).filter((pf) =>
          visibleIds.has(pf.properties.estate_pcode)
        ),
      };
    }, [polygons, filteredEstates]);

    const territoryLabelsGeoJson = useMemo(
      () => computeTerritoryLabelPoints(territories, manifest),
      [territories, manifest]
    );

    const selectCallbackRef = useRef(onSelectEstateByPcode);
    selectCallbackRef.current = onSelectEstateByPcode;

    const latestRef = useRef({
      territories,
      territoryLabelsGeoJson,
      locatedGeoJson,
      visiblePolygonsGeoJson,
      colorBy,
      selectedPcode,
      theme,
    });
    latestRef.current = {
      territories,
      territoryLabelsGeoJson,
      locatedGeoJson,
      visiblePolygonsGeoJson,
      colorBy,
      selectedPcode,
      theme,
    };

    // Initialize MapLibre instance
    useEffect(() => {
      if (!containerRef.current || mapRef.current) return;
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: buildBasemapStyle(basemap, theme),
        center: [-58.45, 6.25],
        zoom: 6.6,
        minZoom: 4,
        maxZoom: 16,
      });

      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
      map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: "metric" }), "bottom-right");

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

      // Register layer interaction handlers once (MapLibre preserves them across setStyle)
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

      map.on("click", "unclustered-point", (e) => {
        const pcode = e.features?.[0]?.properties?.estate_pcode;
        if (pcode) selectCallbackRef.current(String(pcode));
      });

      map.on("click", "estates-polygons-fill", (e) => {
        const pcode = e.features?.[0]?.properties?.estate_pcode;
        if (pcode) selectCallbackRef.current(String(pcode));
      });

      // Click a municipality at low/mid zoom to zoom into its wards & neighbourhoods
      map.on("click", "ctx-munis-fill", (e) => {
        const priorityLayers = ["clusters", "unclustered-point", "estates-polygons-fill"].filter(
          (id) => Boolean(map.getLayer(id))
        );
        if (
          priorityLayers.length > 0 &&
          map.queryRenderedFeatures(e.point, { layers: priorityLayers }).length > 0
        ) {
          return;
        }
        if (map.getZoom() >= 10.2) return;
        const mid = e.features?.[0]?.properties?.id;
        const match = munisRef.current.find((m) => m.properties.id === mid);
        if (!match) return;
        const b = computeGeometryBounds(match.geometry);
        if (b) {
          setActiveTownId(match.properties.id);
          map.fitBounds(b, { padding: 64, maxZoom: 13.2, duration: 750 });
        }
      });

      // Click a municipal ward / neighbourhood / constituency at high zoom to inspect it
      map.on("click", "ctx-wards-fill", (e) => {
        const priorityLayers = ["clusters", "unclustered-point"].filter((id) =>
          Boolean(map.getLayer(id))
        );
        if (
          priorityLayers.length > 0 &&
          map.queryRenderedFeatures(e.point, { layers: priorityLayers }).length > 0
        ) {
          return;
        }
        const wid = e.features?.[0]?.properties?.ward_id;
        const match = wardsRef.current.find((w) => w.properties.ward_id === wid);
        if (match) {
          setSelectedWard(match);
          setActiveTownId(match.properties.municipality_id);
        }
      });

      map.on("mouseenter", "unclustered-point", (e) => {
        map.getCanvas().style.cursor = "pointer";
        const f = e.features?.[0];
        if (!f || f.geometry.type !== "Point") return;
        const p = f.properties;
        const ens = p.enslaved_count ? ` · ${p.enslaved_count} enslaved` : "";
        popup
          .setLngLat(f.geometry.coordinates as [number, number])
          .setHTML(
            `<div class="maplibre-popup-card"><strong>${p.name}</strong><br/>` +
              `<span>${p.estate_pcode} · ${p.estate_type}${ens}</span></div>`
          )
          .addTo(map);
      });
      map.on("mouseleave", "unclustered-point", () => {
        map.getCanvas().style.cursor = "";
        popup.remove();
      });

      map.on("mousemove", "ctx-wards-fill", (e) => {
        const overPoint =
          map.getLayer("unclustered-point") &&
          map.queryRenderedFeatures(e.point, { layers: ["unclustered-point"] }).length > 0;
        if (overPoint) return;
        map.getCanvas().style.cursor = "pointer";
        const p = e.features?.[0]?.properties;
        if (!p) return;
        const popNote = p.population_2012
          ? ` · Pop. ${Number(p.population_2012).toLocaleString()}`
          : "";
        const areaNote = p.area_hectares ? ` · ${Number(p.area_hectares).toLocaleString()} ha` : "";
        popup
          .setLngLat(e.lngLat)
          .setHTML(
            `<div class="maplibre-popup-card"><strong>${p.name}</strong><br/>` +
              `<span>${p.municipality_name} · ${p.subdivision_type}${areaNote}${popNote}</span></div>`
          )
          .addTo(map);
      });
      map.on("mouseleave", "ctx-wards-fill", () => {
        map.getCanvas().style.cursor = "";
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
      map.on("mouseenter", "ctx-munis-fill", () => {
        if (map.getZoom() < 10.2) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "ctx-munis-fill", () => {
        map.getCanvas().style.cursor = "";
      });

      map.on("style.load", () => {
        const cur = latestRef.current;
        const isDark = cur.theme === "dark";
        const selectedStroke = isDark ? "#f5efe4" : "#191714";
        const selectedTarget = cur.selectedPcode ?? "";

        // Add data sources immediately populated with latest state (no wait on raster tiles)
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

        // Layer A: Territories fill & outline
        map.addLayer({
          id: "territories-fill",
          type: "fill",
          source: "territories",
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
            "fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.14, 9, 0.04],
          },
        });

        map.addLayer({
          id: "territories-outline",
          type: "line",
          source: "territories",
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
            "line-opacity": 0.85,
          },
        });

        // Layer C: Estates Boundary Footprints (visible progressively at mid-high zoom >= 9.2)
        map.addLayer({
          id: "estates-polygons-fill",
          type: "fill",
          source: "estates-polygons",
          minzoom: 9.2,
          paint: {
            "fill-color": "#a33d20",
            "fill-opacity": [
              "case",
              ["==", ["get", "estate_pcode"], selectedTarget],
              0.38,
              ["==", ["get", "boundary_confidence"], "approximate_buffer"],
              0.12,
              0.2,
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
          paint: {
            "line-color": isDark ? "#e07a5f" : "#a33d20",
            "line-width": 1.7,
            "line-opacity": 0.88,
          },
        });

        map.addLayer({
          id: "estates-polygons-inferred",
          type: "line",
          source: "estates-polygons",
          minzoom: 9.2,
          filter: ["==", ["get", "boundary_confidence"], "inferred_adjacent_strips"],
          paint: {
            "line-color": isDark ? "#67b2d6" : "#2b6c8f",
            "line-width": 1.8,
            "line-dasharray": [5, 3],
            "line-opacity": 0.9,
          },
        });

        map.addLayer({
          id: "estates-polygons-buffer",
          type: "line",
          source: "estates-polygons",
          minzoom: 9.2,
          filter: ["==", ["get", "boundary_confidence"], "approximate_buffer"],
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
          paint: {
            "circle-radius": 11,
            "circle-color": "transparent",
            "circle-stroke-width": 2.6,
            "circle-stroke-color": selectedStroke,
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

    // Sync GeoJSON sources whenever data or style updates (check source existence rather than isStyleLoaded,
    // which returns false while raster basemap tiles are still in-flight)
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
    }, [
      styleReadyVersion,
      territories,
      territoryLabelsGeoJson,
      locatedGeoJson,
      visiblePolygonsGeoJson,
    ]);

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
      if (map.getLayer("estates-polygons-fill")) {
        map.setPaintProperty("estates-polygons-fill", "fill-opacity", [
          "case",
          ["==", ["get", "estate_pcode"], target],
          0.38,
          ["==", ["get", "boundary_confidence"], "approximate_buffer"],
          0.12,
          0.2,
        ]);
      }
    }, [selectedPcode, styleReadyVersion]);

    // Optional Guyana Regions, 10 Municipalities & 147 Neighbourhoods/Wards overlays
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !map.getLayer("territories-outline")) return;

      const ctxLayers = [
        "ctx-regions-line",
        "ctx-munis-fill",
        "ctx-munis-line",
        "ctx-munis-labels",
        "ctx-wards-fill",
        "ctx-wards-line",
        "ctx-wards-selected",
        "ctx-wards-labels",
      ];
      const ctxSources = [
        "ctx-regions",
        "ctx-munis",
        "ctx-munis-centroids",
        "ctx-wards",
        "ctx-wards-centroids",
      ];

      const cleanup = () => {
        ctxLayers.forEach((id) => {
          if (map.getLayer(id)) map.removeLayer(id);
        });
        ctxSources.forEach((id) => {
          if (map.getSource(id)) map.removeSource(id);
        });
      };

      cleanup();
      if (!showContext || dataset !== "guyana") {
        setSelectedWard(null);
        setActiveTownId(null);
        return;
      }

      let cancelled = false;
      const isDark = theme === "dark";
      const wardStroke = isDark ? "#6cc1e3" : "#1f5f7a";
      const labelColor = isDark ? "#d9f0fa" : "#153f52";
      const haloColor = isDark ? "#1a1714" : "#f7f3eb";

      const mountContext = (
        regions: GeoJSON.FeatureCollection,
        munis: FeatureCollection<MunicipalityFeature>,
        wardsFc: FeatureCollection<MunicipalWardFeature>
      ) => {
        if (cancelled || !map.getLayer("territories-outline")) return;
        if (map.getSource("ctx-regions")) cleanup();

        setMunicipalities(munis.features);
        setWards(wardsFc.features);

        const wardCounts = new Map<string, number>();
        wardsFc.features.forEach((w) => {
          const mid = w.properties.municipality_id;
          wardCounts.set(mid, (wardCounts.get(mid) ?? 0) + 1);
        });

        const muniCentroids: GeoJSON.FeatureCollection = {
          type: "FeatureCollection",
          features: munis.features.map((m) => {
            const cnt = wardCounts.get(m.properties.id) ?? m.properties.subdivisions;
            return {
              type: "Feature",
              geometry: {
                type: "Point",
                coordinates: [m.properties.centroidLng, m.properties.centroidLat],
              },
              properties: {
                id: m.properties.id,
                label: cnt > 1 ? `${m.properties.name} (${cnt})` : m.properties.name,
              },
            };
          }),
        };

        const wardCentroids: GeoJSON.FeatureCollection = {
          type: "FeatureCollection",
          features: wardsFc.features.map((w) => ({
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

        map.addSource("ctx-regions", { type: "geojson", data: regions });
        map.addSource("ctx-munis", {
          type: "geojson",
          data: munis as unknown as GeoJSON.FeatureCollection,
        });
        map.addSource("ctx-munis-centroids", { type: "geojson", data: muniCentroids });
        map.addSource("ctx-wards", {
          type: "geojson",
          data: wardsFc as unknown as GeoJSON.FeatureCollection,
        });
        map.addSource("ctx-wards-centroids", { type: "geojson", data: wardCentroids });

        map.addLayer(
          {
            id: "ctx-regions-line",
            type: "line",
            source: "ctx-regions",
            paint: {
              "line-color": isDark ? "#9e9487" : "#4f463d",
              "line-width": 1.1,
              "line-opacity": 0.45,
            },
          },
          "territories-outline"
        );

        map.addLayer(
          {
            id: "ctx-munis-fill",
            type: "fill",
            source: "ctx-munis",
            paint: {
              "fill-color": wardStroke,
              "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.18, 10.5, 0.04],
            },
          },
          "estates-polygons-fill"
        );

        map.addLayer(
          {
            id: "ctx-munis-line",
            type: "line",
            source: "ctx-munis",
            paint: {
              "line-color": wardStroke,
              "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.5, 11, 2.2],
              "line-opacity": 0.85,
            },
          },
          "estates-polygons-fill"
        );

        // Zoom-responsive neighbourhoods, wards & constituencies (appear at z >= 9.8)
        map.addLayer(
          {
            id: "ctx-wards-fill",
            type: "fill",
            source: "ctx-wards",
            minzoom: 9.8,
            paint: {
              "fill-color": wardStroke,
              "fill-opacity": 0.1,
            },
          },
          "estates-polygons-fill"
        );

        map.addLayer(
          {
            id: "ctx-wards-line",
            type: "line",
            source: "ctx-wards",
            minzoom: 9.8,
            paint: {
              "line-color": wardStroke,
              "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.9, 13, 1.6],
              "line-opacity": 0.82,
            },
          },
          "estates-polygons-fill"
        );

        map.addLayer(
          {
            id: "ctx-wards-selected",
            type: "line",
            source: "ctx-wards",
            minzoom: 9.8,
            filter: ["==", ["get", "ward_id"], selectedWard?.properties.ward_id ?? ""],
            paint: {
              "line-color": isDark ? "#f5efe4" : "#0e2f3d",
              "line-width": 2.8,
            },
          },
          "estates-polygons-fill"
        );

        map.addLayer({
          id: "ctx-munis-labels",
          type: "symbol",
          source: "ctx-munis-centroids",
          maxzoom: 11.2,
          layout: {
            "text-field": ["get", "label"],
            "text-font": ["Noto Sans Bold"],
            "text-size": 11,
            "text-offset": [0, -1.1],
            "text-allow-overlap": false,
          },
          paint: {
            "text-color": labelColor,
            "text-halo-color": haloColor,
            "text-halo-width": 1.8,
          },
        });

        map.addLayer({
          id: "ctx-wards-labels",
          type: "symbol",
          source: "ctx-wards-centroids",
          minzoom: 11.0,
          layout: {
            "text-field": ["get", "name"],
            "text-font": ["Noto Sans Bold"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 11, 9.5, 14, 11.5],
            "text-max-width": 10,
            "text-allow-overlap": false,
          },
          paint: {
            "text-color": labelColor,
            "text-halo-color": haloColor,
            "text-halo-width": 1.6,
          },
        });
      };

      if (contextCacheRef.current) {
        mountContext(
          contextCacheRef.current.regions,
          contextCacheRef.current.munis,
          contextCacheRef.current.wards
        );
      } else {
        Promise.all([
          fetch("./data/context/guyana-regions.geojson").then((r) => r.json()),
          fetch("./data/context/guyana-municipalities.geojson").then((r) => r.json()),
          fetch("./data/context/guyana-municipal-wards.geojson").then((r) => r.json()),
        ])
          .then(([regions, munis, wardsFc]) => {
            contextCacheRef.current = { regions, munis, wards: wardsFc };
            mountContext(regions, munis, wardsFc);
          })
          .catch(() => {
            // Context layers are optional
          });
      }

      return () => {
        cancelled = true;
        if (mapRef.current && mapRef.current.getSource("ctx-regions")) cleanup();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showContext, dataset, theme, styleReadyVersion]);

    // Sync selected municipal ward highlight
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !map.getLayer("ctx-wards-selected")) return;
      const wid = selectedWard?.properties.ward_id ?? "";
      map.setFilter("ctx-wards-selected", ["==", ["get", "ward_id"], wid]);
    }, [selectedWard, styleReadyVersion]);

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
    }));

    const zoomTierLabel =
      zoomLevel < 8.5
        ? "Low Zoom · Clusters & Territory Badges"
        : zoomLevel < 9.5
          ? "Mid Zoom · Individual Estate Points"
          : showContext && dataset === "guyana" && zoomLevel >= 9.8
            ? "High Zoom · Footprints + Municipal Wards"
            : "High Zoom · Points + Layer C Footprints";

    return (
      <main className="map-stage" aria-label="Interactive plantation map">
        <div ref={containerRef} className="map-canvas" />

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

          {dataset === "guyana" && (
            <button
              type="button"
              id="toggle-context"
              className={`tool-btn ${showContext ? "active" : ""}`}
              aria-pressed={showContext}
              onClick={() => setShowContext((v) => !v)}
              title="Toggle Guyana 10 Regions, 10 Municipalities & 147 Neighbourhoods/Wards"
            >
              Towns &amp; Wards
            </button>
          )}

          <button type="button" id="reset-view" className="tool-btn" onClick={onResetView}>
            Reset View
          </button>
        </div>

        {showContext && dataset === "guyana" && municipalities.length > 0 && (
          <div className="town-jump-bar" role="region" aria-label="Jump to town or city wards">
            <span className="town-jump-label">Jump to Town:</span>
            {municipalities.map((m) => {
              const cnt = wardCountsByTown.get(m.properties.id) ?? m.properties.subdivisions;
              return (
                <button
                  key={m.properties.id}
                  type="button"
                  id={`town-jump-${m.properties.id}`}
                  className={`town-chip ${activeTownId === m.properties.id ? "active" : ""}`}
                  onClick={() => jumpToTown(m)}
                  title={`Zoom to ${m.properties.name} (${cnt} ${cnt === 1 ? "township boundary" : "wards / districts"})`}
                >
                  {m.properties.name} ({cnt})
                </button>
              );
            })}
          </div>
        )}

        {selectedWard && showContext && dataset === "guyana" && (
          <aside className="ward-inspector-card" aria-label="Selected ward details">
            <div className="ward-card-head">
              <div>
                <p className="ward-kicker">
                  {selectedWard.properties.municipality_name} · Region{" "}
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
          <div className="map-legend" aria-label="Map legend">
            {colorBy === "estate_type"
              ? (["sugar", "coffee", "cotton", "provision", "mixed", "pen", "unknown"] as const).map(
                  (k) => (
                    <span key={k} className="legend-entry">
                      <span
                        className="dot-swatch"
                        style={{ backgroundColor: ESTATE_TYPE_META[k].color }}
                      />
                      {ESTATE_TYPE_META[k].label}
                    </span>
                  )
                )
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
                ))}
            {zoomLevel >= 9.2 && (
              <>
                <span className="legend-entry">
                  <span className="stroke-swatch" /> Surveyed / Georef
                </span>
                <span className="legend-entry">
                  <span className="stroke-swatch dashed" /> Inferred Strips
                </span>
                <span className="legend-entry">
                  <span className="stroke-swatch dotted" /> Approx. Buffer
                </span>
              </>
            )}
            {showContext && dataset === "guyana" && zoomLevel >= 9.8 && (
              <span className="legend-entry">
                <span className="stroke-swatch ward" /> Municipal Wards (147)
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
