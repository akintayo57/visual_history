"""
Wave 2 Guyana Plantation Core Refinement & District-Aware Geocoding Module.

Deterministic, zero-fabrication refinement pass for the Guyana slavery-era &
Village Movement registry (1627-1860):
  1. Scope enforcement: excludes strictly post-1860 entries (1870-1904 OCR
     artifacts and post-Village-Movement amalgamations outside 1627-1860).
  2. Same-county umbrella-district deduplication & unambiguous GY-BG spelling
     variant merging (preserving all earlier archival years, aliases, and URLs).
  3. Enriched district-aware GIS matching across:
       - Tier 1: 1949 Coastal Villages polygons (splitting compound names,
         Dutch/French phonetic folding, sub-coast-constrained lot numbers)
       - Tier 1B: Municipal ward plantation footprints (Georgetown, New Amsterdam,
         Corriverton, Anna Regina)
       - Tier 2: GeoNames (EST/ESTSG/PPL/LCTY/FRM/LDNG/ISL + creek-only STM)
         & GuyNode Gazetteer
  4. Primary-source geographic sequence interpolation (`estimated_linear_order`)
     using the exact estate-by-estate coastal/river sequences from:
       - April 1815 Demerary Royal Gazette Plantation Chart
       - April 1815 Essequebo Royal Gazette Plantation Chart
       - 1794 Berbice Colonists & Plantations NAAMLIJST (Koulen transcription)
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections import defaultdict
from pathlib import Path
from typing import Any

from pypdf import PdfReader
from rapidfuzz import fuzz, process
from shapely.geometry import Point

RAW_ARCHIVE_DIR = Path("/home/antigravity/guyana-plantation-registry/data/raw")

# Exact WGS84 geographic zones for Guyana's historic coastal & riverine districts
# Format: (min_lon, min_lat, max_lon, max_lat)
DISTRICT_BOUNDS: dict[str, tuple[float, float, float, float]] = {
    "essequibo coast": (-58.68, 6.95, -58.38, 7.45),
    "arabian coast": (-58.68, 6.95, -58.38, 7.45),
    "pomeroon": (-59.05, 7.15, -58.55, 7.75),
    "leguan": (-58.48, 6.77, -58.34, 6.92),
    "wakenaam": (-58.52, 6.84, -58.37, 6.99),
    "hog island": (-58.61, 6.72, -58.47, 6.91),
    "tiger island": (-58.53, 6.95, -58.43, 7.08),
    "essequibo river": (-58.78, 6.30, -58.33, 7.06),
    "west coast demerara": (-58.48, 6.77, -58.17, 6.92),
    "west bank demerara": (-58.34, 6.42, -58.16, 6.84),
    "canal no. 1": (-58.34, 6.66, -58.18, 6.81),
    "canal no. 2": (-58.34, 6.60, -58.18, 6.76),
    "east bank demerara": (-58.28, 6.28, -58.11, 6.83),
    "east coast demerara": (-58.17, 6.66, -57.90, 6.86),
    "demerara river": (-58.38, 5.85, -58.10, 6.84),
    "mahaica": (-57.97, 6.50, -57.82, 6.75),
    "mahaicony": (-57.88, 6.40, -57.70, 6.66),
    "abary": (-57.82, 6.36, -57.68, 6.60),
    "west coast berbice": (-57.84, 6.18, -57.52, 6.54),
    "berbice river": (-58.12, 5.20, -57.48, 6.34),
    "new amsterdam": (-57.58, 6.16, -57.44, 6.32),
    "canje": (-57.56, 5.75, -57.08, 6.36),  # 1860 PDF grouped Corentyne under Canje Creek Berbice
    "upper canje": (-57.55, 5.95, -57.28, 6.30),
    "corentyne": (-57.49, 5.75, -57.08, 6.34),
}

UMBRELLA_DISTRICTS = {
    "",
    "unspecified",
    "berbice (general)",
    "berbice (1818-1819 inventory)",
    "berbice (1818-19)",
    "demerara (1813/1815 return)",
    "demerara (1818-1819 inventory)",
    "demerara (general)",
    "essequibo (1818-1819 inventory)",
    "essequibo (general)",
    "essequibo river & islands",
    "british guiana",
    "west coast berbice / corentyne",
}

# Verified same-county single-estate district mis-tag pairs (umbrella/adjacent bank variants)
VERIFIED_MERGE_PAIRS: set[tuple[str, str]] = {
    ("GY-DEM", "vreed hoop"),       # Vreed-en-Hoop is solely West Bank Demerara
    ("GY-DEM", "great diamond"),    # Great Diamond is solely East Bank Demerara
    ("GY-DEM", "ruimveld"),         # Ruimveldt is solely East Bank Demerara
    ("GY-DEM", "leliendaal"),       # Leliendaal is East Coast Demerara / Demerara mouth
    ("GY-ESS", "walton hall"),      # Walton Hall sits on northern Essequibo Coast near Pomeroon
    ("GY-BER", "adelphi"),          # Adelphi is East Canje near New Amsterdam
    ("GY-BER", "goldstone hall"),   # Goldstone Hall is East Canje near New Amsterdam
}


def strip_accents(text: str) -> str:
    return "".join(
        c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c)
    )


def dutch_fold(text: str) -> str:
    """Fold 18th/19th-c. Dutch, French, and English plantation spellings onto a canonical key."""
    s = strip_accents(text or "").lower()
    s = re.sub(r"\([^)]*\)", " ", s)
    s = s.replace("ij", "y").replace("oe", "u").replace("ae", "a").replace("ck", "k")
    s = re.sub(r"dt\b", "d", s)
    s = re.sub(r"burgh\b", "burg", s)
    s = re.sub(r"(?:wyk|wych|wijk)\b", "wyk", s)
    s = re.sub(r"\bsaint\b|\bst\.", "st", s)
    s = re.sub(r"['’`]", "", s)
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    s = re.sub(
        r"\b(?:pln|plantation|plantagie|estate|est|village|vill|half|front|back|"
        r"west\s+side|east\s+side|lot|lots|no|nos|number|nr|and|en|de|la|le|les|"
        r"het|den|van|von|der|t|s|or|of|the|cum|annexis)\b",
        " ",
        s,
    )
    return " ".join(s.split())


def split_name_candidates(name: str) -> list[str]:
    """Return full cleaned name followed by component estate names split on &, and, or, /."""
    clean = re.sub(r"\([^)]*\)", " ", name or "").strip()
    clean = re.sub(r"\b(?:vill\.?|village)\b.*$", "", clean, flags=re.I).strip(" ,;-")
    out: list[str] = []
    if clean:
        out.append(clean)
    # Strip trailing "No. 23" / "Nos 28 29" to expose core estate name ("Annandale No 23" -> "Annandale")
    no_stripped = re.sub(
        r"\b(?:or\s+)?(?:lot|lots|no\.?|nos\.?)\s*\d+(?:[\s,&\-]+\d+)*\b",
        " ",
        clean,
        flags=re.I,
    ).strip(" ,;-")
    if no_stripped and no_stripped != clean:
        out.append(no_stripped)
    for part in re.split(r"\s+(?:or|and|&|en|cum\s+annexis)\s+|/|;", no_stripped or clean, flags=re.I):
        p = part.strip(" ,;-")
        if p and p not in out:
            out.append(p)
    return out


def extract_explicit_lot_nums(name: str) -> list[int]:
    """Extract coastal lot numbers ONLY when explicitly marked with No./Nos./Lot/Lots/en N."""
    s = name or ""
    nums: set[int] = set()
    for m in re.finditer(
        r"\b(?:no\.?|nos\.?|lot|lots|number|nr\.?)\s*(\d{1,2})(?:\s*(?:&|and|,|-|\s)\s*(\d{1,2}))?",
        s,
        flags=re.I,
    ):
        n1 = int(m.group(1))
        if 1 <= n1 <= 85:
            nums.add(n1)
        if m.group(2):
            n2 = int(m.group(2))
            if 1 <= n2 <= 85:
                nums.add(n2)
    m_en = re.match(r"^\s*en\s+(\d{1,2})\s*$", s, flags=re.I)
    if m_en:
        n = int(m_en.group(1))
        if 1 <= n <= 85:
            nums.add(n)
    return sorted(nums)


def get_district_box(district: str | None) -> tuple[float, float, float, float] | None:
    if not district:
        return None
    dl = district.strip().lower()
    if dl in UMBRELLA_DISTRICTS:
        return None
    for key, box in DISTRICT_BOUNDS.items():
        if key in dl:
            return box
    return None


def point_in_box(lon: float, lat: float, box: tuple[float, float, float, float] | None) -> bool:
    if box is None:
        return False
    return box[0] <= lon <= box[2] and box[1] <= lat <= box[3]


def infer_subcoast_from_point(lon: float, lat: float, tpcode: str) -> str:
    """Classify a coastal lot point into a non-overlapping numbered-lot subcoast."""
    if tpcode == "GY-BER":
        if -57.84 <= lon <= -57.52 and 6.18 <= lat <= 6.54:
            return "wcb"
        if -57.49 <= lon <= -57.44 and 6.21 <= lat <= 6.27:
            return "canje"
        if -57.49 <= lon <= -57.08 and 5.75 <= lat <= 6.34:
            return "corentyne"
        return "berbice_river"
    if tpcode == "GY-DEM":
        if lon >= -57.88:
            return "mahaicony"
        if lon >= -57.97:
            return "mahaica"
        if lon >= -58.17:
            return "ecd"
        return "wcd"
    return "ess"


def infer_subcoast_from_district(district: str | None, tpcode: str) -> set[str]:
    dl = (district or "").strip().lower()
    if tpcode == "GY-BER":
        if "west coast berbice / corentyne" in dl:
            return {"wcb", "corentyne"}
        if "west coast" in dl:
            return {"wcb"}
        if "corentyne" in dl:
            return {"corentyne"}
        if "canje" in dl:
            # 1860 PDF grouped Corentyne under Canje Creek Berbice
            return {"canje", "corentyne"}
        return set()
    if tpcode == "GY-DEM":
        if "mahaicony" in dl or "abary" in dl:
            return {"mahaicony"}
        if "mahaica" in dl:
            return {"mahaica"}
        if "east coast" in dl:
            return {"ecd"}
        if "west coast" in dl:
            return {"wcd"}
        return set()
    return {"ess"}


def _merge_raw_item(target: dict[str, Any], donor: dict[str, Any]) -> None:
    """Merge archival provenance, year span, aliases, and crops from donor into target."""
    d_name = (donor.get("name") or "").strip()
    t_name = (target.get("name") or "").strip()
    alts = target.setdefault("alternate_names", [])
    if d_name and d_name != t_name and d_name not in alts:
        alts.append(d_name)
    for a in donor.get("alternate_names") or []:
        if a and a != t_name and a not in alts:
            alts.append(a)

    # Widen year span cleanly
    dy1 = donor.get("earliest_documented_year")
    dy2 = donor.get("latest_documented_year")
    ty1 = target.get("earliest_documented_year")
    ty2 = target.get("latest_documented_year")
    if dy1 is not None and (ty1 is None or dy1 < ty1):
        target["earliest_documented_year"] = dy1
    if dy2 is not None and (ty2 is None or dy2 > ty2):
        target["latest_documented_year"] = dy2

    # Prefer specific district over umbrella district
    t_dist = (target.get("district") or "").strip()
    d_dist = (donor.get("district") or "").strip()
    if t_dist.lower() in UMBRELLA_DISTRICTS and d_dist.lower() not in UMBRELLA_DISTRICTS:
        target["district"] = d_dist

    # Merge crops
    t_crops = target.setdefault("crops", [])
    for c in donor.get("crops") or []:
        if c and c not in t_crops:
            t_crops.append(c)

    # Preserve enslaved count note if target lacked one
    if not target.get("enslaved_count_notes") and donor.get("enslaved_count_notes"):
        target["enslaved_count_notes"] = donor["enslaved_count_notes"]

    # Merge sources without duplicating URLs/titles
    t_srcs = target.setdefault("sources", [])
    seen = {(s.get("source_name"), s.get("url")) for s in t_srcs}
    for s in donor.get("sources") or []:
        key = (s.get("source_name"), s.get("url"))
        if key not in seen:
            t_srcs.append(s)
            seen.add(key)


def filter_and_deduplicate_raw_items(
    raw_items: list[dict[str, Any]],
    county_to_pcode: dict[str, str],
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Clean raw Guyana registry records for Wave 2:
      1. Drop strictly post-1860 entries (1870-1904 OCR artifacts & late amalgamations)
      2. Fix truncated 1794 lot prefixes ('en 12' -> 'No. 12', etc.)
      3. Merge same-county umbrella-district duplicates & verified mis-tags
      4. Merge unambiguous Unknown-county (GY-BG) spelling variants into their single
         matching county estate.
    """
    stats = {
        "dropped_post_1860": 0,
        "merged_umbrella_dupes": 0,
        "merged_gybg_variants": 0,
    }

    # Step 1 & 2: Scope filter (<=1860) and truncated 1794 lot name cleanup
    kept: list[dict[str, Any]] = []
    for item in raw_items:
        item = dict(item)
        item["alternate_names"] = list(item.get("alternate_names") or [])
        item["crops"] = list(item.get("crops") or [])
        item["sources"] = list(item.get("sources") or [])

        y1 = item.get("earliest_documented_year")
        if y1 is not None and int(y1) > 1860:
            stats["dropped_post_1860"] += 1
            continue

        nm = (item.get("name") or "").strip()
        m_en = re.match(r"^en\s+(\d{1,2})$", nm, flags=re.I)
        if m_en:
            item["alternate_names"].append(nm)
            item["name"] = f"No. {m_en.group(1)}"

        kept.append(item)

    # Step 3: Same-county umbrella-district deduplication
    by_tp_fold: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for item in kept:
        tp = county_to_pcode.get((item.get("county") or "Unknown").strip(), "GY-BG")
        fk = dutch_fold(item.get("name") or "")
        # Distinguish numbered lots by lot number so No. 17 != empty string
        lots = extract_explicit_lot_nums(item.get("name") or "")
        key = fk if fk else (f"lot_{lots[0]}" if lots else "")
        by_tp_fold[(tp, key)].append(item)

    deduped: list[dict[str, Any]] = []
    for (tp, key), group in by_tp_fold.items():
        if not key or tp == "GY-BG" or len(group) == 1:
            deduped.extend(group)
            continue

        # Sort so specific districts & earlier/richer records come first as primary targets
        group.sort(
            key=lambda it: (
                (it.get("district") or "").strip().lower() in UMBRELLA_DISTRICTS,
                it.get("earliest_documented_year") or 9999,
                -len(it.get("sources") or []),
            )
        )
        survivors: list[dict[str, Any]] = []
        for cand in group:
            c_dist = (cand.get("district") or "").strip().lower()
            merged = False
            for surv in survivors:
                s_dist = (surv.get("district") or "").strip().lower()
                same_dist = c_dist == s_dist
                one_umbrella = c_dist in UMBRELLA_DISTRICTS or s_dist in UMBRELLA_DISTRICTS
                verified_pair = (tp, key) in VERIFIED_MERGE_PAIRS
                # Also merge New Amsterdam/Berbice River <-> Canje Creek or Essequibo River & Islands <-> Leguan/Wakenaam/Hog
                parent_child = (
                    ("essequibo river" in s_dist and any(x in c_dist for x in ("wakenaam", "leguan", "hog")))
                    or ("essequibo river" in c_dist and any(x in s_dist for x in ("wakenaam", "leguan", "hog")))
                    or ("new amsterdam" in s_dist and "canje" in c_dist)
                    or ("new amsterdam" in c_dist and "canje" in s_dist)
                )
                if same_dist or one_umbrella or verified_pair or parent_child:
                    _merge_raw_item(surv, cand)
                    stats["merged_umbrella_dupes"] += 1
                    merged = True
                    break
            if not merged:
                survivors.append(cand)
        deduped.extend(survivors)

    # Step 4: Merge unambiguous GY-BG (Unknown county) spelling variants into real county estates
    known_items = [it for it in deduped if county_to_pcode.get((it.get("county") or "Unknown").strip(), "GY-BG") != "GY-BG"]
    unknown_items = [it for it in deduped if county_to_pcode.get((it.get("county") or "Unknown").strip(), "GY-BG") == "GY-BG"]

    known_by_fold: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for it in known_items:
        fk = dutch_fold(it.get("name") or "")
        if len(fk) >= 4:
            known_by_fold[fk].append(it)
    known_keys = list(known_by_fold.keys())

    # Explicit verified 1804-1815 Dutch/EDG phonetic variants from GY-BG audit
    explicit_gybg_map = {
        "batzelors alventuur": "bachelors adventure",
        "bel are": "bel air",
        "bellair": "bel air",
        "amelias wart": "amelias ward",
        "amelies ward": "amelias ward",
        "beausojour": "beausejour",
        "bistendigheld": "bestendigheid",
        "bladenhall": "bladen hall",
        "calcedonien": "caledonia",
        "calladonia": "caledonia",
        "annanda": "annandale",
        "chairmond": "clairmont",
        "cragg": "craig",
        "cregg": "craig",
        "groote diamond": "great diamond",
        "dockfour": "dochfour",
        "duck four": "dochfour",
        "dorneaage": "doornhaag",
        "dornhaagen": "doornhaag",
        "eendract": "eendragt",
        "eendrage": "eendragt",
        "fielicite": "felicity",
        "fowles": "foulis",
        "fowlis": "foulis",
        "hoff anrick": "hoff aurich",
        "klyne parys": "klein parys",
        "mocca": "mocha",
        "mokha": "mocha",
        "mokka": "mocha",
        "noitgodacht": "nooitgedacht",
        "nooitgedagt": "nooitgedacht",
        "ruymveld": "ruimveld",
        "schom oord": "schoon ord",
        "schoonvard": "schoon ord",
        "uitkmost": "uitkomst",
        "uitvluk": "uitvlugt",
        "uytvlugt": "uitvlugt",
        "groot kleine uitvlught": "uitvlugt",
        "vigelence": "vigilance",
        "vreedstyne": "vreedestein",
        "zeelandia zzeelldd eenn rruusstt": "zeelandia",
        "klin pouderoytn": "pouderoyen",
    }

    remaining_unknown: list[dict[str, Any]] = []
    for u in unknown_items:
        fk = dutch_fold(u.get("name") or "")
        fk_mapped = explicit_gybg_map.get(fk, fk)
        target: dict[str, Any] | None = None

        if len(fk_mapped) >= 4:
            exact = known_by_fold.get(fk_mapped, [])
            if len(exact) == 1:
                target = exact[0]
            elif len(exact) > 1 and fk in explicit_gybg_map:
                # 1804-1807 EDG records cover Demerara & Essequibo (not Berbice); prefer single Demerara/Essequibo match
                dem = [e for e in exact if (e.get("county") or "").strip() == "Demerara"]
                if len(dem) == 1:
                    target = dem[0]
                else:
                    de = [e for e in exact if (e.get("county") or "").strip() in {"Demerara", "Essequibo"}]
                    if len(de) == 1:
                        target = de[0]
            elif not exact and known_keys:
                res = process.extractOne(fk_mapped, known_keys, scorer=fuzz.ratio)
                if res and res[1] >= 90:
                    cands = known_by_fold[res[0]]
                    if len(cands) == 1:
                        target = cands[0]

        if target is not None:
            _merge_raw_item(target, u)
            stats["merged_gybg_variants"] += 1
        else:
            remaining_unknown.append(u)

    return known_items + remaining_unknown, stats


def district_aware_match_pool(
    name: str,
    alt_names: list[str],
    tp: str,
    district: str | None,
    pool_map: dict[str, list[dict[str, Any]]],
    min_score: int = 84,
    allow_lot_numbers: bool = False,
) -> tuple[dict[str, Any] | None, int]:
    """
    District-aware, Dutch-folded matcher across Tier 1 polygons or Tier 2 gazetteer.
    Prefers exact/high-confidence matches inside the estate's documented district box,
    preventing same-county homonyms in different districts from collapsing onto one point.
    """
    if tp in ("GY-DEM", "GY-ESS", "GY-BER"):
        pool = list(pool_map.get(tp, []))
        # Historically, East Bank Essequibo (Parika..Ruby..Good Hope, lon -58.48..-58.33)
        # appeared in Demerara Gazette returns while sitting west of Boerasirie Creek in GY-ESS
        dl = (district or "").lower()
        if tp == "GY-DEM" and (
            "west coast" in dl or "1813/1815" in dl or "1818-1819" in dl or not dl
        ):
            ebe_border = [
                it
                for it in pool_map.get("GY-ESS", [])
                if -58.48 <= it["lon"] <= -58.33 and 6.75 <= it["lat"] <= 6.92
            ]
            pool.extend(ebe_border)
    else:
        # Unknown county (GY-BG): accept ONLY if exact Dutch-folded name occurs in a single county
        all_names = [name] + list(alt_names)
        for nm in all_names:
            for cand_s in split_name_candidates(nm):
                fk = dutch_fold(cand_s)
                if len(fk) < 4:
                    continue
                hits = [
                    it
                    for sub_tp, sub in pool_map.items()
                    if sub_tp != "GY-BG"
                    for it in sub
                    if not it.get("is_stream") and it.get("fold_key") == fk
                ]
                counties = {h["territory_pcode"] for h in hits}
                if len(counties) == 1:
                    return hits[0], 100
        return None, 0

    if not pool:
        return None, 0

    dbox = get_district_box(district)
    is_creek_estate = bool(re.search(r"\b(?:creek|crk)\b", name or "", flags=re.I))

    def filter_pool(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [it for it in items if is_creek_estate or not it.get("is_stream")]

    active_pool = filter_pool(pool)
    in_dist_pool = [it for it in active_pool if point_in_box(it["lon"], it["lat"], dbox)] if dbox else []

    # Build ordered list of folded query keys (primary full name first, then stripped/split, then alts)
    primary_cands = split_name_candidates(name)
    alt_cands: list[str] = []
    for a in alt_names:
        alt_cands.extend(split_name_candidates(a))

    primary_fks = list(dict.fromkeys(dutch_fold(s) for s in primary_cands if len(dutch_fold(s)) >= 3))
    alt_fks = list(dict.fromkeys(dutch_fold(s) for s in alt_cands if len(dutch_fold(s)) >= 3))

    # 1. Exact folded match inside documented district box (highest priority!)
    if in_dist_pool:
        for fk in primary_fks + alt_fks:
            for it in in_dist_pool:
                if it.get("fold_key") == fk:
                    return it, 100

    # 2. Exact folded match anywhere in same county
    for fk in primary_fks:
        hits = [it for it in active_pool if it.get("fold_key") == fk]
        if hits:
            if dbox:
                # Pick closest to district center if outside slightly
                cx = (dbox[0] + dbox[2]) / 2
                cy = (dbox[1] + dbox[3]) / 2
                hits.sort(key=lambda h: (h["lon"] - cx) ** 2 + (h["lat"] - cy) ** 2)
            return hits[0], 100

    # 3. Sub-coast-constrained lot-number match (ONLY when enabled, e.g. Tier 1 1949 Coastal_Villages)
    if allow_lot_numbers:
        lots = extract_explicit_lot_nums(name)
        subcoasts = infer_subcoast_from_district(district, tp)
        if lots and subcoasts:
            for ln in lots:
                lot_hits = [
                    it
                    for it in active_pool
                    if ln in (it.get("lot_nums") or ())
                    and it.get("subcoast") in subcoasts
                ]
                if lot_hits:
                    if dbox:
                        cx = (dbox[0] + dbox[2]) / 2
                        cy = (dbox[1] + dbox[3]) / 2
                        lot_hits.sort(key=lambda h: (h["lon"] - cx) ** 2 + (h["lat"] - cy) ** 2)
                    return lot_hits[0], 94

    # 4. Exact folded match on alternate names in same county
    for fk in alt_fks:
        hits = [it for it in active_pool if it.get("fold_key") == fk]
        if hits:
            if dbox:
                cx = (dbox[0] + dbox[2]) / 2
                cy = (dbox[1] + dbox[3]) / 2
                hits.sort(key=lambda h: (h["lon"] - cx) ** 2 + (h["lat"] - cy) ** 2)
            return hits[0], 96

    # 5. High-confidence fuzzy match inside district first, then county-wide
    for search_pool in ([in_dist_pool, active_pool] if in_dist_pool else [active_pool]):
        if not search_pool or not primary_fks:
            continue
        qkey = primary_fks[0]
        if len(qkey) < 4:
            continue
        choices = [it.get("fold_key", "") for it in search_pool]
        res = process.extractOne(qkey, choices, scorer=fuzz.token_set_ratio)
        if not res:
            continue
        mkey, score, idx = res
        strict = fuzz.ratio(qkey, mkey)
        blended = int(round(0.60 * score + 0.40 * strict))
        if (
            score >= min_score
            and strict >= max(78, min_score - 4)
            and blended >= min_score
            and abs(len(qkey) - len(mkey)) <= max(4, int(len(qkey) * 0.4))
        ):
            return search_pool[idx], blended

    return None, 0


def _haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def _parse_derg_chart_sequences(path: Path) -> list[tuple[str, list[str]]]:
    if not path.exists():
        return []
    html = path.read_text(encoding="utf-8", errors="ignore")
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.I | re.S)
    sections: list[tuple[str, list[str]]] = []
    cur_sec = "Coast"
    cur_list: list[str] = []
    for row in rows:
        tds = re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, flags=re.I | re.S)
        if not tds:
            continue
        c0 = " ".join(re.sub(r"<[^>]+>", " ", tds[0]).split())
        c0 = c0.replace("&amp;", "&").replace("&#39;", "'").replace("&nbsp;", " ").strip()
        if (
            not c0
            or c0.lower() in {"names of plantations.", "demerary.", "essequebo.", "total", "totals"}
            or "royal gazette" in c0.lower()
            or "created:" in c0.lower()
        ):
            continue
        is_header = (
            len(tds) == 1
            or (
                re.match(
                    r"^(?:In |On |West |East |Canal |River |Coast |Arabian |Mahaica|Mahaicony|Leguan|Wakenaam|Wackenham|Hog |Tiger )",
                    c0,
                    re.I,
                )
                and not any(re.search(r"\d", t) for t in tds[1:])
            )
        )
        if is_header:
            if cur_list:
                sections.append((cur_sec, cur_list))
                cur_list = []
            cur_sec = c0
            continue
        if not re.match(r"^[\d,\s\.\-]+$", c0) and len(c0) >= 3:
            cur_list.append(c0)
    if cur_list:
        sections.append((cur_sec, cur_list))
    return sections


def _parse_1794_berbice_sequences(path: Path) -> list[tuple[str, list[str]]]:
    if not path.exists():
        return []
    reader = PdfReader(str(path))
    full_txt = "\n".join((p.extract_text() or "") for p in reader.pages[7:])
    full_txt = full_txt.replace("\xad", "").replace("-\n", "").replace("‐", "-")
    flat = " ".join(full_txt.split())
    entries = re.findall(
        r"(?:Plantagie|De Grond|Houtgrond|Grond)\s+([A-Z0-9][^E]{2,85}?)(?=\s+Eigenaar|\s+Adminis|\s+Directeur|\s+Plantagie|\s+De Grond)",
        flat,
    )
    cleaned: list[str] = []
    for e in entries:
        e = e.replace("--", "-").strip(" ,;.")
        if e:
            cleaned.append(e)
    return [("1794 Berbice NAAMLIJST", cleaned)]


def interpolate_linear_order_sequences(
    estates_points: list[dict[str, Any]],
    county_buffers: dict[str, Any],
) -> int:
    """
    Georeference remaining unlocated estates strictly bracketed between two located
    adjacent neighbors (distance <= 15 km, <= 3 consecutive unlocated slots) in the
    three primary geographic plantation sequences (1815 Demerara, 1815 Essequibo,
    1794 Berbice). Tags every result honestly as `estimated_linear_order`.
    """
    sequences: list[tuple[str, str, str, list[str]]] = []
    for sec, names in _parse_derg_chart_sequences(RAW_ARCHIVE_DIR / "edg_181504derg-chart.html"):
        sequences.append(("GY-DEM", "1815 Demerary Royal Gazette chart", sec, names))
    for sec, names in _parse_derg_chart_sequences(RAW_ARCHIVE_DIR / "edg_181504derg-chart2.html"):
        sequences.append(("GY-ESS", "1815 Essequebo Royal Gazette chart", sec, names))
    for sec, names in _parse_1794_berbice_sequences(RAW_ARCHIVE_DIR / "gbggs_BerbiceColonists1794.pdf"):
        sequences.append(("GY-BER", "1794 Berbice Colonists NAAMLIJST", sec, names))

    # Build county lookup from folded names (including split components & alt_names) to estate features
    by_tp_fk: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for feat in estates_points:
        p = feat["properties"]
        tp = p["territory_pcode"]
        all_n = [p["name"]] + list(p.get("alt_names") or [])
        if p.get("village_name"):
            all_n.append(p["village_name"])
        for nm in all_n:
            for c in split_name_candidates(nm):
                fk = dutch_fold(c)
                if len(fk) >= 3:
                    if feat not in by_tp_fk[(tp, fk)]:
                        by_tp_fk[(tp, fk)].append(feat)
            for ln in extract_explicit_lot_nums(nm):
                lkey = f"__lot_{ln}"
                if feat not in by_tp_fk[(tp, lkey)]:
                    by_tp_fk[(tp, lkey)].append(feat)

    def resolve_row(tp: str, raw_name: str) -> dict[str, Any] | None:
        for c in split_name_candidates(raw_name):
            fk = dutch_fold(c)
            if len(fk) >= 3:
                hits = by_tp_fk.get((tp, fk), [])
                if len(hits) == 1:
                    return hits[0]
                if len(hits) > 1:
                    # Prefer located anchor if disambiguating, or first match
                    loc = [h for h in hits if h["geometry"] is not None]
                    return loc[0] if len(loc) == 1 else hits[0]
        lots = extract_explicit_lot_nums(raw_name)
        if lots and tp == "GY-BER":
            hits = by_tp_fk.get((tp, f"__lot_{lots[0]}"), [])
            wcb_hits = [h for h in hits if "west coast" in (h["properties"].get("district") or "").lower()]
            if wcb_hits:
                return wcb_hits[0]
        return None

    interpolated = 0
    for tp, src_label, sec_name, names in sequences:
        resolved = [resolve_row(tp, nm) for nm in names]
        n = len(resolved)
        i = 0
        while i < n:
            feat = resolved[i]
            if feat is None or feat["geometry"] is not None:
                i += 1
                continue
            # Find run of consecutive unlocated slots [i .. j-1]
            j = i
            while j < n and resolved[j] is not None and resolved[j]["geometry"] is None:
                j += 1
            run_len = j - i
            prev_f = resolved[i - 1] if i > 0 else None
            next_f = resolved[j] if j < n else None
            if (
                1 <= run_len <= 3
                and prev_f is not None
                and next_f is not None
                and prev_f["geometry"] is not None
                and next_f["geometry"] is not None
            ):
                lon1, lat1 = prev_f["geometry"]["coordinates"]
                lon2, lat2 = next_f["geometry"]["coordinates"]
                dist_km = _haversine_km(lon1, lat1, lon2, lat2)
                if 0.03 <= dist_km <= 15.0:
                    c_buf = county_buffers.get(tp)
                    for step, idx in enumerate(range(i, j), start=1):
                        target_f = resolved[idx]
                        if target_f is None or target_f["geometry"] is not None:
                            continue
                        frac = step / (run_len + 1)
                        mlon = round(lon1 + (lon2 - lon1) * frac, 5)
                        mlat = round(lat1 + (lat2 - lat1) * frac, 5)
                        if c_buf is not None and not c_buf.contains(Point(mlon, mlat)):
                            continue
                        target_f["geometry"] = {"type": "Point", "coordinates": [mlon, mlat]}
                        ep = target_f["properties"]
                        ep["geocode_confidence"] = "estimated_linear_order"
                        note = (
                            f"Linear sequence ({src_label}): between "
                            f"{prev_f['properties']['name']} and {next_f['properties']['name']}"
                        )
                        if ep.get("enslaved_count_notes"):
                            if "Linear sequence" not in ep["enslaved_count_notes"]:
                                ep["enslaved_count_notes"] = f"{ep['enslaved_count_notes']} · {note}"
                        else:
                            ep["enslaved_count_notes"] = note
                        interpolated += 1
            i = j + 1

    return interpolated
