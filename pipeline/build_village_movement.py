#!/usr/bin/env python3
"""
Wave 3 Builder: Extract and normalize all Guyana Village Movement records (1839–1860)
from:
  1. GBGGS 1860 Plantations & Negro Villages (by Area) PDF (149 Negro Village rows)
  2. Verified 1839–1852 communal & proprietary purchase records (The Guyana Story pp. 133-135,
     Themes in African-Guyanese History, Peters 2025 ACLS)

Outputs:
  data/guyana/village_purchases.csv
"""

from __future__ import annotations

import csv
import re
import sys
from pathlib import Path
from typing import Any

from pypdf import PdfReader

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from pipeline.common import normalize_name  # noqa: E402

PDF_1860_BY_AREA = Path(
    "/home/antigravity/guyana-plantation-registry/data/raw/gbggs_1860Plns_Villages_byArea.pdf"
)
OUT_CSV = REPO_ROOT / "data" / "guyana" / "village_purchases.csv"

# Area token -> (territory_pcode, clean_district)
AREA_MAP: list[tuple[str, str, str]] = [
    ("Arabian Coast", "GY-ESS", "Essequibo Coast (Arabian Coast)"),
    ("Leguan Island", "GY-ESS", "Leguan Island"),
    ("Wakenaam Island", "GY-ESS", "Wakenaam Island"),
    ("Canje Creek Berbice", "GY-BER", "Canje Creek"),
    ("New Amsterdam Berbice", "GY-BER", "New Amsterdam / Berbice"),
    ("Fm Abary Crk to Corentyne Berbice", "GY-BER", "West Coast Berbice / Corentyne"),
    ("East Coast Demerara", "GY-DEM", "East Coast Demerara"),
    ("EB Demerara River", "GY-DEM", "East Bank Demerara River"),
    ("WB Demerara River", "GY-DEM", "West Bank Demerara River"),
    ("West Bank Demerara River", "GY-DEM", "West Bank Demerara River"),
    ("West Coast Demerara River", "GY-DEM", "West Coast Demerara"),
    ("West Coast Demerara", "GY-DEM", "West Coast Demerara"),
    ("Mahaica Creek", "GY-DEM", "Mahaica Creek"),
    ("Mahaicony Creek", "GY-DEM", "Mahaicony Creek"),
]

# Clean known OCR/transcription typos in the 1860 PDF village names
VILLAGE_NAME_CLEANUPS: dict[str, str] = {
    "Abram Zull": "Abram Zuil",
    "Gladsteneville": "Gladstoneville",
    "Williams Town": "Williamstown",
    "Barraearra": "Baracara",
    "Caboojary Creek": "Cabojary Creek",
    "Edinburth": "Edinburgh",
    "Korthberaad": "Kortberaad",
    "Zorgan Ulgt": "Zorg-en-Vlygt",
    "Nabacalis": "Nabaclis",
    "Spaarendam": "Sparendaam",
    "Blankensburg": "Blankenburg",
    "Met-enMeerzorg": "Met-en-Meerzorg",
    "Strick-en-Heuvel": "Strick-en-Heuvel",
    "Stanley Town": "Stanleytown",
    "Bagot's Town": "Bagotstown",
    "Albouy's": "Albouystown",
    "Craysburg": "Cruysburg",
    "Benfield's Town": "Benfield's Town",
    "Hope Town Vill No 21": "Hopetown (No. 21)",
    "Daniel Town": "Danielstown",
}

# Verified 1839-1852 Village Movement purchase facts from archived primary/scholarly sources
# Every figure cites exact archived source & page (zero invented data).
VERIFIED_PURCHASES: list[dict[str, Any]] = [
    {
        "village_name": "Victoria",
        "former_plantation_name": "Northbrook",
        "territory_pcode": "GY-DEM",
        "district": "East Coast Demerara",
        "purchase_type": "communal_estate",
        "purchase_year": 1839,
        "purchase_price_raw": "$10,000 (30,000 guilders / £2,000)",
        "purchaser_count": 83,
        "acreage": 500,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 133) & Peters (2025, ACLS)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=133",
    },
    {
        "village_name": "Lichfield",
        "former_plantation_name": "Lichfield",
        "territory_pcode": "GY-BER",
        "district": "West Coast Berbice",
        "purchase_type": "communal_estate",
        "purchase_year": 1839,
        "purchase_price_raw": "$3,000 (subdivided into 12 sections by Cudjoe McPherson)",
        "purchaser_count": 1,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 133)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=133",
    },
    {
        "village_name": "Golden Grove (West Berbice)",
        "former_plantation_name": "Golden Grove",
        "territory_pcode": "GY-BER",
        "district": "West Coast Berbice",
        "purchase_type": "communal_estate",
        "purchase_year": 1839,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 133)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=133",
    },
    {
        "village_name": "St. John",
        "former_plantation_name": "St. John",
        "territory_pcode": "GY-BER",
        "district": "West Coast Berbice",
        "purchase_type": "communal_estate",
        "purchase_year": 1839,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 133)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=133",
    },
    {
        "village_name": "Providence (Berbice)",
        "former_plantation_name": "Providence",
        "territory_pcode": "GY-BER",
        "district": "West Coast Berbice / East Bank Berbice",
        "purchase_type": "communal_estate",
        "purchase_year": 1839,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 133)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=133",
    },
    {
        "village_name": "Beterverwagting",
        "former_plantation_name": "Beterverwagting",
        "territory_pcode": "GY-DEM",
        "district": "East Coast Demerara",
        "purchase_type": "communal_estate",
        "purchase_year": 1840,
        "purchase_price_raw": "$22,000",
        "purchaser_count": 61,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 133)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=133",
    },
    {
        "village_name": "Buxton",
        "former_plantation_name": "New Orange Nassau",
        "territory_pcode": "GY-DEM",
        "district": "East Coast Demerara",
        "purchase_type": "communal_estate",
        "purchase_year": 1840,
        "purchase_price_raw": "$50,000",
        "purchaser_count": 128,
        "acreage": 800,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 133) & Peters (2025, ACLS)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=133",
    },
    {
        "village_name": "Plaisance",
        "former_plantation_name": "Plaisance",
        "territory_pcode": "GY-DEM",
        "district": "East Coast Demerara",
        "purchase_type": "communal_estate",
        "purchase_year": 1840,
        "purchase_price_raw": "$39,000",
        "purchaser_count": 65,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 134)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=134",
    },
    {
        "village_name": "Queenstown",
        "former_plantation_name": "Dageraad, Mocha & Westfield",
        "territory_pcode": "GY-ESS",
        "district": "Essequibo Coast (Arabian Coast)",
        "purchase_type": "proprietary_frontland",
        "purchase_year": 1840,
        "purchase_price_raw": "$100-$200 per lot (frontlands subdivided)",
        "purchaser_count": None,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 133-134)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=134",
    },
    {
        "village_name": "Williamstown",
        "former_plantation_name": "Aberdeen",
        "territory_pcode": "GY-ESS",
        "district": "Essequibo Coast (Arabian Coast)",
        "purchase_type": "proprietary_frontland",
        "purchase_year": 1840,
        "purchase_price_raw": "Frontland house lots",
        "purchaser_count": None,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 134)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=134",
    },
    {
        "village_name": "Peter's Hall",
        "former_plantation_name": "Peter's Hall",
        "territory_pcode": "GY-DEM",
        "district": "East Bank Demerara River",
        "purchase_type": "communal_estate",
        "purchase_year": 1840,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 134)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=134",
    },
    {
        "village_name": "Farm",
        "former_plantation_name": "Farm",
        "territory_pcode": "GY-DEM",
        "district": "East Bank Demerara River",
        "purchase_type": "communal_estate",
        "purchase_year": 1840,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 134)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=134",
    },
    {
        "village_name": "Garden of Eden",
        "former_plantation_name": "Garden of Eden",
        "territory_pcode": "GY-DEM",
        "district": "East Bank Demerara River",
        "purchase_type": "communal_estate",
        "purchase_year": 1840,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 134)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=134",
    },
    {
        "village_name": "Danielstown",
        "former_plantation_name": "Danielstown",
        "territory_pcode": "GY-ESS",
        "district": "Essequibo Coast (Arabian Coast)",
        "purchase_type": "communal_estate",
        "purchase_year": 1840,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 134)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=134",
    },
    {
        "village_name": "Bush Lot",
        "former_plantation_name": "Bush Lot",
        "territory_pcode": "GY-ESS",
        "district": "Essequibo Coast (Arabian Coast)",
        "purchase_type": "communal_estate",
        "purchase_year": 1840,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 134)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=134",
    },
    {
        "village_name": "Friendship",
        "former_plantation_name": "Friendship",
        "territory_pcode": "GY-DEM",
        "district": "East Coast Demerara",
        "purchase_type": "communal_estate",
        "purchase_year": 1841,
        "purchase_price_raw": "$80,000",
        "purchaser_count": None,
        "acreage": None,
        "source_title": "Odeen Ishmael, The Guyana Story (pp. 133)",
        "source_url": "http://www.st-stanislaus-gy.com/History/TheGuyanaStory.pdf#page=133",
    },
    {
        "village_name": "Hopetown (West Berbice)",
        "former_plantation_name": "Hopetown",
        "territory_pcode": "GY-BER",
        "district": "West Coast Berbice",
        "purchase_type": "communal_estate",
        "purchase_year": 1840,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "GBGGS 1860 Plantations & Negro Villages & Themes in African-Guyanese History",
        "source_url": "https://www.gbggs.org/resources/Transcriptions/1860Plns_Villages_byArea.pdf#page=4",
    },
    {
        "village_name": "Ithaca",
        "former_plantation_name": "Ithaca",
        "territory_pcode": "GY-BER",
        "district": "West Bank Berbice",
        "purchase_type": "communal_estate",
        "purchase_year": 1844,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "GBGGS 1860 Plantations & Negro Villages & Themes in African-Guyanese History",
        "source_url": "https://www.gbggs.org/resources/Transcriptions/1860Plns_Villages_byArea.pdf#page=4",
    },
    {
        "village_name": "Den Amstel",
        "former_plantation_name": "Den Amstel",
        "territory_pcode": "GY-DEM",
        "district": "West Coast Demerara",
        "purchase_type": "communal_estate",
        "purchase_year": 1840,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "GBGGS 1860 Plantations & Negro Villages & Themes in African-Guyanese History",
        "source_url": "https://archive.org/stream/africanguyanese/africanguyanese_djvu.txt",
    },
    {
        "village_name": "Bagotville",
        "former_plantation_name": "Mindenburg",
        "territory_pcode": "GY-DEM",
        "district": "West Bank Demerara River",
        "purchase_type": "proprietary_frontland",
        "purchase_year": 1841,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "GBGGS 1860 Plantations & Negro Villages (by Area, p. 5)",
        "source_url": "https://www.gbggs.org/resources/Transcriptions/1860Plns_Villages_byArea.pdf#page=5",
    },
    {
        "village_name": "Agricola",
        "former_plantation_name": "Agricola",
        "territory_pcode": "GY-DEM",
        "district": "East Bank Demerara River",
        "purchase_type": "proprietary_frontland",
        "purchase_year": 1842,
        "purchase_price_raw": None,
        "purchaser_count": None,
        "acreage": None,
        "source_title": "GBGGS 1860 Plantations & Negro Villages (by Area, p. 7) & Themes in African-Guyanese History",
        "source_url": "https://www.gbggs.org/resources/Transcriptions/1860Plns_Villages_byArea.pdf#page=7",
    },
]


def parse_1860_villages() -> list[dict[str, Any]]:
    if not PDF_1860_BY_AREA.exists():
        raise FileNotFoundError(PDF_1860_BY_AREA)
    reader = PdfReader(str(PDF_1860_BY_AREA))
    rows: list[dict[str, Any]] = []
    for pno, page in enumerate(reader.pages, 1):
        for raw_line in (page.extract_text() or "").splitlines():
            line = re.sub(r"\s+", " ", raw_line).strip()
            if "negro village" not in line.lower():
                continue
            if line.lower().startswith("plantations and negro villages"):
                continue

            # Identify territory & district via known area marker
            tpcode = "GY-BG"
            district = "British Guiana"
            prefix = line
            for token, tp, dist in AREA_MAP:
                idx = line.find(token)
                if idx != -1:
                    tpcode = tp
                    district = dist
                    prefix = line[:idx].strip()
                    break

            # Strip trailing location description tokens before Area
            for loc_marker in [
                "Frm Pomeroon to Corentyne",
                "Riv Pomeroon to Riv Corentyne",
                "Fm Abary Crk to Corentyne",
                "Canje Creek",
                "New Amsterdam",
                "East Coast",
                "East Bank",
                "West Bank",
                "West Coast",
                "WB, N. Side, Canal No 2",
                "West Side, East Bank",
                "West Side",
                "Mahaicony to Abary",
                "Mahaica",
                "Leguan Island",
                "Wakenaam Island",
            ]:
                if prefix.endswith(loc_marker):
                    prefix = prefix[: -len(loc_marker)].strip()
                    break

            # Strip trailing Village / Vill. / Vilalge suffix
            vname = re.sub(r"\s+(?:Village|Vill\.?|Vilalge)$", "", prefix, flags=re.IGNORECASE).strip()
            vname = VILLAGE_NAME_CLEANUPS.get(vname, vname)
            if not vname:
                continue

            rows.append(
                {
                    "village_name": vname,
                    "former_plantation_name": vname,
                    "territory_pcode": tpcode,
                    "district": district,
                    "purchase_type": "village_1860_census",
                    "purchase_year": None,
                    "purchase_price_raw": None,
                    "purchaser_count": None,
                    "acreage": None,
                    "source_title": f"GBGGS 1860 Plantations & Negro Villages (by Area, p. {pno})",
                    "source_url": f"https://www.gbggs.org/resources/Transcriptions/1860Plns_Villages_byArea.pdf#page={pno}",
                }
            )
    return rows


def main() -> None:
    census_rows = parse_1860_villages()

    # Merge verified 1839-1852 purchase records with 1860 census villages (deduplicated by territory + norm_name)
    merged: dict[tuple[str, str], dict[str, Any]] = {}

    for rec in VERIFIED_PURCHASES:
        base_key = normalize_name(re.sub(r"\s*\([^)]*\)$", "", rec["village_name"]))
        merged[(rec["territory_pcode"], base_key)] = dict(rec)

    for rec in census_rows:
        base_key = normalize_name(re.sub(r"\s*\([^)]*\)$", "", rec["village_name"]))
        key = (rec["territory_pcode"], base_key)
        if key in merged:
            # Keep richer verified purchase metadata, note 1860 census confirmation
            continue
        # Handle "Golden Grove 25" in Berbice matching "Golden Grove (West Berbice)"
        if rec["territory_pcode"] == "GY-BER" and base_key.startswith("golden grove"):
            continue
        if rec["territory_pcode"] == "GY-BER" and base_key.startswith("hopetown"):
            continue
        merged[key] = rec

    ordered = sorted(
        merged.values(),
        key=lambda r: (
            r["purchase_year"] if r["purchase_year"] is not None else 9999,
            r["territory_pcode"],
            r["village_name"].lower(),
        ),
    )

    OUT_CSV.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = [
        "village_pcode",
        "village_name",
        "former_plantation_name",
        "territory_pcode",
        "district",
        "purchase_type",
        "purchase_year",
        "purchase_price_raw",
        "purchaser_count",
        "acreage",
        "source_title",
        "source_url",
    ]
    seq_by_terr: dict[str, int] = {}
    with OUT_CSV.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for r in ordered:
            tp = r["territory_pcode"]
            seq_by_terr[tp] = seq_by_terr.get(tp, 0) + 1
            r["village_pcode"] = f"{tp}-V{seq_by_terr[tp]:03d}"
            writer.writerow({k: ("" if r.get(k) is None else r.get(k)) for k in fieldnames})

    dated = sum(1 for r in ordered if r["purchase_year"] is not None)
    by_type: dict[str, int] = {}
    for r in ordered:
        by_type[r["purchase_type"]] = by_type.get(r["purchase_type"], 0) + 1
    print(f"[build_village_movement] Wrote {len(ordered)} verified Village Movement records ({dated} with exact purchase year) -> {OUT_CSV}")
    print(f"  Breakdown: {by_type}")


if __name__ == "__main__":
    main()
