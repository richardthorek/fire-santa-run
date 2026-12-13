/**
 * The client's copy of the shared print theme. The server PDF generators
 * (poster, run plan) draw with server/src/utils/printTheme.ts; the browser
 * print views (turn-by-turn, the web poster) and the download controls use
 * these. The client build cannot import server code, so the values are
 * mirrored here and src/utils/__tests__/printTheme.test.ts fails if the two
 * ever differ.
 *
 * Internal documents use the neutral brand; only the public poster adds
 * festive touches on top.
 */

/** Same values as PRINT_COLOURS on the server. */
export const PRINT_COLOURS = {
  ink: '#0C1220',
  muted: '#3A4250',
  rule: '#D9DDE3',
  ruleStrong: '#9AA1AD',
  white: '#FFFFFF',
  brand: '#D8232A',
  brandText: '#B01620',
  brandTint: '#FCE4E4',
  start: '#1E7A4C',
  startTint: '#E3F2EA',
  panel: '#F4F6F9',
  routeLine: '#7C3AED',
} as const;

/** Paper sizes every PDF offers, default first. */
export const PAPER_SIZES = ['A3', 'A4'] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];

export type PrintKind = 'poster' | 'run-plan';

/** The download name of a printed PDF; the same rule as the server's Content-Disposition. */
export function pdfFilename(name: string | null | undefined, kind: PrintKind, size: PaperSize): string {
  const base = (name || '').replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-') || 'santa-run';
  return `${base}-${kind}-${size}.pdf`;
}

/** Fill for stop `index` (0-based): green for the start, else the accent. Same rule as the PDFs. */
export function stopMarkerFill(index: number, accent: string): string {
  return index === 0 ? PRINT_COLOURS.start : accent;
}

/** The labels every print and PDF control uses, so the same action reads the same everywhere. */
export const PRINT_LABELS = {
  downloadA3: 'Download PDF (A3)',
  downloadA4: 'No A3 printer? Download the A4 version',
  busyA3: 'Making the A3 PDF…',
  busyA4: 'Making the A4 PDF…',
  print: 'Print',
} as const;
