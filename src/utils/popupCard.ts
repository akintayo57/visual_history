export type PopupEraVariant = "notable" | "village" | "plantation" | "ward";

export interface PopupCardOptions {
  eraClass: PopupEraVariant;
  badgeText: string;
  title: string;
  subtitle: string;
}

/**
 * Joins optional metadata segments with a middle dot separator, omitting
 * null, undefined, false, and blank entries without mutating punctuation.
 */
export function joinPopupParts(parts: ReadonlyArray<unknown>): string {
  return parts
    .filter((part): part is string | number => part !== null && part !== undefined && part !== false)
    .map((part) => String(part).trim())
    .filter((part) => part.length > 0)
    .join(" · ");
}

/**
 * Constructs a `.maplibre-popup-card` DOM node using `document.createElement`
 * and `textContent` so untrusted GeoJSON properties are always rendered as
 * plain text rather than parsed as HTML.
 */
export function createPopupCard({
  eraClass,
  badgeText,
  title,
  subtitle,
}: PopupCardOptions): HTMLDivElement {
  const card = document.createElement("div");
  card.className = "maplibre-popup-card";

  const badge = document.createElement("span");
  badge.className = `popup-era ${eraClass}`;
  badge.textContent = badgeText;

  const titleEl = document.createElement("strong");
  titleEl.textContent = title;

  const metaEl = document.createElement("span");
  metaEl.textContent = subtitle;

  card.append(
    badge,
    document.createElement("br"),
    titleEl,
    document.createElement("br"),
    metaEl
  );

  return card;
}
