import type {
  CorridorKey,
  EstatePointFeature,
  EstatePolygonFeature,
  LineageEvent,
  MunicipalWardFeature,
  TemporalState,
} from "../types/registry";

/**
 * Canonical 10-year timeline ticks starting from Guyana's earliest known slave
 * settlement (1627, Fort Nassau / Van Pere) through present day (2026).
 */
export const TIMELINE_TICKS: number[] = [
  1627, 1630, 1640, 1650, 1660, 1670, 1680, 1690, 1700, 1710, 1720, 1730, 1740,
  1750, 1760, 1770, 1780, 1790, 1800, 1810, 1820, 1830, 1840, 1850, 1860, 1870,
  1880, 1890, 1900, 1910, 1920, 1930, 1940, 1950, 1960, 1970, 1980, 1990, 2000,
  2010, 2020, 2026,
];

export interface CorridorPreset {
  key: CorridorKey;
  label: string;
  shortLabel: string;
  center: [number, number];
  zoom: number;
  startYear: number;
  spotlightPcode: string | null;
}

export const PILOT_CORRIDORS: CorridorPreset[] = [
  {
    key: "all",
    label: "All Guyana",
    shortLabel: "All Guyana",
    center: [-58.15, 6.45],
    zoom: 7.2,
    startYear: 1627,
    spotlightPcode: null,
  },
  {
    key: "berbice_canje",
    label: "Berbice & Fort Nassau (1627)",
    shortLabel: "Fort Nassau / Berbice",
    center: [-57.62, 5.95],
    zoom: 9.0,
    startYear: 1627,
    spotlightPcode: "GY-BER-E0433",
  },
  {
    key: "west_coast_demerara",
    label: "Uitvlugt / West Coast Demerara",
    shortLabel: "Uitvlugt / W.C.D.",
    center: [-58.29, 6.83],
    zoom: 11.4,
    startYear: 1780,
    spotlightPcode: "GY-DEM-E0463",
  },
  {
    key: "georgetown",
    label: "Georgetown Wards",
    shortLabel: "Georgetown",
    center: [-58.15, 6.79],
    zoom: 12.1,
    startYear: 1830,
    spotlightPcode: "GY-DEM-E0401",
  },
  {
    key: "east_coast_demerara",
    label: "East Coast Demerara",
    shortLabel: "East Coast Dem.",
    center: [-58.03, 6.74],
    zoom: 11.2,
    startYear: 1810,
    spotlightPcode: "GY-DEM-E0338",
  },
];

export function nearestTickIndex(year: number): number {
  let bestIdx = 0;
  let bestDiff = Infinity;
  TIMELINE_TICKS.forEach((t, i) => {
    const d = Math.abs(t - year);
    if (d < bestDiff) {
      bestDiff = d;
      bestIdx = i;
    }
  });
  return bestIdx;
}

export interface ResolvedTemporalEstate {
  displayName: string;
  temporalState: TemporalState;
  latestEvent: LineageEvent | null;
  absorbedIntoPcode: string | null;
  absorbedWardIds: string[];
  isActiveAtYear: boolean;
}

/**
 * Resolve an estate's active name, state, and absorption status at a given timeline year.
 */
export function resolveEstateAtYear(
  estate: EstatePointFeature,
  year: number,
  eventsByPcode: Map<string, LineageEvent[]>
): ResolvedTemporalEstate {
  const p = estate.properties;
  const pcode = p.estate_pcode;
  const related = (eventsByPcode.get(pcode) ?? []).filter((ev) => ev.event_year <= year);
  related.sort((a, b) => a.event_year - b.event_year);

  const earliestEventYear = (eventsByPcode.get(pcode) ?? []).reduce<number | null>(
    (minY, ev) => (minY === null || ev.event_year < minY ? ev.event_year : minY),
    null
  );
  const effectiveFrom =
    p.valid_from !== null && earliestEventYear !== null
      ? Math.min(p.valid_from, earliestEventYear)
      : p.valid_from ?? earliestEventYear;

  let displayName = p.name;
  let temporalState: TemporalState =
    p.is_village_movement && (p.village_purchase_year ?? 1860) <= year
      ? "free_village"
      : p.status === "abandoned"
        ? "abandoned"
        : "plantation";
  let latestEvent: LineageEvent | null = null;
  let absorbedIntoPcode: string | null = null;
  const absorbedWardIds: string[] = [];

  for (const ev of related) {
    const isTarget = ev.target_pcodes.includes(pcode);
    const isSource = ev.source_pcodes.includes(pcode);

    if (isTarget) {
      latestEvent = ev;
      if (ev.target_pcodes.length === 1) {
        displayName = ev.label_after;
      }
      temporalState = ev.state_after;
    } else if (isSource) {
      latestEvent = ev;
      if (ev.event_type === "merged" && ev.target_pcodes.length > 0) {
        absorbedIntoPcode = ev.target_pcodes[0];
        temporalState = "amalgamated_estate";
      } else if (ev.event_type === "municipal_absorption") {
        ev.target_pcodes.forEach((tid) => {
          if (tid.startsWith("GY-WARD-") && !absorbedWardIds.includes(tid)) {
            absorbedWardIds.push(tid);
          }
        });
        temporalState = "municipal_ward";
      } else if (ev.event_type === "abandoned") {
        temporalState = "abandoned";
      }
    }
  }

  // Free village naming override once purchased
  if (
    p.is_village_movement &&
    p.village_name &&
    (p.village_purchase_year ?? 1860) <= year &&
    displayName === p.name &&
    p.village_name !== p.name
  ) {
    displayName = `${p.village_name} (fmr. ${p.name})`;
  }

  const isActiveAtYear =
    (effectiveFrom === null || effectiveFrom <= year) &&
    (p.valid_to === null ||
      p.valid_to >= year ||
      p.is_village_movement ||
      absorbedIntoPcode !== null ||
      absorbedWardIds.length > 0 ||
      temporalState === "abandoned");

  return {
    displayName,
    temporalState,
    latestEvent,
    absorbedIntoPcode,
    absorbedWardIds,
    isActiveAtYear,
  };
}

/**
 * Pick the exact active Layer C footprints for a given year (switching cleanly from
 * core 1949 lot strips to reconstructed amalgamation unions as mergers take effect).
 */
export function selectActiveFootprints(
  allPolygons: EstatePolygonFeature[],
  visibleEstateIds: Set<string>,
  useTimeline: boolean,
  year: number
): EstatePolygonFeature[] {
  const byEstate = new Map<string, EstatePolygonFeature[]>();
  for (const pf of allPolygons) {
    const ep = pf.properties.estate_pcode;
    if (!visibleEstateIds.has(ep)) continue;
    const arr = byEstate.get(ep);
    if (arr) arr.push(pf);
    else byEstate.set(ep, [pf]);
  }

  const out: EstatePolygonFeature[] = [];
  for (const [, list] of byEstate) {
    if (list.length === 1) {
      const pf = list[0];
      if (!useTimeline) {
        out.push(pf);
      } else {
        const vf = pf.properties.valid_from_year ?? null;
        const vt = pf.properties.valid_to_year ?? null;
        if ((vf === null || vf <= year) && (vt === null || vt >= year)) {
          out.push(pf);
        }
      }
      continue;
    }

    if (!useTimeline) {
      // In "All Years" overview, render canonical base surveyed strip (avoid hiding neighbors under unions)
      const base =
        list.find((f) => f.properties.reconstruction_method !== "reconstructed_amalgamation") ??
        list[0];
      out.push(base);
      continue;
    }

    // In Timeline mode, choose the footprint whose [valid_from_year, valid_to_year] contains `year`
    const matching = list.filter((f) => {
      const vf = f.properties.valid_from_year ?? null;
      const vt = f.properties.valid_to_year ?? null;
      return (vf === null || vf <= year) && (vt === null || vt >= year);
    });
    if (matching.length > 0) {
      // Prefer reconstructed amalgamation if active at `year`
      const amalg = matching.find(
        (f) => f.properties.reconstruction_method === "reconstructed_amalgamation"
      );
      out.push(amalg ?? matching[0]);
    } else {
      // Fallback to base strip if before the first amalgamation
      const base =
        list.find((f) => f.properties.reconstruction_method !== "reconstructed_amalgamation") ??
        list[0];
      out.push(base);
    }
  }
  return out;
}

/**
 * Generate smooth curved GeoJSON LineString arcs connecting a selected estate
 * to its lineage parents, merged constituent estates, or absorbed modern wards.
 */
export function buildLineageArcsGeoJson(
  selectedPcode: string | null,
  lineageEvents: LineageEvent[],
  estatesByPcode: Map<string, EstatePointFeature>,
  wardsById: Map<string, MunicipalWardFeature>
): GeoJSON.FeatureCollection {
  if (!selectedPcode) {
    return { type: "FeatureCollection", features: [] };
  }

  const getCoord = (id: string): [number, number] | null => {
    const ef = estatesByPcode.get(id);
    if (ef?.geometry) return ef.geometry.coordinates;
    const wf = wardsById.get(id);
    if (wf) return [wf.properties.centroid_lon, wf.properties.centroid_lat];
    return null;
  };

  const getLabel = (id: string): string => {
    const ef = estatesByPcode.get(id);
    if (ef) return ef.properties.name;
    const wf = wardsById.get(id);
    if (wf) return wf.properties.name;
    return id;
  };

  const features: GeoJSON.Feature[] = [];
  const seenPairs = new Set<string>();

  for (const ev of lineageEvents) {
    const involves =
      ev.source_pcodes.includes(selectedPcode) || ev.target_pcodes.includes(selectedPcode);
    if (!involves) continue;

    for (const src of ev.source_pcodes) {
      for (const tgt of ev.target_pcodes) {
        if (src === tgt) continue;
        // Connect directly to selectedPcode when possible
        if (src !== selectedPcode && tgt !== selectedPcode) continue;
        const pairKey = `${src}->${tgt}:${ev.event_type}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const c1 = getCoord(src);
        const c2 = getCoord(tgt);
        if (!c1 || !c2) continue;

        const dx = c2[0] - c1[0];
        const dy = c2[1] - c1[1];
        const dist = Math.hypot(dx, dy);
        if (dist < 0.0005) continue;

        // Subtle perpendicular bow for clean quadratic curve
        const mx = (c1[0] + c2[0]) / 2 - dy * 0.16;
        const my = (c1[1] + c2[1]) / 2 + dx * 0.16;
        const coords: [number, number][] = [];
        const steps = 16;
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const u = 1 - t;
          const x = u * u * c1[0] + 2 * u * t * mx + t * t * c2[0];
          const y = u * u * c1[1] + 2 * u * t * my + t * t * c2[1];
          coords.push([Number(x.toFixed(5)), Number(y.toFixed(5))]);
        }

        features.push({
          type: "Feature",
          geometry: { type: "LineString", coordinates: coords },
          properties: {
            event_id: ev.event_id,
            event_year: ev.event_year,
            event_type: ev.event_type,
            from_id: src,
            to_id: tgt,
            from_label: getLabel(src),
            to_label: getLabel(tgt),
          },
        });
      }
    }
  }

  return { type: "FeatureCollection", features };
}
