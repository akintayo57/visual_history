import React from "react";
import type { DatasetKey, RegistryManifest, ThemeMode } from "../types/registry";

interface AtlasHeaderProps {
  dataset: DatasetKey;
  onDatasetChange: (next: DatasetKey) => void;
  manifest: RegistryManifest | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export const AtlasHeader: React.FC<AtlasHeaderProps> = ({
  dataset,
  onDatasetChange,
  manifest,
  theme,
  onToggleTheme,
}) => {
  return (
    <header className="atlas-header">
      <a className="brand-mark" href="./" aria-label="Visual History Home">
        <svg className="brand-emblem" viewBox="0 0 28 28" fill="none" aria-hidden="true">
          <circle cx="14" cy="14" r="11.5" stroke="currentColor" strokeWidth="1.25" />
          <circle cx="14" cy="14" r="5.5" stroke="currentColor" strokeWidth="1.25" />
          <line x1="14" y1="1.5" x2="14" y2="26.5" stroke="currentColor" strokeWidth="1.1" />
          <line x1="1.5" y1="14" x2="26.5" y2="14" stroke="currentColor" strokeWidth="1.1" />
        </svg>
        <div>
          <h1 className="brand-title">Visual History</h1>
          <span className="brand-sub">Plantation Spatial Registry</span>
        </div>
      </a>

      <div className="header-center">
        <div className="dataset-switch" role="group" aria-label="Select dataset">
          <button
            type="button"
            id="dataset-guyana"
            className={`dataset-btn ${dataset === "guyana" ? "active" : ""}`}
            aria-pressed={dataset === "guyana"}
            onClick={() => onDatasetChange("guyana")}
          >
            British Guiana (1834)
          </button>
          <button
            type="button"
            id="dataset-sample"
            className={`dataset-btn ${dataset === "sample" ? "active" : ""}`}
            aria-pressed={dataset === "sample"}
            onClick={() => onDatasetChange("sample")}
          >
            Spec Seed (2 Territories)
          </button>
        </div>

        {manifest && (
          <div className="header-metrics" aria-label="Dataset summary metrics">
            <span className="metric-chip">{manifest.total_estates.toLocaleString()} Estates</span>
            <span className="metric-chip">{manifest.located_estates.toLocaleString()} Located</span>
            <span className="metric-chip">
              {manifest.total_polygons.toLocaleString()} Footprints ({manifest.polygon_coverage_pct}%)
            </span>
          </div>
        )}
      </div>

      <div className="header-right">
        <button
          type="button"
          id="theme-toggle"
          className="control-btn"
          aria-pressed={theme === "dark"}
          onClick={onToggleTheme}
        >
          <span className="theme-dot" aria-hidden="true" />
          {theme === "light" ? "Darkroom" : "Daylight"}
        </button>
      </div>
    </header>
  );
};
