/**
 * Curated list of historically notable slave plantations in Guyana
 * referenced by canonical estate_pcode (no prose descriptions).
 */
export interface NotableEstateEntry {
  estate_pcode: string;
  label?: string; // Optional concise alternate/modern label (e.g. "Northbrook (Victoria)")
}

export const NOTABLE_GUYANA_ESTATES: NotableEstateEntry[] = [
  // Earliest 17th-century Dutch plantations (1627-1669)
  { estate_pcode: "GY-BER-E0433", label: "Fort Nassau (1627)" },
  { estate_pcode: "GY-ESS-E0280", label: "Pomeroon / Nova Zeelandia (1658)" },
  { estate_pcode: "GY-ESS-E0281", label: "Kyk-Over-Al (1669)" },

  // 1763 Berbice Uprising corridor
  { estate_pcode: "GY-BER-E0259", label: "Magdalenenburg" },
  { estate_pcode: "GY-BER-E0455", label: "Lilienburg" },
  { estate_pcode: "GY-BER-E0444", label: "Peereboom" },
  { estate_pcode: "GY-BER-E0097", label: "De Dageraad" },
  { estate_pcode: "GY-BER-E0192", label: "Hollandia en Zeelandia" },

  // 1823 Demerara Rebellion corridor
  { estate_pcode: "GY-DEM-E0435", label: "Success" },
  { estate_pcode: "GY-DEM-E0274", label: "Le Resouvenir" },
  { estate_pcode: "GY-DEM-E0028", label: "Bachelor's Adventure" },
  { estate_pcode: "GY-DEM-E0082", label: "Chateau Margot" },
  { estate_pcode: "GY-DEM-E0492", label: "Vryheid's Lust" },
  { estate_pcode: "GY-DEM-E0291", label: "Lusignan" },
  { estate_pcode: "GY-DEM-E0317", label: "Mon Repos" },
  { estate_pcode: "GY-DEM-E0142", label: "Enmore" },
  { estate_pcode: "GY-DEM-E0333", label: "Non Pareil" },
  { estate_pcode: "GY-DEM-E0024", label: "Annandale" },

  // Early Free Villages (Post-Emancipation)
  { estate_pcode: "GY-DEM-E0338", label: "Northbrook (Victoria)" },
  { estate_pcode: "GY-DEM-E0326", label: "New Orange Nassau (Buxton)" },
  { estate_pcode: "GY-DEM-E0160", label: "Friendship" },
  { estate_pcode: "GY-DEM-E0365", label: "Plaisance" },
  { estate_pcode: "GY-DEM-E0117", label: "Den Amstel" },

  // Major Georgetown / Demerara / Essequibo / Berbice estates
  { estate_pcode: "GY-DEM-E0236", label: "Kitty" },
  { estate_pcode: "GY-DEM-E0039", label: "Bel Air" },
  { estate_pcode: "GY-DEM-E0401", label: "Ruimveldt" },
  { estate_pcode: "GY-DEM-E0256", label: "La Penitence" },
  { estate_pcode: "GY-DEM-E0218", label: "Houston" },
  { estate_pcode: "GY-DEM-E0449", label: "Thomas" },
  { estate_pcode: "GY-DEM-E0485", label: "Vreed-en-Hoop" },
  { estate_pcode: "GY-DEM-E0476", label: "Versailles" },
  { estate_pcode: "GY-DEM-E0415", label: "Schoon Ord" },
  { estate_pcode: "GY-DEM-E0278", label: "Leonora" },
  { estate_pcode: "GY-DEM-E0463", label: "Uitvlugt" },
  { estate_pcode: "GY-DEM-E0493", label: "Wales" },
  { estate_pcode: "GY-DEM-E0122", label: "Diamond" },
  { estate_pcode: "GY-ESS-E0083", label: "Devonshire Castle" },
  { estate_pcode: "GY-ESS-E0025", label: "Anna Regina" },
  { estate_pcode: "GY-ESS-E0123", label: "Hampton Court" },
  { estate_pcode: "GY-ESS-E0220", label: "Reliance" },
  { estate_pcode: "GY-ESS-E0274", label: "Zeelandia" },
  { estate_pcode: "GY-BER-E0359", label: "Skeldon" },
  { estate_pcode: "GY-BER-E0032", label: "Albion" },
  { estate_pcode: "GY-BER-E0322", label: "Port Mourant" },
  { estate_pcode: "GY-BER-E0334", label: "Rose Hall" },
  { estate_pcode: "GY-BER-E0060", label: "Blairmont" },
  { estate_pcode: "GY-BER-E0045", label: "Bath" },
  { estate_pcode: "GY-BER-E0188", label: "Highbury" },
  { estate_pcode: "GY-BER-E0328", label: "Providence" },
];

export const NOTABLE_ESTATE_MAP = new Map<string, NotableEstateEntry>(
  NOTABLE_GUYANA_ESTATES.map((entry) => [entry.estate_pcode, entry])
);
