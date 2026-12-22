import type {
  BoundaryConfidence,
  EstateStatus,
  EstateType,
  GeocodeConfidence,
} from "../types/registry";

export const ESTATE_TYPE_META: Record<EstateType, { label: string; color: string }> = {
  sugar: { label: "Sugar", color: "#a33d20" },
  coffee: { label: "Coffee", color: "#6d4c2f" },
  cotton: { label: "Cotton", color: "#c28f2c" },
  provision: { label: "Provision / Plantain", color: "#3b7049" },
  mixed: { label: "Mixed Crops", color: "#8c4b6e" },
  pen: { label: "Pen / Cattle", color: "#3d6582" },
  unknown: { label: "Unknown / Unspecified", color: "#6e6860" },
};

export const GEOCODE_CONFIDENCE_META: Record<
  GeocodeConfidence,
  { label: string; shortLabel: string; color: string }
> = {
  verified_survey: {
    label: "Verified Survey",
    shortLabel: "Verified Survey",
    color: "#1c7c54",
  },
  historical_map_georef: {
    label: "Historical Map Georeferenced",
    shortLabel: "Historical Map",
    color: "#2b6c8f",
  },
  parish_centroid: {
    label: "Parish / District Centroid",
    shortLabel: "Parish Centroid",
    color: "#b87a24",
  },
  estimated_linear_order: {
    label: "Estimated Linear / Gazetteer",
    shortLabel: "Estimated Order",
    color: "#b04c2c",
  },
  unlocated: {
    label: "Unlocated (No Coordinates)",
    shortLabel: "Unlocated",
    color: "#767069",
  },
};

export const BOUNDARY_CONFIDENCE_META: Record<
  BoundaryConfidence,
  { label: string; dashStyle: string; width: number }
> = {
  surveyed_plan: {
    label: "Surveyed Plan (Solid Bold)",
    dashStyle: "solid",
    width: 2.6,
  },
  georeferenced_map: {
    label: "Georeferenced Colonial Map (Solid)",
    dashStyle: "solid",
    width: 1.7,
  },
  inferred_adjacent_strips: {
    label: "Inferred Adjacent Strips (Dashed)",
    dashStyle: "dashed",
    width: 1.8,
  },
  approximate_buffer: {
    label: "Approximate Buffer (Dotted)",
    dashStyle: "dotted",
    width: 1.5,
  },
};

export const ESTATE_STATUS_LABELS: Record<EstateStatus, string> = {
  active: "Active",
  abandoned: "Abandoned",
  amalgamated: "Amalgamated",
  subdivided: "Subdivided / Village",
  unknown: "Unknown",
};

export const TERRITORY_COLORS: Record<string, string> = {
  "GY-ESS": "#4f6d52",
  "GY-DEM": "#9c4a2b",
  "GY-BER": "#3f5f78",
  "GY-BG": "#6e6860",
  "BB-STP": "#7a5332",
};
