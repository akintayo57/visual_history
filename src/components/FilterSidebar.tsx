import React from "react";
import { ESTATE_TYPE_META, GEOCODE_CONFIDENCE_META } from "../constants/styles";
import type {
  ColorByMode,
  EstatePointFeature,
  EstateType,
  FilterState,
  GeocodeConfidence,
  RegistryManifest,
} from "../types/registry";

interface FilterSidebarProps {
  manifest: RegistryManifest | null;
  filters: FilterState;
  onChangeFilters: (patch: Partial<FilterState>) => void;
  filteredEstates: EstatePointFeature[];
  colorBy: ColorByMode;
  loading: boolean;
  onSelectEstate: (estate: EstatePointFeature) => void;
  onSelectTerritory: (territoryPcode: string) => void;
}

const ESTATE_TYPES: EstateType[] = [
  "sugar",
  "coffee",
  "cotton",
  "provision",
  "mixed",
  "pen",
  "unknown",
];

const CONFIDENCE_TIERS: GeocodeConfidence[] = [
  "verified_survey",
  "historical_map_georef",
  "parish_centroid",
  "estimated_linear_order",
  "unlocated",
];

export const FilterSidebar: React.FC<FilterSidebarProps> = ({
  manifest,
  filters,
  onChangeFilters,
  filteredEstates,
  colorBy,
  loading,
  onSelectEstate,
  onSelectTerritory,
}) => {
  return (
    <>
      <div className="filter-panel">
        <div className="chip-row" role="group" aria-label="Filter by territory PCode">
          <button
            type="button"
            id="territory-all"
            className={`chip ${filters.territoryPcode === "all" ? "active" : ""}`}
            onClick={() => onSelectTerritory("all")}
          >
            All ({manifest?.total_estates ?? 0})
          </button>
          {(manifest?.territories ?? []).map((t) => (
            <button
              key={t.territory_pcode}
              type="button"
              id={`territory-${t.territory_pcode.toLowerCase()}`}
              className={`chip ${filters.territoryPcode === t.territory_pcode ? "active" : ""}`}
              onClick={() => onSelectTerritory(t.territory_pcode)}
              title={`${t.name} (${t.region}) — ${t.polygon_coverage_pct}% polygon coverage`}
            >
              {t.territory_pcode} · {t.name.split(" (")[0]} ({t.estate_count})
            </button>
          ))}
        </div>

        <div className="select-grid">
          <select
            id="estate-type-filter"
            className="select-input"
            aria-label="Filter by estate type"
            value={filters.estateType}
            onChange={(e) => onChangeFilters({ estateType: e.target.value as EstateType | "all" })}
          >
            <option value="all">All Estate Types</option>
            {ESTATE_TYPES.map((t) => (
              <option key={t} value={t}>
                {ESTATE_TYPE_META[t].label}
              </option>
            ))}
          </select>

          <select
            id="confidence-filter"
            className="select-input"
            aria-label="Filter by geocode confidence"
            value={filters.geocodeConfidence}
            onChange={(e) =>
              onChangeFilters({ geocodeConfidence: e.target.value as GeocodeConfidence | "all" })
            }
          >
            <option value="all">All Geocode Tiers</option>
            {CONFIDENCE_TIERS.map((tier) => (
              <option key={tier} value={tier}>
                {GEOCODE_CONFIDENCE_META[tier].shortLabel}
              </option>
            ))}
          </select>
        </div>

        <div className="year-row">
          <label style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", cursor: "pointer" }}>
            <input
              id="snapshot-year-toggle"
              type="checkbox"
              checked={filters.useSnapshotYear}
              onChange={(e) => onChangeFilters({ useSnapshotYear: e.target.checked })}
            />
            Year
          </label>
          <input
            id="snapshot-year-slider"
            type="range"
            min={1627}
            max={1860}
            step={1}
            disabled={!filters.useSnapshotYear}
            value={filters.snapshotYear}
            onChange={(e) => onChangeFilters({ snapshotYear: Number(e.target.value) })}
            aria-label="Snapshot year (1627 to 1860)"
          />
          <span style={{ minWidth: "2.5rem", textAlign: "right" }}>
            {filters.useSnapshotYear ? filters.snapshotYear : "All"}
          </span>
        </div>

        <div className="era-jump-row" role="group" aria-label="Historical era quick jumps">
          {[1627, 1763, 1823, 1834, 1839, 1848, 1860].map((yr) => (
            <button
              key={yr}
              type="button"
              id={`year-jump-${yr}`}
              className={`year-quick-btn ${
                filters.useSnapshotYear && filters.snapshotYear === yr ? "active" : ""
              }`}
              onClick={() => onChangeFilters({ useSnapshotYear: true, snapshotYear: yr })}
            >
              {yr}
            </button>
          ))}
          {filters.useSnapshotYear && (
            <button
              type="button"
              className="year-quick-btn"
              onClick={() => onChangeFilters({ useSnapshotYear: false })}
            >
              All
            </button>
          )}
        </div>

        <input
          id="estate-search"
          className="search-input"
          type="search"
          placeholder="Search plantation, village, or PCode (e.g. Victoria, GY-DEM-E0...)"
          value={filters.search}
          onChange={(e) => onChangeFilters({ search: e.target.value })}
        />
      </div>

      <div className="list-meta">
        <span>{loading ? "Loading layers..." : `${filteredEstates.length.toLocaleString()} estates`}</span>
        <span>
          {filteredEstates.filter((e) => e.geometry !== null).length.toLocaleString()} mapped
        </span>
      </div>

      <ul className="estate-list" aria-label="Matching historical plantations">
        {filteredEstates.slice(0, 250).map((feat) => {
          const p = feat.properties;
          const dotColor =
            colorBy === "estate_type"
              ? ESTATE_TYPE_META[p.estate_type].color
              : GEOCODE_CONFIDENCE_META[p.geocode_confidence].color;
          return (
            <li key={p.estate_pcode} className="estate-item">
              <button
                type="button"
                id={`estate-row-${p.estate_pcode}`}
                className="estate-btn"
                onClick={() => onSelectEstate(feat)}
              >
                <span className="dot-swatch" style={{ backgroundColor: dotColor }} />
                <div style={{ minWidth: 0 }}>
                  <div className="estate-name-line">
                    <span className="estate-name">{p.name}</span>
                    <span className="pcode-tag">{p.estate_pcode}</span>
                  </div>
                  <div className="estate-sub">
                    {p.territory_pcode}
                    {p.district ? ` · ${p.district}` : ""}
                    {p.village_name && p.village_name !== p.name ? ` · Village: ${p.village_name}` : ""}
                    {p.enslaved_count != null ? ` · ${p.enslaved_count} enslaved` : ""}
                  </div>
                </div>
                <div className="estate-right-col">
                  {p.is_village_movement ? (
                    <span className="mini-pill village-pill">
                      {p.village_purchase_year ? `Village ${p.village_purchase_year}` : "Free Village"}
                    </span>
                  ) : (
                    <span className="mini-pill">{ESTATE_TYPE_META[p.estate_type].label}</span>
                  )}
                  {p.has_polygon ? (
                    <span className="mini-pill has-poly">Footprint</span>
                  ) : p.geocode_confidence === "unlocated" ? (
                    <span className="mini-pill">Unlocated</span>
                  ) : null}
                </div>
              </button>
            </li>
          );
        })}
        {filteredEstates.length === 0 && !loading && (
          <li style={{ padding: "1.5rem 1.1rem", color: "var(--ink-muted)", fontSize: "0.84rem" }}>
            No plantations match your active filters.
          </li>
        )}
        {filteredEstates.length > 250 && (
          <li style={{ padding: "0.7rem 1.1rem", color: "var(--ink-muted)", fontSize: "0.77rem" }}>
            Showing first 250 of {filteredEstates.length.toLocaleString()} matching estates — all
            located estates remain plotted on the map. Narrow with search or filters.
          </li>
        )}
      </ul>
    </>
  );
};
