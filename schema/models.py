"""
Canonical Pydantic v2 schemas for the Historical Plantation Spatial Registry & Web Map.
Implements Layers A–D and the pipeline export Manifest.
"""

from __future__ import annotations

from enum import Enum
from pathlib import Path
from typing import Literal, Optional
from urllib.parse import urlparse
import json

from pydantic import BaseModel, Field, field_validator


class EstateType(str, Enum):
    sugar = "sugar"
    coffee = "coffee"
    cotton = "cotton"
    provision = "provision"
    mixed = "mixed"
    pen = "pen"
    unknown = "unknown"


class EstateStatus(str, Enum):
    active = "active"
    abandoned = "abandoned"
    amalgamated = "amalgamated"
    subdivided = "subdivided"
    unknown = "unknown"


class GeocodeConfidence(str, Enum):
    verified_survey = "verified_survey"
    historical_map_georef = "historical_map_georef"
    parish_centroid = "parish_centroid"
    estimated_linear_order = "estimated_linear_order"
    unlocated = "unlocated"


class BoundaryConfidence(str, Enum):
    surveyed_plan = "surveyed_plan"
    georeferenced_map = "georeferenced_map"
    inferred_adjacent_strips = "inferred_adjacent_strips"
    approximate_buffer = "approximate_buffer"


class ReconstructionMethod(str, Enum):
    surveyed_georef = "surveyed_georef"
    reconstructed_amalgamation = "reconstructed_amalgamation"
    reconstructed_split = "reconstructed_split"
    approximate_buffer = "approximate_buffer"


class LineageEventType(str, Enum):
    founded = "founded"
    renamed = "renamed"
    merged = "merged"
    split = "split"
    village_purchase = "village_purchase"
    frontland_split = "frontland_split"
    municipal_absorption = "municipal_absorption"
    abandoned = "abandoned"
    nationalized = "nationalized"


class TemporalState(str, Enum):
    plantation = "plantation"
    amalgamated_estate = "amalgamated_estate"
    free_village = "free_village"
    municipal_ward = "municipal_ward"
    abandoned = "abandoned"


class PointGeometry(BaseModel):
    type: Literal["Point"] = "Point"
    coordinates: tuple[float, float] = Field(
        ..., description="[longitude, latitude] in EPSG:4326"
    )

    @field_validator("coordinates")
    @classmethod
    def check_wgs84(cls, v: tuple[float, float]) -> tuple[float, float]:
        lon, lat = v
        if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
            raise ValueError(f"Point coordinates out of WGS84 bounds: {v}")
        return v


class MultiPolygonGeometry(BaseModel):
    type: Literal["MultiPolygon"] = "MultiPolygon"
    coordinates: list[list[list[list[float]]]] = Field(
        ..., description="EPSG:4326 MultiPolygon coordinate rings"
    )

    @field_validator("coordinates")
    @classmethod
    def check_non_empty_rings(cls, v: list[list[list[list[float]]]]) -> list[list[list[list[float]]]]:
        if not v:
            raise ValueError("MultiPolygon must contain at least one polygon")
        for poly in v:
            if not poly or len(poly[0]) < 4:
                raise ValueError("Polygon outer ring must have at least 4 positions")
            for ring in poly:
                for pos in ring:
                    if len(pos) < 2 or not (-180.0 <= pos[0] <= 180.0 and -90.0 <= pos[1] <= 90.0):
                        raise ValueError(f"Polygon position out of EPSG:4326 bounds: {pos}")
        return v


# ---------------------------------------------------------------------------
# Layer A: Territories
# ---------------------------------------------------------------------------
class TerritoryProperties(BaseModel):
    territory_pcode: str = Field(..., pattern=r"^[A-Z]{2}-[A-Z0-9]{2,5}$")
    name: str = Field(..., min_length=1)
    region: str = Field(..., min_length=1)
    era_label: str = Field(..., min_length=1)


class TerritoryFeature(BaseModel):
    type: Literal["Feature"] = "Feature"
    geometry: Optional[MultiPolygonGeometry] = None
    properties: TerritoryProperties


# ---------------------------------------------------------------------------
# Layer B: Plantations — Point Layer
# ---------------------------------------------------------------------------
class EstatePointProperties(BaseModel):
    estate_pcode: str = Field(..., pattern=r"^[A-Z]{2}-[A-Z0-9]{2,5}-E\d{4}$")
    territory_pcode: str = Field(..., pattern=r"^[A-Z]{2}-[A-Z0-9]{2,5}$")
    name: str = Field(..., min_length=1)
    alt_names: list[str] = Field(default_factory=list)
    estate_type: EstateType = EstateType.unknown
    status: EstateStatus = EstateStatus.unknown
    valid_from: Optional[int] = Field(default=None, ge=1500, le=2026)
    valid_to: Optional[int] = Field(default=None, ge=1500, le=2026)
    geocode_confidence: GeocodeConfidence = GeocodeConfidence.unlocated
    enslaved_count: Optional[int] = Field(default=None, ge=0)
    primary_source_ids: list[str] = Field(..., min_length=1)
    # Helpful non-breaking metadata for richer inspection
    district: Optional[str] = None
    enslaved_count_notes: Optional[str] = None
    has_polygon: bool = False
    # Village Movement (1839-1860) linked fields
    is_village_movement: bool = False
    village_pcode: Optional[str] = None
    village_name: Optional[str] = None
    village_purchase_type: Optional[str] = None
    village_purchase_year: Optional[int] = Field(default=None, ge=1834, le=1865)
    village_purchase_price: Optional[str] = None
    village_purchaser_count: Optional[int] = Field(default=None, ge=1)
    village_acreage: Optional[float] = Field(default=None, gt=0)

    @field_validator("valid_to")
    @classmethod
    def check_year_order(cls, v: Optional[int], info) -> Optional[int]:
        vf = info.data.get("valid_from")
        if v is not None and vf is not None and v < vf:
            raise ValueError(f"valid_to ({v}) cannot be earlier than valid_from ({vf})")
        return v


class EstatePointFeature(BaseModel):
    type: Literal["Feature"] = "Feature"
    geometry: Optional[PointGeometry] = None
    properties: EstatePointProperties


# ---------------------------------------------------------------------------
# Layer C: Plantations — Boundary Footprint Layer (supports time-sliced & reconstructed footprints)
# ---------------------------------------------------------------------------
class EstatePolygonProperties(BaseModel):
    footprint_id: str = Field(
        ..., pattern=r"^POLY-[A-Z]{2}-[A-Z0-9]{2,5}-E\d{4}-\d{4}(?:-[A-Z0-9]+)?$"
    )
    estate_pcode: str = Field(..., pattern=r"^[A-Z]{2}-[A-Z0-9]{2,5}-E\d{4}$")
    area_hectares: float = Field(..., gt=0)
    boundary_confidence: BoundaryConfidence
    source_map: str = Field(..., min_length=1)
    valid_year: Optional[int] = Field(default=None, ge=1500, le=2026)
    valid_from_year: Optional[int] = Field(default=None, ge=1500, le=2026)
    valid_to_year: Optional[int] = Field(default=None, ge=1500, le=2026)
    reconstruction_method: ReconstructionMethod = ReconstructionMethod.surveyed_georef
    constituent_pcodes: list[str] = Field(default_factory=list)


class EstatePolygonFeature(BaseModel):
    type: Literal["Feature"] = "Feature"
    geometry: MultiPolygonGeometry
    properties: EstatePolygonProperties


# ---------------------------------------------------------------------------
# Layer D: Archival Sources
# ---------------------------------------------------------------------------
class ArchivalSource(BaseModel):
    source_id: str = Field(..., pattern=r"^SRC-[A-Z0-9-]+$")
    title: str = Field(..., min_length=1)
    repository: str = Field(..., min_length=1)
    url: Optional[str] = None
    citation_text: str = Field(..., min_length=1)

    @field_validator("url")
    @classmethod
    def check_http_url(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        parsed = urlparse(cleaned)
        if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"ArchivalSource.url must be a valid http:// or https:// URL: {v!r}")
        return cleaned


# ---------------------------------------------------------------------------
# Layer E: Temporal Lineage & Transformation Events (Splits, Mergers, Renames, Wards)
# ---------------------------------------------------------------------------
class LineageEvent(BaseModel):
    event_id: str = Field(..., pattern=r"^EVT-[A-Z0-9-]+$")
    corridor: str = Field(..., min_length=1)
    event_year: int = Field(..., ge=1500, le=2026)
    event_type: LineageEventType
    source_pcodes: list[str] = Field(default_factory=list)
    target_pcodes: list[str] = Field(default_factory=list)
    label_after: str = Field(..., min_length=1)
    state_after: TemporalState
    note: str = Field(..., min_length=1)
    source_ids: list[str] = Field(..., min_length=1)


# ---------------------------------------------------------------------------
# Export Manifest
# ---------------------------------------------------------------------------
class TerritorySummary(BaseModel):
    territory_pcode: str
    name: str
    region: str
    estate_count: int
    located_count: int
    polygon_count: int
    polygon_coverage_pct: float


class RegistryManifest(BaseModel):
    dataset_name: str
    era_label: str
    built_at_utc: str
    crs: Literal["EPSG:4326"] = "EPSG:4326"
    total_territories: int
    total_estates: int
    located_estates: int
    unlocated_estates: int
    total_polygons: int
    polygon_coverage_pct: float
    total_sources: int
    total_lineage_events: int = 0
    territories: list[TerritorySummary]


def export_json_schemas(out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    schemas = {
        "territory.schema.json": TerritoryFeature.model_json_schema(),
        "estate_point.schema.json": EstatePointFeature.model_json_schema(),
        "estate_polygon.schema.json": EstatePolygonFeature.model_json_schema(),
        "source.schema.json": ArchivalSource.model_json_schema(),
        "lineage_event.schema.json": LineageEvent.model_json_schema(),
        "manifest.schema.json": RegistryManifest.model_json_schema(),
    }
    for fname, schema_dict in schemas.items():
        (out_dir / fname).write_text(json.dumps(schema_dict, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    export_json_schemas(Path(__file__).resolve().parent)
    print("Exported JSON Schemas to schema/")
