import React from "react";
import {
  BOUNDARY_CONFIDENCE_META,
  ESTATE_STATUS_LABELS,
  ESTATE_TYPE_META,
  GEOCODE_CONFIDENCE_META,
} from "../constants/styles";
import type {
  ArchivalSource,
  EstatePointFeature,
  EstatePolygonFeature,
  MunicipalWardFeature,
} from "../types/registry";

interface EstateDetailDrawerProps {
  estate: EstatePointFeature;
  footprint: EstatePolygonFeature | null;
  containingWard: MunicipalWardFeature | null;
  sourcesById: Map<string, ArchivalSource>;
  onClose: () => void;
  onZoomToEstate: () => void;
  onInspectWard: (ward: MunicipalWardFeature) => void;
  onResetView: () => void;
}

export const EstateDetailDrawer: React.FC<EstateDetailDrawerProps> = ({
  estate,
  footprint,
  containingWard,
  sourcesById,
  onClose,
  onZoomToEstate,
  onInspectWard,
  onResetView,
}) => {
  const p = estate.properties;
  const typeMeta = ESTATE_TYPE_META[p.estate_type];
  const confMeta = GEOCODE_CONFIDENCE_META[p.geocode_confidence];
  const resolvedSources = p.primary_source_ids
    .map((id) => sourcesById.get(id))
    .filter((s): s is ArchivalSource => Boolean(s));

  const yearSpan =
    p.valid_from && p.valid_to
      ? p.valid_from === p.valid_to
        ? `${p.valid_from}`
        : `${p.valid_from}–${p.valid_to}`
      : p.valid_from
        ? `${p.valid_from}+`
        : p.valid_to
          ? `≤ ${p.valid_to}`
          : "Undated";

  return (
    <section className="drawer" aria-label="Plantation detail drawer">
      <div className="drawer-bar">
        <button type="button" id="drawer-back" className="text-btn" onClick={onClose}>
          &larr; All Estates
        </button>
        <span className="pcode-tag">{p.estate_pcode}</span>
      </div>

      <div className="drawer-body">
        <div>
          <p className="drawer-kicker">
            {p.territory_pcode}
            {p.district ? ` · ${p.district}` : ""}
          </p>
          <h2 className="drawer-name">{p.name}</h2>

          <div className="badge-row">
            <span className="tier-badge">
              <span className="dot-swatch" style={{ backgroundColor: typeMeta.color }} />
              {typeMeta.label}
            </span>
            <span className="tier-badge">
              <span className="dot-swatch" style={{ backgroundColor: confMeta.color }} />
              {confMeta.label}
            </span>
          </div>
        </div>

        <dl className="spec-grid">
          <div>
            <dt>Estate PCode</dt>
            <dd className="mono">{p.estate_pcode}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{ESTATE_STATUS_LABELS[p.status]}</dd>
          </div>
          <div>
            <dt>Documented Span</dt>
            <dd>{yearSpan}</dd>
          </div>
          <div>
            <dt>Enslaved Count</dt>
            <dd>{p.enslaved_count != null ? p.enslaved_count.toLocaleString() : "Not recorded"}</dd>
          </div>
          <div>
            <dt>Coordinates (EPSG:4326)</dt>
            <dd className="mono">
              {estate.geometry
                ? `${estate.geometry.coordinates[1].toFixed(4)}° N, ${Math.abs(
                    estate.geometry.coordinates[0]
                  ).toFixed(4)}° W`
                : "Unlocated (null)"}
            </dd>
          </div>
          <div>
            <dt>Polygon Layer C</dt>
            <dd>{footprint ? "Digitized Footprint" : "Point-only"}</dd>
          </div>
        </dl>

        {p.is_village_movement && (
          <div className="village-movement-card" id="drawer-village-card">
            <div className="village-card-header">
              <span className="era-tag village">VILLAGE MOVEMENT</span>
              {p.village_pcode && <span className="pcode-tag">{p.village_pcode}</span>}
            </div>
            <div>
              <strong>Free Village:</strong> {p.village_name ?? p.name}
            </div>
            <div>
              <strong>Purchase Type:</strong>{" "}
              {p.village_purchase_type === "communal_estate"
                ? "Communal Estate Purchase"
                : p.village_purchase_type === "proprietary_frontland"
                  ? "Proprietary Frontland Subdivision"
                  : "1860 Free Village Census"}
            </div>
            {p.village_purchase_year && (
              <div>
                <strong>Purchase Year:</strong> {p.village_purchase_year}
              </div>
            )}
            {p.village_purchase_price && (
              <div>
                <strong>Recorded Price:</strong> {p.village_purchase_price}
              </div>
            )}
            {p.village_purchaser_count != null && (
              <div>
                <strong>Purchasers:</strong> {p.village_purchaser_count.toLocaleString()} freedpeople
              </div>
            )}
            {p.village_acreage != null && (
              <div>
                <strong>Recorded Area:</strong> {p.village_acreage.toLocaleString()} acres
              </div>
            )}
          </div>
        )}

        {containingWard && (
          <div className="cross-era-box">
            <h3 className="section-label">Modern Civic Location</h3>
            <button
              type="button"
              id="drawer-inspect-ward"
              className="cross-era-link"
              onClick={() => onInspectWard(containingWard)}
            >
              <span className="era-tag ward">WARD</span>
              <span>
                <strong>{containingWard.properties.name}</strong> ·{" "}
                {containingWard.properties.municipality_name} (Region{" "}
                {containingWard.properties.region_number})
              </span>
              <span aria-hidden="true">&rarr;</span>
            </button>
          </div>
        )}

        {p.enslaved_count_notes && (
          <div>
            <h3 className="section-label">Demographic / Return Note</h3>
            <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--ink-secondary)" }}>
              {p.enslaved_count_notes}
            </p>
          </div>
        )}

        {p.alt_names.length > 0 && (
          <div>
            <h3 className="section-label">Alternate Historical Names</h3>
            <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--ink-secondary)" }}>
              {p.alt_names.join(" · ")}
            </p>
          </div>
        )}

        <div>
          <h3 className="section-label">Boundary Footprint Status</h3>
          {footprint ? (
            <div className="footprint-card">
              <div>
                <strong>Footprint ID:</strong>{" "}
                <span className="mono">{footprint.properties.footprint_id}</span>
              </div>
              <div>
                <strong>Area:</strong> {footprint.properties.area_hectares.toLocaleString()} ha (
                {footprint.geometry.coordinates.length}{" "}
                {footprint.geometry.coordinates.length === 1 ? "parcel" : "non-contiguous parcels"})
              </div>
              <div>
                <strong>Boundary Confidence:</strong>{" "}
                {BOUNDARY_CONFIDENCE_META[footprint.properties.boundary_confidence].label}
              </div>
              <div>
                <strong>Source Map ({footprint.properties.valid_year ?? "n.d."}):</strong>{" "}
                {footprint.properties.source_map}
              </div>
            </div>
          ) : (
            <div className="footprint-card" style={{ color: "var(--ink-muted)" }}>
              No digitized outer perimeter in Layer C yet. Estate is tracked in Layer B via its
              deterministic PCode and ready to receive a linked <code>MultiPolygon</code> footprint.
            </div>
          )}

          <div className="action-row">
            {estate.geometry && (
              <button
                type="button"
                id="drawer-zoom"
                className="primary-btn"
                onClick={onZoomToEstate}
              >
                {footprint ? "Zoom to Footprint" : "Zoom to Point"}
              </button>
            )}
            <button type="button" id="drawer-reset" className="secondary-btn" onClick={onResetView}>
              Reset Map View
            </button>
          </div>
        </div>

        <div>
          <h3 className="section-label">
            Linked Archival Sources ({resolvedSources.length})
          </h3>
          <ul className="source-list">
            {resolvedSources.map((src) => (
              <li key={src.source_id}>
                {src.url ? (
                  <a
                    className="source-link"
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {src.title}
                  </a>
                ) : (
                  <strong>{src.title}</strong>
                )}
                <span className="source-repo">
                  {src.repository} · <span className="mono">{src.source_id}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
};
