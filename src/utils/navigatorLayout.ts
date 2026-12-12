/**
 * Layout rules for the in-truck navigator on a phone.
 *
 * The map fills the screen; the compact header sits over its top edge and the
 * driving panel over its bottom edge. The header and the panel together may
 * cover at most half the screen (the panel alone never more than half), so the
 * map always keeps at least half of the visible height, as long as the panel
 * still has room for the Done / Skip row (PANEL_MIN_HEIGHT). The camera is
 * padded by the measured header and panel so the truck is centred in the part
 * of the map that is actually visible.
 */

/** Largest share of the screen height the driving panel may cover. */
export const NAV_PANEL_MAX_SHARE = 0.5;

/** The panel is never squeezed below this (px): room for the pinned Done /
 *  Skip row (56px), the panel padding and a line of directions. */
export const PANEL_MIN_HEIGHT = 150;

/** Gap between an overlay's edge and the camera's focus area. */
const CAMERA_GAP = 8;
const CAMERA_SIDE = 24;

export interface NavigatorLayout {
  /** Max height of the driving panel, in px. */
  panelMaxHeight: number;
  /** Height of map always left uncovered by the header and panel, in px. */
  mapMinVisibleHeight: number;
}

/**
 * Panel cap and the map height it guarantees for a given screen height and
 * measured header bottom (px from the top of the screen; null before it is
 * measured counts as zero). The header counts against the half of the screen
 * the overlays may cover.
 */
export function getNavigatorLayout(viewportHeight: number, headerBottom: number | null = null): NavigatorLayout {
  const h = Math.max(0, viewportHeight);
  const header = Math.max(0, headerBottom ?? 0);
  const half = Math.floor(h * NAV_PANEL_MAX_SHARE);
  const panelMaxHeight = Math.min(half, Math.max(PANEL_MIN_HEIGHT, half - header));
  return { panelMaxHeight, mapMinVisibleHeight: h - header - panelMaxHeight };
}

export interface CameraPadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * Camera padding from the measured overlays: the header's bottom edge and the
 * panel's height (both px from the map's top and bottom). Null measurements
 * (first paint) count as zero. Padding never covers more than 85% of the map,
 * since Mapbox ignores padding that leaves no room.
 */
export function navCameraPadding(
  headerBottom: number | null,
  panelHeight: number | null,
  mapHeight: number,
): CameraPadding {
  let top = Math.round((headerBottom ?? 0) + CAMERA_GAP);
  let bottom = Math.round((panelHeight ?? 0) + CAMERA_GAP);
  const maxCovered = Math.round(Math.max(0, mapHeight) * 0.85);
  if (maxCovered > 0 && top + bottom > maxCovered) {
    const scale = maxCovered / (top + bottom);
    top = Math.floor(top * scale);
    bottom = Math.floor(bottom * scale);
  }
  return { top, bottom, left: CAMERA_SIDE, right: CAMERA_SIDE };
}
