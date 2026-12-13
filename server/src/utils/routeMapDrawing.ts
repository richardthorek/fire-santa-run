/**
 * The route map as drawn in both printed PDFs (the poster's map page and the
 * run plan's page 1): the plain Mapbox base map, then the route line, a turn
 * arrow at every maneuver and the numbered stop pins, all as PDF vector shapes
 * placed with the Web Mercator projection of the base map's view.
 *
 * Each arrow is drawn on the road at the maneuver point: it comes in along the
 * road the truck arrives on and its head points the way the truck travels after
 * the turn. Directions come from the route line itself (a few tens of metres
 * either side of the maneuver), so a left turn bends left on the paper whatever
 * the saved wording says. Arrows are never drawn over a stop pin or over another
 * arrow: one that would be is left out.
 */
import { projectToImage, type MapView } from './mapProjection.js';

type Pt = [number, number];

export interface RouteMapImage {
  /** PNG or JPEG bytes from Mapbox (or a stand-in). */
  image: Buffer;
  /** The view the image was requested with. */
  view: MapView;
}

/** A turn-by-turn step as the map needs it. */
export interface MapStep {
  type?: string;
  modifier?: string;
  /** [lng, lat] of the maneuver. */
  location?: [number, number];
}

export interface Circle { cx: number; cy: number; r: number }

export type ArrowKind = 'turn' | 'uturn' | 'roundabout';

export interface TurnArrowShape {
  stepIndex: number;
  kind: ArrowKind;
  /** The shaft, in page points, ending at the base of the head. */
  shaft: Pt[];
  /** Point of the arrow head. */
  tip: Pt;
  /** Unit vector the head points along (page coordinates, y down). */
  dir: Pt;
  /** Half the width of the head: the widest part of the arrow. */
  headHalf: number;
  /** For a roundabout: the small ring drawn at the maneuver. */
  ring?: Circle;
}

/** Metres to look back and ahead along the route for the before/after directions. */
const LOOK_BEFORE_M = 25;
const LOOK_AFTER_M = 25;
const LOOK_AFTER_ROUNDABOUT_M = 45;

const unit = (v: Pt): Pt | null => {
  const len = Math.hypot(v[0], v[1]);
  return len > 1e-9 ? [v[0] / len, v[1] / len] : null;
};

function metres(a: Pt, b: Pt): number {
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * mPerDegLng, (a[1] - b[1]) * mPerDegLat);
}

/** The point `distance` metres along the line from vertex `from`, forwards (+1) or backwards (-1). */
function walk(line: Pt[], from: number, distance: number, step: 1 | -1): Pt | null {
  let left = distance;
  for (let i = from; i + step >= 0 && i + step < line.length; i += step) {
    const a = line[i];
    const b = line[i + step];
    const d = metres(a, b);
    if (d >= left && d > 0) {
      const t = left / d;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    left -= d;
  }
  // The line ends first: the last point is better than nothing if it is not the start.
  const end = step === 1 ? line.length - 1 : 0;
  return end !== from ? line[end] : null;
}

/** Degrees a modifier turns by, clockwise, for routes saved without a line. */
const MODIFIER_TURN: Record<string, number> = {
  straight: 0, 'slight right': 35, right: 90, 'sharp right': 135, uturn: 180,
  'slight left': -35, left: -90, 'sharp left': -135,
};

const rotate = ([x, y]: Pt, degrees: number): Pt => {
  const a = (degrees * Math.PI) / 180;
  // Page coordinates are y-down, so a positive angle turns clockwise on the paper.
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};

/**
 * The shape of one arrow, centred on `pivot`, for a truck arriving along `inDir`
 * and leaving along `outDir` (unit vectors, page coordinates). `size` is the
 * arrow's overall length in points.
 *  - A turn is a curve from behind the pivot, bending through it, to the head.
 *  - A U-turn (more than 150 degrees) is a hairpin that turns towards `side`.
 *  - A roundabout is a turn with a small ring at the pivot.
 */
export function turnArrowShape(pivot: Pt, inDir: Pt, outDir: Pt, size: number, kind: ArrowKind = 'turn', side: 1 | -1 = 1): Omit<TurnArrowShape, 'stepIndex'> {
  const h = size / 2;
  const head = size * 0.36;
  const headHalf = head * 0.62;
  const [px, py] = pivot;
  const cosT = inDir[0] * outDir[0] + inDir[1] * outDir[1];
  let pts: Pt[];
  let dir: Pt;
  if (kind === 'uturn' || cosT < Math.cos((150 * Math.PI) / 180)) {
    // Right of travel on y-down paper is (-y, x).
    const n: Pt = [-inDir[1] * side, inDir[0] * side];
    const w = size * 0.42;
    const base: Pt = [px - n[0] * w / 2, py - n[1] * w / 2];
    pts = [[base[0] - inDir[0] * h * 0.9, base[1] - inDir[1] * h * 0.9], [base[0] + inDir[0] * h * 0.35, base[1] + inDir[1] * h * 0.35]];
    const cx = base[0] + inDir[0] * h * 0.35 + n[0] * w / 2;
    const cy = base[1] + inDir[1] * h * 0.35 + n[1] * w / 2;
    for (let i = 1; i <= 10; i += 1) {
      const t = (Math.PI * i) / 10;
      // From -n around through +inDir to +n.
      const c = Math.cos(t);
      const s = Math.sin(t);
      pts.push([cx - n[0] * (w / 2) * c + inDir[0] * (w / 2) * s, cy - n[1] * (w / 2) * c + inDir[1] * (w / 2) * s]);
    }
    pts.push([base[0] + n[0] * w - inDir[0] * h * 0.9, base[1] + n[1] * w - inDir[1] * h * 0.9]);
    dir = [-inDir[0], -inDir[1]];
    kind = 'uturn';
  } else {
    const start: Pt = [px - inDir[0] * h, py - inDir[1] * h];
    const end: Pt = [px + outDir[0] * h, py + outDir[1] * h];
    pts = [];
    for (let i = 0; i <= 12; i += 1) {
      const t = i / 12;
      const u = 1 - t;
      pts.push([u * u * start[0] + 2 * u * t * px + t * t * end[0], u * u * start[1] + 2 * u * t * py + t * t * end[1]]);
    }
    dir = outDir;
  }
  const tip = pts[pts.length - 1];
  // The shaft stops inside the head so the point stays sharp.
  const shaftEnd: Pt = [tip[0] - dir[0] * head * 0.8, tip[1] - dir[1] * head * 0.8];
  const shaft = pts.slice(0, -1);
  while (shaft.length > 1) {
    const p = shaft[shaft.length - 1];
    if ((p[0] - tip[0]) * dir[0] + (p[1] - tip[1]) * dir[1] < -head * 0.8) break;
    shaft.pop();
  }
  shaft.push(shaftEnd);
  return {
    kind,
    shaft,
    tip,
    dir,
    headHalf,
    ring: kind === 'roundabout' ? { cx: px, cy: py, r: size * 0.17 } : undefined,
  };
}

/** Every point of an arrow worth testing for overlap: the shaft and the head's corners. */
function arrowOutline(a: Omit<TurnArrowShape, 'stepIndex'>): Pt[] {
  const head = a.headHalf / 0.62;
  const n: Pt = [-a.dir[1], a.dir[0]];
  const back: Pt = [a.tip[0] - a.dir[0] * head, a.tip[1] - a.dir[1] * head];
  const pts = [...a.shaft, a.tip, [back[0] + n[0] * a.headHalf, back[1] + n[1] * a.headHalf] as Pt, [back[0] - n[0] * a.headHalf, back[1] - n[1] * a.headHalf] as Pt];
  // Fill in long shaft segments so a straight shaft cannot jump over a pin.
  const dense: Pt[] = [];
  for (let i = 0; i < pts.length; i += 1) {
    dense.push(pts[i]);
    if (i + 1 < a.shaft.length) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2);
      for (let s = 1; s < steps; s += 1) dense.push([x0 + ((x1 - x0) * s) / steps, y0 + ((y1 - y0) * s) / steps]);
    }
  }
  return dense;
}

export interface PlanArrowsOptions {
  /** The route line, [lng, lat]. */
  geometry: Pt[];
  steps: MapStep[];
  /** [lng, lat] to page points. */
  project: (lngLat: Pt) => Pt;
  /** Arrow length in points. */
  size: number;
  /** Stop pins already on the map: no arrow may touch one. */
  pins: Circle[];
  /** The visible map area; an arrow must lie wholly inside it. */
  bounds: { x: number; y: number; width: number; height: number };
  /** Clear space kept around pins and between arrows, in points. */
  gap?: number;
  /** Half the drawn shaft width plus its white halo. */
  halfWidth?: number;
}

export interface PlannedArrows {
  arrows: TurnArrowShape[];
  /** Steps with a maneuver point that got no arrow because it would overlap a pin or another arrow, or fall off the map. */
  skipped: number;
}

/**
 * The arrows to draw. Depart and arrive steps sit on stop pins and get none.
 * For each other step with a saved location: find it on the route line (moving
 * forward through the line, since a run can pass the same corner twice), take
 * the directions to the points 25 m before and after it (45 m after for a
 * roundabout, to reach the exit), and shape the arrow. Without a route line the
 * incoming direction is taken from the previous step's location and turned by
 * the saved modifier.
 */
export function planTurnArrows(opts: PlanArrowsOptions): PlannedArrows {
  const { geometry, steps, project, size, pins, bounds } = opts;
  const gap = opts.gap ?? size * 0.12;
  const halfWidth = opts.halfWidth ?? size * 0.12;
  const arrows: TurnArrowShape[] = [];
  const placed: Pt[][] = [];
  let skipped = 0;
  let cursor = 0;
  let previous: Pt | undefined;

  steps.forEach((step, stepIndex) => {
    const at = step.location;
    const type = (step.type ?? '').toLowerCase();
    const modifier = (step.modifier ?? '').toLowerCase();
    if (!at || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) return;
    const prior = previous;
    previous = at;
    if (type === 'depart' || type === 'arrive') return;
    const roundabout = type.includes('roundabout') || type.includes('rotary');

    let before: Pt | null = null;
    let after: Pt | null = null;
    let index = -1;
    if (geometry.length >= 2) {
      // The first vertex from the cursor within 15 m, else the nearest anywhere.
      for (let i = cursor; i < geometry.length; i += 1) {
        if (metres(geometry[i], at) <= 15) {
          // Then on to the closest vertex of that pass (the maneuver point itself).
          index = i;
          while (index + 1 < geometry.length && metres(geometry[index + 1], at) < metres(geometry[index], at)) index += 1;
          break;
        }
      }
      if (index === -1) {
        let best = Infinity;
        geometry.forEach((p, i) => { const d = metres(p, at); if (d < best) { best = d; index = i; } });
        if (best > 60) index = -1;
      }
    }
    const pivot = project(at);
    let inDir: Pt | null = null;
    let outDir: Pt | null = null;
    if (index >= 0) {
      cursor = index;
      before = walk(geometry, index, LOOK_BEFORE_M, -1);
      after = walk(geometry, index, roundabout ? LOOK_AFTER_ROUNDABOUT_M : LOOK_AFTER_M, 1);
      const pv = project(geometry[index]);
      if (before) { const b = project(before); inDir = unit([pv[0] - b[0], pv[1] - b[1]]); }
      if (after) { const a = project(after); outDir = unit([a[0] - pv[0], a[1] - pv[1]]); }
      inDir = inDir ?? outDir;
      outDir = outDir ?? inDir;
    } else if (prior) {
      const p = project(prior);
      inDir = unit([pivot[0] - p[0], pivot[1] - p[1]]);
      const turn = MODIFIER_TURN[modifier];
      if (inDir) outDir = rotate(inDir, turn ?? 0);
    }
    if (!inDir || !outDir) return;

    // Which way a hairpin turns: the side the route leaves on, else the modifier, else right.
    let side: 1 | -1 = modifier.includes('left') ? -1 : 1;
    if (after) {
      const a = project(after);
      const cross = inDir[0] * (a[1] - pivot[1]) - inDir[1] * (a[0] - pivot[0]);
      if (Math.abs(cross) > 0.5) side = cross > 0 ? 1 : -1;
    }
    // With a route line its shape decides a U-turn (more than 150 degrees); the wording only without one.
    const kind: ArrowKind = roundabout ? 'roundabout' : modifier === 'uturn' && index < 0 ? 'uturn' : 'turn';
    const shape = turnArrowShape(pivot, inDir, outDir, size, kind, side);
    const outline = arrowOutline(shape);
    if (shape.ring) {
      for (let i = 0; i < 12; i += 1) {
        const t = (Math.PI * 2 * i) / 12;
        outline.push([shape.ring.cx + Math.cos(t) * shape.ring.r, shape.ring.cy + Math.sin(t) * shape.ring.r]);
      }
    }
    const inside = outline.every(([x, y]) =>
      x - halfWidth >= bounds.x && x + halfWidth <= bounds.x + bounds.width && y - halfWidth >= bounds.y && y + halfWidth <= bounds.y + bounds.height);
    const onPin = outline.some(([x, y]) => pins.some(c => Math.hypot(x - c.cx, y - c.cy) < c.r + halfWidth + gap));
    const onArrow = placed.some(other => other.some(([ox, oy]) => outline.some(([x, y]) => Math.hypot(x - ox, y - oy) < halfWidth * 2 + gap)));
    if (!inside || onPin || onArrow) { skipped += 1; return; }
    placed.push(outline);
    arrows.push({ stepIndex, ...shape });
  });
  return { arrows, skipped };
}

/** Draws one arrow: a white halo so it reads over the street map, then the arrow in `colour`. */
export function drawTurnArrow(doc: PDFKit.PDFDocument, a: TurnArrowShape, size: number, colour: string): void {
  const shaftW = size * 0.13;
  const halo = size * 0.09;
  const head = a.headHalf / 0.62;
  const n: Pt = [-a.dir[1], a.dir[0]];
  const back: Pt = [a.tip[0] - a.dir[0] * head, a.tip[1] - a.dir[1] * head];
  const headPts: Pt[] = [a.tip, [back[0] + n[0] * a.headHalf, back[1] + n[1] * a.headHalf], [back[0] - n[0] * a.headHalf, back[1] - n[1] * a.headHalf]];
  const shaftPath = () => {
    doc.moveTo(a.shaft[0][0], a.shaft[0][1]);
    for (const p of a.shaft.slice(1)) doc.lineTo(p[0], p[1]);
  };
  doc.save();
  doc.lineJoin('round').lineCap('round');
  // Halo
  doc.lineWidth(shaftW + halo * 2).strokeColor('#FFFFFF');
  shaftPath();
  doc.stroke();
  doc.polygon(...headPts).lineWidth(halo * 2).fillColor('#FFFFFF').strokeColor('#FFFFFF').fillAndStroke();
  if (a.ring) doc.circle(a.ring.cx, a.ring.cy, a.ring.r).lineWidth(shaftW * 0.7 + halo * 2).strokeColor('#FFFFFF').stroke();
  // Arrow
  if (a.ring) doc.circle(a.ring.cx, a.ring.cy, a.ring.r).lineWidth(shaftW * 0.7).strokeColor(colour).stroke();
  doc.lineWidth(shaftW).lineCap('butt').strokeColor(colour);
  shaftPath();
  doc.stroke();
  doc.polygon(...headPts).fillColor(colour).fill();
  doc.restore();
}

export interface PinSpec {
  /** Number printed in the pin. */
  number: number;
  lngLat: Pt;
}

export interface DrawRouteMapOptions {
  map: RouteMapImage;
  /** The box the map is fitted into, centred, keeping its aspect. */
  box: { x: number; y: number; width: number; height: number };
  geometry: Pt[];
  steps: MapStep[];
  pins: PinSpec[];
  /** Drawn route line. */
  lineColour: string;
  lineWidth: number;
  /** Arrow length in points, and colour. */
  arrowSize: number;
  arrowColour: string;
  /** Where a pin drawn at a page point sits, for the overlap check. */
  pinFootprint: (at: Pt) => Circle;
  /** Draws one pin at a page point. */
  drawPin: (pin: PinSpec, at: Pt) => void;
}

export interface DrawnRouteMap {
  /** Where the image landed on the page. */
  placed: { x: number; y: number; width: number; height: number };
  arrows: TurnArrowShape[];
  skippedArrows: number;
  pins: number;
}

/**
 * Places the base map in `box` and draws the route line, the turn arrows and the
 * pins over it, clipped to the image. Throws if PDFKit cannot read the image, so
 * the caller can fall back.
 */
export function drawRouteMap(doc: PDFKit.PDFDocument, o: DrawRouteMapOptions): DrawnRouteMap {
  const { view } = o.map;
  const fit = Math.min(o.box.width / view.width, o.box.height / view.height);
  const width = view.width * fit;
  const height = view.height * fit;
  const placed = { x: o.box.x + (o.box.width - width) / 2, y: o.box.y + (o.box.height - height) / 2, width, height };
  doc.image(o.map.image, placed.x, placed.y, { width, height });
  // Image pixels are @scale, so one page point covers scale / fit pixels.
  const project = (p: Pt): Pt => {
    const [ix, iy] = projectToImage(view, p);
    return [placed.x + (ix / view.scale) * fit, placed.y + (iy / view.scale) * fit];
  };

  doc.save();
  doc.rect(placed.x, placed.y, placed.width, placed.height).clip();
  const line = o.geometry.length >= 2 ? o.geometry : o.pins.map(p => p.lngLat);
  if (line.length >= 2) {
    const pts = line.map(project);
    const path = () => {
      doc.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts.slice(1)) doc.lineTo(p[0], p[1]);
    };
    doc.lineJoin('round').lineCap('round');
    doc.lineWidth(o.lineWidth * 1.8).strokeColor('#FFFFFF').strokeOpacity(0.9);
    path();
    doc.stroke();
    doc.lineWidth(o.lineWidth).strokeColor(o.lineColour).strokeOpacity(0.9);
    path();
    doc.stroke();
    doc.strokeOpacity(1);
  }
  const pinPoints = o.pins.map(p => project(p.lngLat));
  const { arrows, skipped } = planTurnArrows({
    geometry: o.geometry,
    steps: o.steps,
    project,
    size: o.arrowSize,
    pins: pinPoints.map(o.pinFootprint),
    bounds: placed,
  });
  for (const a of arrows) drawTurnArrow(doc, a, o.arrowSize, o.arrowColour);
  // Later stops first, so the start pin sits on top where pins crowd.
  for (let i = o.pins.length - 1; i >= 0; i -= 1) o.drawPin(o.pins[i], pinPoints[i]);
  doc.restore();
  return { placed, arrows, skippedArrows: skipped, pins: o.pins.length };
}
