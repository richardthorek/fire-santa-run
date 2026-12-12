/**
 * How much of the map the tracker's overlays cover, so the route can be
 * framed into the part that is actually visible.
 *
 * Overlays opt in with a data attribute: the header carries
 * `data-map-inset="top"` and the bottom sheet `data-map-inset="bottom"`.
 * They are looked up next to the map container and measured live, so the
 * padding follows the safe area, the header height and the sheet state.
 */

export interface MapInsets {
  /** Pixels covered from the top of the map, or null when not measured. */
  top: number | null;
  /** Pixels covered from the bottom of the map, or null when not measured. */
  bottom: number | null;
}

export interface FramePadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Breathing room between an overlay's edge and the framed route. */
const OVERLAY_GAP = 16;

/** Measure the header and sheet that sit over `container`. */
export function measureMapInsets(container: HTMLElement | null): MapInsets {
  const scope = container?.parentElement;
  if (!container || !scope) return { top: null, bottom: null };
  const box = container.getBoundingClientRect();
  if (box.height <= 0) return { top: null, bottom: null };

  const header = scope.querySelector<HTMLElement>('[data-map-inset="top"]');
  const sheet = scope.querySelector<HTMLElement>('[data-map-inset="bottom"]');
  const headerBox = header?.getBoundingClientRect();
  const sheetBox = sheet?.getBoundingClientRect();

  return {
    top: headerBox && headerBox.height > 0 ? Math.max(0, headerBox.bottom - box.top) : null,
    bottom: sheetBox && sheetBox.height > 0 ? Math.max(0, box.bottom - sheetBox.top) : null,
  };
}

/**
 * Padding for fitBounds. Measured overlays win; without them (first paint,
 * tests, other pages) it falls back to a share of the map's size.
 */
export function paddingFromInsets(height: number, width: number, insets: MapInsets): FramePadding {
  const h = height || 600;
  const w = width || 400;
  const side = Math.round(Math.min(60, w * 0.1));
  let top = insets.top !== null ? Math.round(insets.top + OVERLAY_GAP) : Math.round(Math.min(140, h * 0.2));
  let bottom = insets.bottom !== null ? Math.round(insets.bottom + OVERLAY_GAP) : Math.round(Math.min(280, h * 0.35));

  // Always leave a strip for the route itself, even with the sheet open on a
  // short screen: Mapbox ignores padding that leaves no room at all.
  const maxCovered = Math.round(h * 0.85);
  if (top + bottom > maxCovered) {
    const scale = maxCovered / (top + bottom);
    top = Math.floor(top * scale);
    bottom = Math.floor(bottom * scale);
  }
  return { top, bottom, left: side, right: side };
}

/** Padding that keeps the framed route clear of the header and the sheet. */
export function framePadding(container: HTMLElement | null): FramePadding {
  return paddingFromInsets(
    container?.clientHeight ?? 0,
    container?.clientWidth ?? 0,
    measureMapInsets(container),
  );
}
