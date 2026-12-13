/**
 * One look for every printed document: the poster, the run plan and the
 * turn-by-turn print. The server PDF generators draw with these values, and
 * the client mirrors them in src/utils/printTheme.ts (a test checks the two
 * match), so the same thing is never styled two ways.
 *
 * Two audiences, one base:
 *  - Internal documents (run plan, turn-by-turn) use the neutral brand: ink,
 *    slate and the brand red, with no festive decoration.
 *  - The public poster may add the festive touches (the brigade's theme colour
 *    as its accent, the drawn Santa hat, the accent bar) on top of the same base.
 *
 * Pure values and PDFKit helpers only; no data and no network here.
 */

/** The fonts PDFKit has built in. Helvetica has no emoji glyphs: draw them instead. */
export const PRINT_FONTS = {
  regular: 'Helvetica',
  bold: 'Helvetica-Bold',
  italic: 'Helvetica-Oblique',
} as const;

/** Colours shared by every printed document. Same values as src/index.css where one exists. */
export const PRINT_COLOURS = {
  /** Body text (--ink). */
  ink: '#0C1220',
  /** Secondary text: legends, footers, distances. 10:1 on white. */
  muted: '#3A4250',
  /** Hairline dividers and footer rules. */
  rule: '#D9DDE3',
  /** Lines that must survive a photocopy: writing lines and row dividers in the truck. */
  ruleStrong: '#9AA1AD',
  white: '#FFFFFF',
  /** The brand red (--santa-red): stop markers and accents on internal documents. */
  brand: '#D8232A',
  /** The brand red as text on white (--santa-red-dark), 7:1. */
  brandText: '#B01620',
  /** Faint brand tint for highlighted stop rows. */
  brandTint: '#FCE4E4',
  /** Start marker fill and start text: white on it is 5.3:1. */
  start: '#1E7A4C',
  /** Faint start tint for the start row. */
  startTint: '#E3F2EA',
  /** Missing-map panel on internal documents. */
  panel: '#F4F6F9',
  /** The route line on internal maps (as on the run-plan email map). */
  routeLine: '#7C3AED',
} as const;

/** Sizes at A3, in points. A4 is the same sheet scaled by 1/sqrt 2. */
export const PRINT_SIZES_A3 = {
  /** Footer text on every page of every document. */
  footerFont: 10,
  /** The frame drawn round a route map. */
  mapFrame: 3,
  /** Stop-number circle on a route map. */
  mapMarker: 22,
  /** Turn-arrow length on a route map. */
  mapArrow: 22,
  /** Route line width on a route map. */
  mapLine: 5,
} as const;

/** The scale from A3 to the given paper. */
export function paperScale(size: PaperSize): number {
  return size === 'A4' ? Math.SQRT1_2 : 1;
}

/** Paper sizes every PDF offers, default first. */
export const PAPER_SIZES = ['A3', 'A4'] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];

/** Reads a `size` query value: A4 when asked, else the A3 default. */
export function paperFromQuery(value: string | null | undefined): PaperSize {
  return (value || '').trim().toUpperCase() === 'A4' ? 'A4' : 'A3';
}

export type PrintKind = 'poster' | 'run-plan';

/**
 * The download name of a printed PDF, the same on the server and the client:
 * "Bungendore-Santa-Run-poster-A3.pdf", "Bungendore-Santa-Run-run-plan-A4.pdf".
 */
export function pdfFilename(name: string | null | undefined, kind: PrintKind, size: PaperSize): string {
  const base = (name || '').replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-') || 'santa-run';
  return `${base}-${kind}-${size}.pdf`;
}

// ---------------------------------------------------------------------------
// Maps: one base style for every map the app draws or prints.

/** The Mapbox style for every static map: email, printed PDFs and the share image. */
export const MAP_STYLE = 'mapbox/streets-v12';

/** Padding (logical px) round the route on maps Mapbox fits itself (email, share image). */
export const STATIC_MAP_PADDING = 48;

/** The missing-map wording. Internal documents only: the public poster leaves the map page out. */
export const MAP_MISSING_TITLE = 'Map not available';

// ---------------------------------------------------------------------------
// Stop numbers: the same numbered marker everywhere.
//
// Rule: stops are numbered in route order, the start is 1. The marker is a
// filled circle (a pill for three digits) with the number in bold white. The
// start is green; every other stop takes the document's accent (the brand red
// on internal documents, the brigade's colour on the public poster).

/** Number size inside a marker of diameter `d`. */
export function stopMarkerFont(d: number): number {
  return d * 0.56;
}

/** Marker width for a label: a circle up to two digits, then a pill. */
export function stopMarkerWidth(doc: PDFKit.PDFDocument, label: string, d: number): number {
  const fs = stopMarkerFont(d);
  return Math.max(d, doc.font(PRINT_FONTS.bold).fontSize(fs).widthOfString(label) + d * 0.5);
}

/** Fill for stop `index` (0-based): green for the start, else the accent. */
export function stopMarkerFill(index: number, accent: string): string {
  return index === 0 ? PRINT_COLOURS.start : accent;
}

/** Helvetica's cap-height midpoint, in em below the line top PDFKit draws text from. */
export const CAP_MID = 0.36;

export interface StopMarker {
  label: string;
  /** Centre of the marker. */
  cx: number;
  cy: number;
  /** Height (the circle's diameter). */
  d: number;
  fill: string;
  /** A white ring round the marker, so it stands off a map. */
  ring?: number;
}

/** Draws one numbered stop marker. */
export function drawStopMarker(doc: PDFKit.PDFDocument, m: StopMarker): void {
  const w = stopMarkerWidth(doc, m.label, m.d);
  const fs = stopMarkerFont(m.d);
  doc.save();
  doc.roundedRect(m.cx - w / 2, m.cy - m.d / 2, w, m.d, m.d / 2);
  if (m.ring) doc.lineWidth(m.ring).fillAndStroke(m.fill, PRINT_COLOURS.white);
  else doc.fill(m.fill);
  doc.restore();
  const tw = doc.font(PRINT_FONTS.bold).fontSize(fs).widthOfString(m.label);
  doc.fillColor(PRINT_COLOURS.white).font(PRINT_FONTS.bold).fontSize(fs)
    .text(m.label, m.cx - tw / 2, m.cy - CAP_MID * fs, { lineBreak: false });
}

/** The frame round a placed route map: the same weight on every document. */
export function drawMapFrame(
  doc: PDFKit.PDFDocument,
  placed: { x: number; y: number; width: number; height: number },
  colour: string,
  scale: number,
): void {
  const w = PRINT_SIZES_A3.mapFrame * scale;
  doc.save().lineWidth(w).strokeColor(colour)
    .rect(placed.x - w / 2, placed.y - w / 2, placed.width + w, placed.height + w).stroke().restore();
}
