/**
 * How much of the map the tracker's overlays cover, so the route can be
 * framed into the part that is actually visible.
 *
 * Overlays opt in with a data attribute: the header carries
 * `data-map-inset="top"`, the phone bottom sheet `data-map-inset="bottom"`
 * and the desktop side column `data-map-inset="right"` (or `"left"`).
 * They are looked up next to the map container and measured live, so the
 * padding follows the safe area, the header height and the sheet state.
 * A side column the map ends at (rather than sits under) measures as 0.
 */

export interface MapInsets {
  /** Pixels covered from the top of the map, or null when not measured. */
  top: number | null;
  /** Pixels covered from the bottom of the map, or null when not measured. */
  bottom: number | null;
  /** Pixels covered from the left of the map, or null/absent when not measured. */
  left?: number | null;
  /** Pixels covered from the right of the map, or null/absent when not measured. */
  right?: number | null;
}

export interface FramePadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Breathing room between an overlay's edge and the framed route. */
const OVERLAY_GAP = 16;

/** Measure the header, sheet and side column that sit over `container`. */
export function measureMapInsets(container: HTMLElement | null): MapInsets {
  const scope = container?.parentElement;
  if (!container || !scope) return { top: null, bottom: null };
  const box = container.getBoundingClientRect();
  if (box.height <= 0) return { top: null, bottom: null };

  const measure = (side: 'top' | 'bottom' | 'left' | 'right') => {
    const el = scope.querySelector<HTMLElement>(`[data-map-inset="${side}"]`);
    const b = el?.getBoundingClientRect();
    if (!b || b.height <= 0 || b.width <= 0) return null;
    switch (side) {
      case 'top': return Math.max(0, b.bottom - box.top);
      case 'bottom': return Math.max(0, box.bottom - b.top);
      case 'left': return Math.max(0, b.right - box.left);
      case 'right': return Math.max(0, box.right - b.left);
    }
  };

  const left = measure('left');
  const right = measure('right');
  // A side column replaces the bottom sheet, so on that layout nothing found
  // at the top or bottom means nothing covers it, not "not measured yet".
  const sideLayout = left !== null || right !== null;
  const top = measure('top') ?? (sideLayout ? 0 : null);
  const bottom = measure('bottom') ?? (sideLayout ? 0 : null);
  return { top, bottom, left, right };
}

/** Shrink a pair of paddings so together they cover at most `max` pixels. */
function clampPair(a: number, b: number, max: number): [number, number] {
  if (a + b <= max) return [a, b];
  const scale = max / (a + b);
  return [Math.floor(a * scale), Math.floor(b * scale)];
}

/**
 * Padding for fitBounds. Measured overlays win; without them (first paint,
 * tests, other pages) it falls back to a share of the map's size.
 */
export function paddingFromInsets(height: number, width: number, insets: MapInsets): FramePadding {
  const h = height || 600;
  const w = width || 400;
  const side = Math.round(Math.min(60, w * 0.1));
  const fromInset = (inset: number | null | undefined, fallback: number) =>
    inset !== null && inset !== undefined ? Math.round(inset + OVERLAY_GAP) : fallback;

  // An edge measured as uncovered (0) keeps the usual margin, so a stop
  // marker at the edge of the route is not cut off by the edge of the map.
  const top0 = insets.top === 0 ? side : fromInset(insets.top, Math.round(Math.min(140, h * 0.2)));
  const bottom0 = insets.bottom === 0 ? side : fromInset(insets.bottom, Math.round(Math.min(280, h * 0.35)));
  const left0 = Math.max(side, fromInset(insets.left || null, side));
  const right0 = Math.max(side, fromInset(insets.right || null, side));

  // Always leave a strip for the route itself, even with the sheet open on a
  // short screen: Mapbox ignores padding that leaves no room at all.
  const [top, bottom] = clampPair(top0, bottom0, Math.round(h * 0.85));
  const [left, right] = clampPair(left0, right0, Math.round(w * 0.85));
  return { top, bottom, left, right };
}

/** Padding that keeps the framed route clear of the header, sheet and side column. */
export function framePadding(container: HTMLElement | null): FramePadding {
  return paddingFromInsets(
    container?.clientHeight ?? 0,
    container?.clientWidth ?? 0,
    measureMapInsets(container),
  );
}
