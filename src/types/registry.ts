export type EstateType =
  | "sugar"
  | "coffee"
  | "cotton"
  | "provision"
  | "mixed"
  | "pen"
  | "unknown";

export type EstateStatus =
  | "active"
  | "abandoned"
  | "amalgamated"
  | "subdivided"
  | "unknown";

export type GeocodeConfidence =
  | "verified_survey"
  | "historical_map_georef"
  | "parish_centroid"
  | "estimated_linear_order"
  | "unlocated";

export type BoundaryConfidence =
  | "surveyed_plan"
  | "georeferenced_map"
  | "inferred_adjacent_strips"
  | "approximate_buffer";

export type ReconstructionMethod =
  | "surveyed_georef"
  | "reconstructed_amalgamation"
  | "reconstructed_split"
  | "approximate_buffer";

export type LineageEventType =
  | "founded"
  | "renamed"
  | "merged"
  | "split"
  | "village_purchase"
  | "frontland_split"
  | "municipal_absorption"
  | "abandoned"
  | "nationalized";

export type TemporalState =
  | "plantation"
  | "amalgamated_estate"
  | "free_village"
  | "municipal_ward"
  | "abandoned";

export type CorridorKey =
  | "all"
  | "berbice_canje"
  | "west_coast_demerara"
  | "georgetown"
  | "east_coast_demerara";

export type DatasetKey = "guyana" | "sample";
export type ColorByMode = "estate_type" | "geocode_confidence";
export type BasemapMode = "atlas" | "satellite";
export type ThemeMode = "light" | "dark";

export interface PointGeometry {
  type: "Point";
  coordinates: [number, number];
}

export interface MultiPolygonGeometry {
  type: "MultiPolygon";
  coordinates: number[][][][];
}

export interface TerritoryProperties {
  territory_pcode: string;
  name: string;
  region: string;
  era_label: string;
}

export interface TerritoryFeature {
  type: "Feature";
  geometry: MultiPolygonGeometry | null;
  properties: TerritoryProperties;
}

export interface EstatePointProperties {
  estate_pcode: string;
  territory_pcode: string;
  name: string;
  alt_names: string[];
  estate_type: EstateType;
  status: EstateStatus;
  valid_from: number | null;
  valid_to: number | null;
  geocode_confidence: GeocodeConfidence;
  enslaved_count: number | null;
  primary_source_ids: string[];
  district?: string | null;
  enslaved_count_notes?: string | null;
  has_polygon: boolean;
  is_village_movement?: boolean;
  village_pcode?: string | null;
  village_name?: string | null;
  village_purchase_type?: string | null;
  village_purchase_year?: number | null;
  village_purchase_price?: string | null;
  village_purchaser_count?: number | null;
  village_acreage?: number | null;
}

export interface EstatePointFeature {
  type: "Feature";
  geometry: PointGeometry | null;
  properties: EstatePointProperties;
}

export interface EstatePolygonProperties {
  footprint_id: string;
  estate_pcode: string;
  area_hectares: number;
  boundary_confidence: BoundaryConfidence;
  source_map: string;
  valid_year: number | null;
  valid_from_year?: number | null;
  valid_to_year?: number | null;
  reconstruction_method?: ReconstructionMethod;
  constituent_pcodes?: string[];
}

export interface EstatePolygonFeature {
  type: "Feature";
  geometry: MultiPolygonGeometry;
  properties: EstatePolygonProperties;
}

export interface ArchivalSource {
  source_id: string;
  title: string;
  repository: string;
  url: string | null;
  citation_text: string;
}

export interface LineageEvent {
  event_id: string;
  corridor: string;
  event_year: number;
  event_type: LineageEventType;
  source_pcodes: string[];
  target_pcodes: string[];
  label_after: string;
  state_after: TemporalState;
  note: string;
  source_ids: string[];
}

export interface TerritorySummary {
  territory_pcode: string;
  name: string;
  region: string;
  estate_count: number;
  located_count: number;
  polygon_count: number;
  polygon_coverage_pct: number;
}

export interface RegistryManifest {
  dataset_name: string;
  era_label: string;
  built_at_utc: string;
  crs: "EPSG:4326";
  total_territories: number;
  total_estates: number;
  located_estates: number;
  unlocated_estates: number;
  total_polygons: number;
  polygon_coverage_pct: number;
  total_sources: number;
  total_lineage_events?: number;
  territories: TerritorySummary[];
}

export interface FeatureCollection<T> {
  type: "FeatureCollection";
  features: T[];
}

export interface FilterState {
  territoryPcode: string;
  estateType: EstateType | "all";
  geocodeConfidence: GeocodeConfidence | "all";
  useSnapshotYear: boolean;
  snapshotYear: number;
  search: string;
}

export interface PolygonGeometry {
  type: "Polygon";
  coordinates: number[][][];
}

export interface MunicipalityProperties {
  id: string;
  name: string;
  type: string;
  subdivisions: number;
  centroidLat: number;
  centroidLng: number;
}

export interface MunicipalityFeature {
  type: "Feature";
  geometry: PolygonGeometry | MultiPolygonGeometry;
  properties: MunicipalityProperties;
}

export interface MunicipalWardProperties {
  ward_id: string;
  name: string;
  municipality_id: string;
  municipality_name: string;
  region_number: number;
  subdivision_type: string;
  constituency: string | null;
  population_2012: number | null;
  area_hectares: number;
  centroid_lon: number;
  centroid_lat: number;
  source: string;
}

export interface MunicipalWardFeature {
  type: "Feature";
  geometry: MultiPolygonGeometry;
  properties: MunicipalWardProperties;
}

