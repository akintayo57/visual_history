"""Shared normalization, geometry, geodesic area, and persistent PCode helpers."""

from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path
from typing import Any

from pyproj import Geod
from shapely.geometry import MultiPolygon, Polygon, mapping, shape
from shapely.ops import unary_union
from shapely.validation import make_valid

GEOD = Geod(ellps="WGS84")

PREFIX_RE = re.compile(
    r"^(?:pln\.?|plant\.?|plantation|plantagie|estate|est\.?|lot|lots|no\.?)\s+",
    re.IGNORECASE,
)
SUFFIX_RE = re.compile(
    r"\s+(?:pln\.?|plantation|estate|village|vill\.?|part\s+of|pt\.?\s*of|&c\.?)$",
    re.IGNORECASE,
)


def strip_accents(text: str) -> str:
    return "".join(
        ch for ch in unicodedata.normalize("NFKD", text) if not unicodedata.combining(ch)
    )


def normalize_name(name: str) -> str:
    s = strip_accents(name or "").lower().strip()
    s = re.sub(r"\([^)]*\)", " ", s)
    s = s.replace("&", " ").replace("'", "").replace("’", "")
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    s = " ".join(s.split())
    for _ in range(3):
        prev = s
        s = PREFIX_RE.sub("", s).strip()
        s = SUFFIX_RE.sub("", s).strip()
        if s == prev:
            break
    s = re.sub(r"\band\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def round_coords(obj: Any, ndigits: int = 5) -> Any:
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(float(x), ndigits) for x in obj[:2]]
        return [round_coords(x, ndigits) for x in obj]
    return obj


def to_multipolygon(geom_input: Any, simplify_tol: float = 0.0, ndigits: int = 5) -> dict[str, Any]:
    g = geom_input if hasattr(geom_input, "geom_type") else shape(geom_input)
    g = make_valid(g)
    if simplify_tol > 0:
        g = g.simplify(simplify_tol, preserve_topology=True)
    if g.geom_type == "GeometryCollection":
        polys = [p for p in g.geoms if p.geom_type in ("Polygon", "MultiPolygon")]
        g = unary_union(polys)
    if isinstance(g, Polygon):
        g = MultiPolygon([g])
    elif not isinstance(g, MultiPolygon):
        raise ValueError(f"Expected Polygon/MultiPolygon, got {g.geom_type}")
    m = mapping(g)
    m["coordinates"] = round_coords(m["coordinates"], ndigits)
    return m


def compute_area_hectares(geom_dict: dict[str, Any]) -> float:
    g = shape(geom_dict)
    area_m2, _ = GEOD.geometry_area_perimeter(g)
    return round(max(0.01, abs(area_m2) / 10_000.0), 2)


class PCodeAllocator:
    """
    Deterministic, persistent Place Code allocator:
    Maps `(territory_pcode, normalized_name)` -> `<territory_pcode>-E<4-digit>`
    so existing estate PCodes remain immutable across incremental ingests.
    """

    def __init__(self, registry_path: Path | None = None) -> None:
        self.registry_path = registry_path
        self.mapping: dict[str, str] = {}
        self.next_seq: dict[str, int] = {}
        if registry_path and registry_path.exists():
            data = json.loads(registry_path.read_text(encoding="utf-8"))
            self.mapping = dict(data.get("estates", {}))
            for pcode in self.mapping.values():
                terr, num = pcode.rsplit("-E", 1)
                self.next_seq[terr] = max(self.next_seq.get(terr, 0), int(num))

    def allocate(self, territory_pcode: str, norm_key: str) -> str:
        lookup = f"{territory_pcode}::{norm_key}"
        if lookup in self.mapping:
            return self.mapping[lookup]
        seq = self.next_seq.get(territory_pcode, 0) + 1
        self.next_seq[territory_pcode] = seq
        pcode = f"{territory_pcode}-E{seq:04d}"
        self.mapping[lookup] = pcode
        return pcode

    def save(self) -> None:
        if not self.registry_path:
            return
        self.registry_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"estates": dict(sorted(self.mapping.items()))}
        self.registry_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
