/**
 * Web Mercator for the printed route maps. The PDFs ask Mapbox for a plain base
 * map at an explicit centre and zoom (the `auto` view does not say which bounds
 * it chose), then draw the route, the stops and the turn arrows themselves, so
 * every lat/lng has to land on the same pixel Mapbox drew it on.
 *
 * Mapbox styles use 512-pixel tiles: at zoom z the whole world is 512 * 2^z
 * logical pixels wide, and an @2x image has twice as many real pixels.
 */

/** Logical size of one Mapbox style tile. */
export const TILE_SIZE = 512;

/** Closest zoom the printed map uses, so a one-stop run is not drawn at house scale. */
export const MAX_PRINT_ZOOM = 17;

export interface MapView {
  /** Centre of the image, [lng, lat], exactly as sent to Mapbox. */
  centre: [number, number];
  /** Zoom as sent to Mapbox (fractional, two decimals). */
  zoom: number;
  /** Logical image size, as in the `{w}x{h}` part of the request. */
  width: number;
  height: number;
  /** Pixel ratio: 2 for an @2x image. */
  scale: number;
}

/** Longitude as a fraction of the world's width, 0 at -180 and 1 at +180. */
export function mercatorX(lng: number): number {
  return (lng + 180) / 360;
}

/** Latitude as a fraction of the world's height, 0 at the top (about 85.05 N). */
export function mercatorY(lat: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const phi = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2;
}

function latFromMercatorY(y: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
}

/**
 * A lat/lng as real image pixels (top-left origin, y down) of the image Mapbox
 * returns for `view`. Points outside the image give coordinates outside
 * 0..width*scale; the caller clips.
 */
export function projectToImage(view: MapView, [lng, lat]: [number, number]): [number, number] {
  const world = TILE_SIZE * 2 ** view.zoom;
  const x = (mercatorX(lng) - mercatorX(view.centre[0])) * world + view.width / 2;
  const y = (mercatorY(lat) - mercatorY(view.centre[1])) * world + view.height / 2;
  return [x * view.scale, y * view.scale];
}

/**
 * The view that fits every point inside a `width` x `height` image with
 * `padding` logical pixels on each side: centred on the middle of the bounds in
 * Mercator space, at the largest zoom (rounded down to 0.01) where the bounds
 * still fit. A single point, or a very small route, stops at MAX_PRINT_ZOOM.
 */
export function fitMapView(
  points: [number, number][],
  size: { width: number; height: number },
  padding: number,
  scale = 2,
): MapView | null {
  const valid = points.filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[1]) <= 90);
  if (valid.length === 0) return null;
  const xs = valid.map(p => mercatorX(p[0]));
  const ys = valid.map(p => mercatorY(p[1]));
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const innerW = Math.max(1, size.width - padding * 2);
  const innerH = Math.max(1, size.height - padding * 2);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const zoomFor = (span: number, room: number) => (span > 0 ? Math.log2(room / (span * TILE_SIZE)) : Infinity);
  let zoom = Math.min(zoomFor(spanX, innerW), zoomFor(spanY, innerH), MAX_PRINT_ZOOM);
  zoom = Math.max(0, Math.floor(zoom * 100) / 100);
  // Six decimals is about 0.1 m: the projection uses the rounded centre Mapbox is sent.
  const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
  const centre: [number, number] = [round6((minX + maxX) / 2 * 360 - 180), round6(latFromMercatorY((minY + maxY) / 2))];
  return { centre, zoom, width: size.width, height: size.height, scale };
}
