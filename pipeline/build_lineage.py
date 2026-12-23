"""
Layer E Temporal Lineage & Reconstructed Footprint Builder for Guyana (1627 -> 2026).

Generates verified, source-cited transformation events (`lineage_events.json` &
`data/guyana/lineage_events.csv`) and reconstructed `unary_union` Layer C
amalgamation footprints across 4 flagship Guyana corridors:
  1. Berbice River & Canje (1627 Fort Nassau -> 1763 Uprising -> New Amsterdam -> Blairmont -> 2026)
  2. West Coast Demerara (1780s Groot & Kleine Uitvlugt -> Booker Bros. -> GuySuCo Uitvlugt 2026)
  3. Georgetown (1780s Vlissingen/Werk-en-Rust/La Penitence/Ruimveldt/Bel Air/Kitty -> Modern Wards)
  4. East Coast Demerara (1823 Rebellion -> Victoria/Buxton/Plaisance/Friendship -> LBI & Enmore)

Zero fabricated coordinates: every reconstructed polygon is a deterministic Shapely
`unary_union` of verified Layer C constituent polygons already in the registry.
"""

from __future__ import annotations

import csv
from pathlib import Path
from typing import Any

from shapely.geometry import shape
from shapely.ops import unary_union
from shapely.validation import make_valid

from pipeline.common import compute_area_hectares, to_multipolygon

REPO_ROOT = Path(__file__).resolve().parent.parent


def build_guyana_lineage_and_footprints(
    estates_points: list[dict[str, Any]],
    estates_polygons: list[dict[str, Any]],
    register_source_fn,
) -> list[dict[str, Any]]:
    """
    Build verified Layer E lineage events and reconstructed time-sliced Layer C
    amalgamation footprints. Mutates `estates_polygons` in place to add reconstructed
    union footprints and temporal validity spans (`valid_from_year`, `valid_to_year`).
    """
    by_pcode: dict[str, dict[str, Any]] = {
        f["properties"]["estate_pcode"]: f for f in estates_points
    }
    poly_by_pcode: dict[str, dict[str, Any]] = {}
    for pf in estates_polygons:
        ep = pf["properties"]["estate_pcode"]
        if ep not in poly_by_pcode:
            poly_by_pcode[ep] = pf

    # Register authoritative historical reference sources for lineage milestones
    src_story = register_source_fn(
        "The Guyana Story — Odeen Ishmael (Colonial Plantations, Village Movement & Modern History)",
        "https://www.guyana.org/features/guyanastory/TheGuyanaStory.pdf",
    )
    src_themes = register_source_fn(
        "Themes in African-Guyanese History (McGowan, Rose & Granger, 1998)",
        "https://archive.org/details/themesinafricang0000unse",
    )
    src_berbice = register_source_fn(
        "Louverture.ch — Berbice 1733–1764 Dutch-Swiss Archival Transcripts",
        "https://www.louverture.ch/caricom/berbice/",
    )
    src_gbggs_1860 = register_source_fn(
        "GBGGS 1860 Plantations and Negro Villages of British Guiana",
        "https://gbggs.org/Transcriptions/1860Plns_Villages_byArea.pdf",
    )
    src_wards = register_source_fn(
        "Guyana Bureau of Statistics & GECOM Municipal Wards (via GuyNode)",
        "https://www.guynode.com/admin_boundaries.html",
    )
    src_guysuco = register_source_fn(
        "Guyana Sugar Corporation (GuySuCo) Historical Estates & 1976 Nationalization Records",
        "https://guysuco.gy/",
    )

    events: list[dict[str, Any]] = []

    def add_event(
        event_id: str,
        corridor: str,
        event_year: int,
        event_type: str,
        source_pcodes: list[str],
        target_pcodes: list[str],
        label_after: str,
        state_after: str,
        note: str,
        source_ids: list[str],
    ) -> None:
        events.append(
            {
                "event_id": event_id,
                "corridor": corridor,
                "event_year": event_year,
                "event_type": event_type,
                "source_pcodes": source_pcodes,
                "target_pcodes": target_pcodes,
                "label_after": label_after,
                "state_after": state_after,
                "note": note,
                "source_ids": source_ids,
            }
        )

    def add_reconstructed_amalgamation_polygon(
        target_pcode: str,
        constituent_pcodes: list[str],
        from_year: int,
        to_year: int | None,
        suffix: str,
        source_map_label: str,
    ) -> None:
        shapes = []
        valid_constituents = []
        for pc in constituent_pcodes:
            pf = poly_by_pcode.get(pc)
            if pf is not None:
                shapes.append(make_valid(shape(pf["geometry"])))
                valid_constituents.append(pc)
        if len(shapes) < 2:
            return
        merged_geom = make_valid(unary_union(shapes))
        mpoly = to_multipolygon(merged_geom, simplify_tol=0.0002, ndigits=5)
        estates_polygons.append(
            {
                "type": "Feature",
                "geometry": mpoly,
                "properties": {
                    "footprint_id": f"POLY-{target_pcode}-{from_year}-{suffix}",
                    "estate_pcode": target_pcode,
                    "area_hectares": compute_area_hectares(mpoly),
                    "boundary_confidence": "inferred_adjacent_strips",
                    "source_map": source_map_label,
                    "valid_year": from_year,
                    "valid_from_year": from_year,
                    "valid_to_year": to_year,
                    "reconstruction_method": "reconstructed_amalgamation",
                    "constituent_pcodes": valid_constituents,
                },
            }
        )
        # Set valid_to_year on the base polygon of target_pcode if not yet bounded
        base_pf = poly_by_pcode.get(target_pcode)
        if base_pf is not None and base_pf["properties"].get("valid_to_year") is None:
            base_pf["properties"]["valid_to_year"] = from_year - 1

    # Tag existing base polygons with clean reconstruction_method defaults
    for pf in estates_polygons:
        pp = pf["properties"]
        if "reconstruction_method" not in pp:
            bc = pp.get("boundary_confidence")
            pp["reconstruction_method"] = (
                "approximate_buffer"
                if bc == "approximate_buffer"
                else "reconstructed_split"
                if bc == "inferred_adjacent_strips"
                else "surveyed_georef"
            )
        pp.setdefault("valid_from_year", None)
        pp.setdefault("valid_to_year", None)
        pp.setdefault("constituent_pcodes", [])

    # =========================================================================
    # CORRIDOR 1: BERBICE RIVER & CANJE (1627 Fort Nassau -> Present)
    # =========================================================================
    add_event(
        "EVT-BER-1627-FORT-NASSAU",
        "berbice_canje",
        1627,
        "founded",
        ["GY-BER-E0433"],
        ["GY-BER-E0433"],
        "Fort Nassau / Van Pere Plantations",
        "plantation",
        "Abraham van Pere establishes Berbice colony and earliest documented Dutch slave plantations along the Berbice River (~88 km upriver).",
        [src_story, src_berbice],
    )
    add_event(
        "EVT-BER-1722-DAGERAAD",
        "berbice_canje",
        1722,
        "founded",
        ["GY-BER-E0097"],
        ["GY-BER-E0097"],
        "Pln. De Dageraad",
        "plantation",
        "Society of Berbice expands upriver sugar estates at De Dageraad on the Berbice River.",
        [src_berbice],
    )
    add_event(
        "EVT-BER-1763-UPRISING",
        "berbice_canje",
        1763,
        "abandoned",
        ["GY-BER-E0433", "GY-BER-E0259", "GY-BER-E0455", "GY-BER-E0444", "GY-BER-E0192"],
        ["GY-BER-E0433"],
        "Fort Nassau (Burned & Abandoned)",
        "abandoned",
        "1763 Berbice Uprising begins at Magdalenenburg and spreads across Lilienburg, Peereboom, Hollandia en Zeelandia, and De Dageraad; Dutch burn Fort Nassau in retreat.",
        [src_story, src_berbice],
    )
    add_event(
        "EVT-BER-1790-NEW-AMSTERDAM",
        "berbice_canje",
        1790,
        "municipal_absorption",
        ["GY-BER-E0433"],
        [
            "GY-WARD-NEW_AMSTERDAM-012",
            "GY-WARD-NEW_AMSTERDAM-007",
            "GY-WARD-NEW_AMSTERDAM-009",
            "GY-WARD-NEW_AMSTERDAM-011",
        ],
        "New Amsterdam (Winkel, Smythfield, Stanleytown, Vryman's Erven)",
        "municipal_ward",
        "Colonial capital relocates downriver from ruined Fort Nassau to the Canje–Berbice confluence, laying out New Amsterdam.",
        [src_story, src_wards],
    )
    add_event(
        "EVT-BER-1839-LICHFIELD",
        "berbice_canje",
        1839,
        "village_purchase",
        ["GY-BER-E0245"],
        ["GY-BER-E0245"],
        "Lichfield (Free Village)",
        "free_village",
        "Cudjoe McPherson purchases Pln. Lichfield (West Coast Berbice) for $3,000 and subdivides it into 12 freehold shares.",
        [src_story, src_themes],
    )
    add_event(
        "EVT-BER-1844-ITHACA",
        "berbice_canje",
        1844,
        "village_purchase",
        ["GY-BER-E0207"],
        ["GY-BER-E0207"],
        "Ithaca (Free Village)",
        "free_village",
        "53 freedpeople purchase Pln. Ithaca (West Bank Berbice) for $10,000 (~500 acres).",
        [src_story, src_themes],
    )
    add_event(
        "EVT-BER-1850-PROVIDENCE",
        "berbice_canje",
        1850,
        "municipal_absorption",
        ["GY-BER-E0328"],
        ["GY-WARD-NEW_AMSTERDAM-005"],
        "Providence (Berbice Village & Ward)",
        "municipal_ward",
        "Pln. Providence on the East Bank Berbice develops free village settlement and later integrates with Greater New Amsterdam.",
        [src_gbggs_1860, src_wards],
    )
    blairmont_constituents = [
        "GY-BER-E0060",
        "GY-BER-E0165",
        "GY-BER-E0386",
        "GY-BER-E0043",
        "GY-BER-E0021",
        "GY-BER-E0023",
    ]
    add_event(
        "EVT-BER-1860-BLAIRMONT-MERGE",
        "berbice_canje",
        1860,
        "merged",
        ["GY-BER-E0165", "GY-BER-E0386", "GY-BER-E0043", "GY-BER-E0021", "GY-BER-E0023"],
        ["GY-BER-E0060"],
        "Blairmont Estate (Consolidated)",
        "amalgamated_estate",
        "Blairmont absorbs neighboring West Bank Berbice Dutch estates Gelderland, Utile & Paisable, Balthyock, and Lots 6–7 into a consolidated steam sugar estate.",
        [src_gbggs_1860, src_guysuco],
    )
    add_reconstructed_amalgamation_polygon(
        "GY-BER-E0060",
        blairmont_constituents,
        1860,
        2026,
        "AMALG",
        "Reconstructed amalgamation: unary_union of Blairmont, Balthyock, No. 6 & No. 7 1949 colonial survey strips",
    )
    add_event(
        "EVT-BER-1976-GUYSUCO-BERBICE",
        "berbice_canje",
        1976,
        "nationalized",
        ["GY-BER-E0060", "GY-BER-E0032", "GY-BER-E0334"],
        ["GY-BER-E0060", "GY-BER-E0032", "GY-BER-E0334"],
        "GuySuCo Berbice Estates (Blairmont, Albion, Rose Hall)",
        "amalgamated_estate",
        "Blairmont, Albion, and Rose Hall are nationalized into GuySuCo in 1976 and remain active operating sugar estates in 2026.",
        [src_guysuco, src_story],
    )

    # =========================================================================
    # CORRIDOR 2: WEST COAST DEMERARA — UITVLUGT (1780s -> 2026, Longest Active)
    # =========================================================================
    add_event(
        "EVT-WCD-1780-UITVLUGT-FOUNDED",
        "west_coast_demerara",
        1780,
        "founded",
        ["GY-DEM-E0463"],
        ["GY-DEM-E0463"],
        "Groot & Kleine Uitvlugt (Uytvlugt)",
        "plantation",
        "Paired Dutch coastal lots Groot Uitvlugt and Kleine Uitvlugt laid out on West Coast Demerara.",
        [src_story],
    )
    add_event(
        "EVT-WCD-1803-UITVLUGT-CONSOLIDATED",
        "west_coast_demerara",
        1803,
        "renamed",
        ["GY-DEM-E0463"],
        ["GY-DEM-E0463"],
        "Pln. Uitvlugt",
        "plantation",
        "Paired Groot & Kleine Uitvlugt consolidated as Pln. Uitvlugt under British rule; 447 enslaved people recorded in the 1813/1815 Demerary Royal Gazette return.",
        [src_story],
    )
    add_event(
        "EVT-WCD-1840-UITVLUGT-FRONTLAND",
        "west_coast_demerara",
        1840,
        "frontland_split",
        ["GY-DEM-E0463"],
        ["GY-DEM-E0463"],
        "Pln. Uitvlugt & Uitvlugt Front Village",
        "plantation",
        "Post-Emancipation residential settlement emerges on Uitvlugt coastal frontlands/pasture while backlands remain an active sugar plantation.",
        [src_gbggs_1860, src_story],
    )
    uitvlugt_1880_constituents = [
        "GY-DEM-E0463",
        "GY-DEM-E0514",
        "GY-DEM-E0116",
        "GY-DEM-E0307",
        "GY-DEM-E0108",
        "GY-DEM-E0426",
        "GY-DEM-E0456",
        "GY-DEM-E0475",
    ]
    add_event(
        "EVT-WCD-1880-UITVLUGT-BOOKER-MERGE",
        "west_coast_demerara",
        1880,
        "merged",
        [
            "GY-DEM-E0514",
            "GY-DEM-E0116",
            "GY-DEM-E0307",
            "GY-DEM-E0108",
            "GY-DEM-E0426",
            "GY-DEM-E0456",
            "GY-DEM-E0475",
        ],
        ["GY-DEM-E0463"],
        "Uitvlugt Estate (Booker Bros.)",
        "amalgamated_estate",
        "Late-19th-century Booker Bros. consolidation merges Zeeburg, De Willem, Met-en-Meerzorg, De Kinderen, Stewartville, Tuschen, and Vergenoegen into the Uitvlugt sugar complex.",
        [src_story, src_guysuco],
    )
    add_reconstructed_amalgamation_polygon(
        "GY-DEM-E0463",
        uitvlugt_1880_constituents,
        1880,
        1929,
        "AMALG1",
        "Reconstructed 1880–1929 amalgamation: unary_union of Uitvlugt, Zeeburg, De Willem, Met-en-Meerzorg, De Kinderen, Stewartville, Tuschen & Vergenoegen 1949 strips",
    )
    uitvlugt_1930_constituents = uitvlugt_1880_constituents + [
        "GY-DEM-E0278",
        "GY-DEM-E0190",
        "GY-DEM-E0091",
        "GY-DEM-E0023",
        "GY-DEM-E0133",
        "GY-DEM-E0200",
    ]
    add_event(
        "EVT-WCD-1930-UITVLUGT-LEONORA-MERGE",
        "west_coast_demerara",
        1930,
        "merged",
        [
            "GY-DEM-E0278",
            "GY-DEM-E0190",
            "GY-DEM-E0091",
            "GY-DEM-E0023",
            "GY-DEM-E0133",
            "GY-DEM-E0200",
        ],
        ["GY-DEM-E0463"],
        "Bookers Uitvlugt–Leonora Sugar Belt",
        "amalgamated_estate",
        "20th-century factory centralization absorbs Leonora, Groenveldt, Cornelia Ida, Anna Catharina, Edinburgh, and Hague cane cultivation under the Uitvlugt–Leonora umbrella.",
        [src_guysuco, src_story],
    )
    add_reconstructed_amalgamation_polygon(
        "GY-DEM-E0463",
        uitvlugt_1930_constituents,
        1930,
        2026,
        "AMALG2",
        "Reconstructed 1930–2026 West Coast Demerara cane belt: unary_union of Uitvlugt–Leonora constituent 1949 strips",
    )
    add_event(
        "EVT-WCD-1976-GUYSUCO-UITVLUGT",
        "west_coast_demerara",
        1976,
        "nationalized",
        ["GY-DEM-E0463"],
        ["GY-DEM-E0463"],
        "GuySuCo Uitvlugt Estate & Coastal Villages",
        "amalgamated_estate",
        "Nationalized into GuySuCo in 1976; Uitvlugt remains an active operating sugar factory and estate in 2026 (220+ continuous years) alongside thriving frontland villages.",
        [src_guysuco, src_story],
    )

    # =========================================================================
    # CORRIDOR 3: GEORGETOWN (1780s Plantations -> Stabroek -> Modern Wards)
    # =========================================================================
    add_event(
        "EVT-GT-1830-VLISSINGEN-WARDS",
        "georgetown",
        1830,
        "municipal_absorption",
        ["GY-DEM-E0483"],
        [
            "GY-WARD-GEORGETOWN-052",
            "GY-WARD-GEORGETOWN-023",
            "GY-WARD-GEORGETOWN-002",
            "GY-WARD-GEORGETOWN-044",
        ],
        "Georgetown Central Wards (Stabroek, Lacytown, Albertown, Queenstown)",
        "municipal_ward",
        "Former Pln. Vlissingen is laid out into central Georgetown wards (Stabroek, Lacytown, Albertown, Queenstown) after French Longchamps (1782) and Dutch Stabroek (1784).",
        [src_story, src_wards],
    )
    add_event(
        "EVT-GT-1840-WERK-EN-RUST-WARDS",
        "georgetown",
        1840,
        "municipal_absorption",
        ["GY-DEM-E0498"],
        [
            "GY-WARD-GEORGETOWN-057",
            "GY-WARD-GEORGETOWN-012",
            "GY-WARD-GEORGETOWN-060",
            "GY-WARD-GEORGETOWN-030",
        ],
        "Werk-en-Rust, Charlestown, Wortmanville & Lodge",
        "municipal_ward",
        "Pln. Werk-en-Rust is subdivided and absorbed into southern Georgetown municipal wards.",
        [src_story, src_wards],
    )
    add_event(
        "EVT-GT-1842-AGRICOLA-SPLIT",
        "georgetown",
        1842,
        "frontland_split",
        ["GY-DEM-E0536"],
        ["GY-WARD-GEORGETOWN-001"],
        "Agricola Village",
        "free_village",
        "Frontland subdivision of Pln. Agricola forms Agricola Village on East Bank Demerara, later incorporated into Greater Georgetown.",
        [src_themes, src_wards],
    )
    add_event(
        "EVT-GT-1860-KITTY-WARDS",
        "georgetown",
        1860,
        "municipal_absorption",
        ["GY-DEM-E0236"],
        [
            "GY-WARD-GEORGETOWN-021",
            "GY-WARD-GEORGETOWN-053",
            "GY-WARD-GEORGETOWN-010",
        ],
        "Kitty, Subryanville & Campbellville",
        "municipal_ward",
        "Pln. Kitty transitions from post-Emancipation village into modern northern Georgetown wards.",
        [src_gbggs_1860, src_wards],
    )
    add_event(
        "EVT-GT-1870-LA-PENITENCE-WARDS",
        "georgetown",
        1870,
        "municipal_absorption",
        ["GY-DEM-E0256"],
        [
            "GY-WARD-GEORGETOWN-058",
            "GY-WARD-GEORGETOWN-015",
            "GY-WARD-GEORGETOWN-003",
            "GY-WARD-GEORGETOWN-040",
        ],
        "La Penitence & Albouystown Wards",
        "municipal_ward",
        "Pln. La Penitence (frontland & estate) is subdivided into Albouystown and East/West La Penitence wards of Georgetown.",
        [src_story, src_wards],
    )
    add_event(
        "EVT-GT-1880-THOMAS-LANDS",
        "georgetown",
        1880,
        "municipal_absorption",
        ["GY-DEM-E0449"],
        ["GY-WARD-GEORGETOWN-054"],
        "Thomas Lands (Georgetown)",
        "municipal_ward",
        "Pln. Thomas transitions into Georgetown's Thomas Lands civic and park belt.",
        [src_story, src_wards],
    )
    add_event(
        "EVT-GT-1900-BEL-AIR-WARDS",
        "georgetown",
        1900,
        "municipal_absorption",
        ["GY-DEM-E0039"],
        [
            "GY-WARD-GEORGETOWN-005",
            "GY-WARD-GEORGETOWN-007",
            "GY-WARD-GEORGETOWN-006",
            "GY-WARD-GEORGETOWN-008",
        ],
        "Bel Air, Bel Air Park, Gardens & Springs",
        "municipal_ward",
        "Former sugar estate Pln. Bel Air is gradually subdivided into residential Georgetown wards.",
        [src_story, src_wards],
    )
    add_event(
        "EVT-GT-1950-RUIMVELDT-WARDS",
        "georgetown",
        1950,
        "municipal_absorption",
        ["GY-DEM-E0401"],
        [
            "GY-WARD-GEORGETOWN-041",
            "GY-WARD-GEORGETOWN-016",
            "GY-WARD-GEORGETOWN-059",
            "GY-WARD-GEORGETOWN-050",
            "GY-WARD-GEORGETOWN-051",
            "GY-WARD-GEORGETOWN-017",
        ],
        "Greater Ruimveldt Wards (North, South, East, West & Festival City)",
        "municipal_ward",
        "Pln. Ruimveldt ceases cane cultivation and is developed into major Greater Georgetown residential wards.",
        [src_story, src_wards],
    )
    add_event(
        "EVT-GT-1960-HOUSTON-CUMMINGS-WARDS",
        "georgetown",
        1960,
        "municipal_absorption",
        ["GY-DEM-E0218", "GY-DEM-E0098"],
        ["GY-WARD-GEORGETOWN-019", "GY-WARD-GEORGETOWN-033", "GY-WARD-GEORGETOWN-013"],
        "Houston, Meadow Bank & Cummings Lodge",
        "municipal_ward",
        "Pln. Houston and Pln. Cuming's Lodge transition into Greater Georgetown wards.",
        [src_wards],
    )

    # =========================================================================
    # CORRIDOR 4: EAST COAST DEMERARA (1823 -> Free Villages -> LBI & Enmore)
    # =========================================================================
    add_event(
        "EVT-ECD-1839-VICTORIA",
        "east_coast_demerara",
        1839,
        "village_purchase",
        ["GY-DEM-E0338"],
        ["GY-DEM-E0338"],
        "Victoria (fmr. Pln. Northbrook)",
        "free_village",
        "83 freedpeople pool $10,000 (30,000 guilders) to buy Pln. Northbrook (500 acres), founding Victoria — Guyana's first communal free village.",
        [src_story, src_themes],
    )
    add_event(
        "EVT-ECD-1840-BUXTON",
        "east_coast_demerara",
        1840,
        "village_purchase",
        ["GY-DEM-E0326"],
        ["GY-DEM-E0326"],
        "Buxton (fmr. Pln. New Orange Nassau)",
        "free_village",
        "128 freedpeople purchase Pln. New Orange Nassau (800 acres) for $50,000, naming the free village Buxton.",
        [src_story, src_themes],
    )
    add_event(
        "EVT-ECD-1840-PLAISANCE",
        "east_coast_demerara",
        1840,
        "village_purchase",
        ["GY-DEM-E0365"],
        ["GY-DEM-E0365"],
        "Plaisance (Free Village)",
        "free_village",
        "65 freedpeople purchase Pln. Plaisance (300 acres) for $39,000.",
        [src_story, src_themes],
    )
    add_event(
        "EVT-ECD-1840-BETERVERWAGTING",
        "east_coast_demerara",
        1840,
        "village_purchase",
        ["GY-DEM-E0051"],
        ["GY-DEM-E0051"],
        "Beterverwagting (Free Village)",
        "free_village",
        "61 freedpeople purchase Pln. Beterverwagting (400 acres) for $22,000.",
        [src_story, src_themes],
    )
    add_event(
        "EVT-ECD-1841-FRIENDSHIP",
        "east_coast_demerara",
        1841,
        "village_purchase",
        ["GY-DEM-E0160"],
        ["GY-DEM-E0160"],
        "Friendship (Free Village)",
        "free_village",
        "168 freedpeople purchase Pln. Friendship (500 acres) for $80,000, partnering closely with neighboring Buxton.",
        [src_story, src_themes],
    )
    lbi_constituents = [
        "GY-DEM-E0246",
        "GY-DEM-E0082",
        "GY-DEM-E0492",
        "GY-DEM-E0036",
        "GY-DEM-E0318",
        "GY-DEM-E0435",
        "GY-DEM-E0274",
        "GY-DEM-E0317",
    ]
    add_event(
        "EVT-ECD-1890-LBI-MERGE",
        "east_coast_demerara",
        1890,
        "merged",
        [
            "GY-DEM-E0082",
            "GY-DEM-E0492",
            "GY-DEM-E0036",
            "GY-DEM-E0318",
            "GY-DEM-E0435",
            "GY-DEM-E0274",
            "GY-DEM-E0317",
        ],
        ["GY-DEM-E0246"],
        "La Bonne Intention (LBI) Consolidated Estate",
        "amalgamated_estate",
        "La Bonne Intention consolidates neighboring East Coast estates Chateau Margot, Vryheid's Lust, Better Hope, Montrose, Success, Le Resouvenir, and Mon Repos.",
        [src_story, src_guysuco],
    )
    add_reconstructed_amalgamation_polygon(
        "GY-DEM-E0246",
        lbi_constituents,
        1890,
        2016,
        "AMALG",
        "Reconstructed LBI amalgamation: unary_union of LBI, Chateau Margot, Vryheid's Lust, Montrose, Success, Le Resouvenir & Mon Repos 1949 strips",
    )
    enmore_constituents = [
        "GY-DEM-E0142",
        "GY-DEM-E0333",
        "GY-DEM-E0291",
        "GY-DEM-E0024",
        "GY-DEM-E0028",
    ]
    add_event(
        "EVT-ECD-1910-ENMORE-MERGE",
        "east_coast_demerara",
        1910,
        "merged",
        ["GY-DEM-E0333", "GY-DEM-E0291", "GY-DEM-E0024", "GY-DEM-E0028"],
        ["GY-DEM-E0142"],
        "Enmore–Lusignan Consolidated Estate",
        "amalgamated_estate",
        "Enmore consolidates eastern East Coast sugar estates Non Pareil, Lusignan, Annandale, and Bachelor's Adventure.",
        [src_story, src_guysuco],
    )
    add_reconstructed_amalgamation_polygon(
        "GY-DEM-E0142",
        enmore_constituents,
        1910,
        2017,
        "AMALG",
        "Reconstructed Enmore–Lusignan amalgamation: unary_union of Enmore, Non Pareil, Lusignan, Annandale & Bachelor's Adventure 1949 strips",
    )
    add_event(
        "EVT-ECD-1976-GUYSUCO-ECD",
        "east_coast_demerara",
        1976,
        "nationalized",
        ["GY-DEM-E0142", "GY-DEM-E0246"],
        ["GY-DEM-E0142", "GY-DEM-E0246"],
        "GuySuCo Enmore & LBI Estates",
        "amalgamated_estate",
        "Enmore and LBI estates nationalized into GuySuCo in 1976 (sugar factories closed in 2016–2017; coastal lands transitioning to residential/industrial use).",
        [src_guysuco, src_story],
    )

    # =========================================================================
    # AUTO-GENERATED LINEAGE FOR ALL REMAINING DATED VILLAGE MOVEMENT PURCHASES
    # =========================================================================
    existing_vm_targets = {
        pc
        for ev in events
        if ev["event_type"] in {"village_purchase", "frontland_split"}
        for pc in ev["target_pcodes"]
    }
    for feat in estates_points:
        p = feat["properties"]
        epcode = p["estate_pcode"]
        if not p.get("is_village_movement") or epcode in existing_vm_targets:
            continue
        pyear = p.get("village_purchase_year")
        if not pyear:
            continue
        vname = p.get("village_name") or p["name"]
        ptype = p.get("village_purchase_type") or "communal_estate"
        ev_type = "frontland_split" if ptype == "proprietary_frontland" else "village_purchase"
        price_str = f" for {p['village_purchase_price']}" if p.get("village_purchase_price") else ""
        buyers_str = f" by {p['village_purchaser_count']} freedpeople" if p.get("village_purchaser_count") else ""
        acres_str = f" ({int(p['village_acreage'])} acres)" if p.get("village_acreage") else ""
        note = f"{vname} established from Pln. {p['name']}{buyers_str}{price_str}{acres_str}."
        corridor = (
            "berbice_canje"
            if p["territory_pcode"] == "GY-BER"
            else "west_coast_demerara"
            if "west coast" in (p.get("district") or "").lower()
            else "east_coast_demerara"
            if "east coast" in (p.get("district") or "").lower()
            else "general"
        )
        add_event(
            f"EVT-VM-{pyear}-{epcode}",
            corridor,
            int(pyear),
            ev_type,
            [epcode],
            [epcode],
            f"{vname} (Free Village)" if vname == p["name"] else f"{vname} (fmr. {p['name']})",
            "free_village",
            note,
            [src_story, src_themes],
        )

    # Extend valid_from / valid_to on featured estates cleanly where lineage records an earlier founding or modern continuity
    for ev in events:
        yr = ev["event_year"]
        for pc in ev["source_pcodes"] + ev["target_pcodes"]:
            ef = by_pcode.get(pc)
            if ef is None:
                continue
            ep = ef["properties"]
            if ev["event_type"] == "founded":
                if ep["valid_from"] is None or ep["valid_from"] > yr:
                    ep["valid_from"] = yr
        for pc in ev["target_pcodes"]:
            ef = by_pcode.get(pc)
            if ef is None:
                continue
            ep = ef["properties"]
            if ev["state_after"] in {"amalgamated_estate", "free_village", "municipal_ward"}:
                target_end = (
                    2026
                    if yr >= 1950 or ev["state_after"] in {"free_village", "municipal_ward"}
                    else max(yr, ep["valid_to"] or yr)
                )
                if ep["valid_to"] is None or ep["valid_to"] < target_end:
                    ep["valid_to"] = target_end

    # Sort chronologically and write canonical human-readable CSV archive
    events.sort(key=lambda e: (e["event_year"], e["event_id"]))
    csv_path = REPO_ROOT / "data" / "guyana" / "lineage_events.csv"
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    with csv_path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=[
                "event_id",
                "corridor",
                "event_year",
                "event_type",
                "source_pcodes",
                "target_pcodes",
                "label_after",
                "state_after",
                "note",
                "source_ids",
            ],
        )
        writer.writeheader()
        for ev in events:
            writer.writerow(
                {
                    **ev,
                    "source_pcodes": "|".join(ev["source_pcodes"]),
                    "target_pcodes": "|".join(ev["target_pcodes"]),
                    "source_ids": "|".join(ev["source_ids"]),
                }
            )

    return events
