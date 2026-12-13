/**
 * The printable "Santa is coming!" poster as a real PDF, generated on the
 * server. Designed as a one-page A3 sheet; A4 is the same layout scaled down.
 * Stops are grouped into rough time bands rather than exact per-stop times,
 * because the run moves around. Mirrors the web poster (RoutePosterPage):
 * brigade logo and name, the brigade's theme colour as the accent, a drawn
 * Santa hat (the standard PDF fonts have no emoji), the band table, the QR in
 * a framed box and the footer. Pure builder: the route handler supplies data.
 */
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { drawRouteMap, type MapStep, type RouteMapImage } from './routeMapDrawing.js';

export type PosterSize = 'A3' | 'A4';

const INK = '#0C1220';
const MUTED = '#3A4250';
const RULE = '#D9DDE3';
const WHITE = '#FFFFFF';
/** Same as --santa-red: the accent when the brigade has no theme colour. */
const DEFAULT_ACCENT = '#D8232A';
const HAT_RED = '#D8232A';
/** Helvetica's cap-height midpoint, in em below the line top PDFKit draws text from. */
const CAP_MID = 0.36;

/** One stop in the poster table: number badge, then address, at `x` within its line. */
interface StopPiece {
  num: string;
  name: string;
  x: number;
  badgeW: number;
  addrX: number;
  addrW: number;
  wrapW: number;
  height: number;
}

interface StopLine {
  pieces: StopPiece[];
  width: number;
  height: number;
}

export interface PosterStop {
  name: string;
  /** Estimated arrival, epoch milliseconds. Missing when the run has no timing yet. */
  arrival?: number;
  /** [lng, lat], for the pin on the map page. */
  coordinates?: [number, number];
}

export interface TimeBand {
  /** Printed label such as "5:00–5:10 pm". */
  label: string;
  stops: PosterStop[];
}

export interface PosterInput {
  brigadeName: string;
  brigadeLocation?: string;
  routeName: string;
  dayLabel: string;
  timeLabel: string;
  stops: PosterStop[];
  shareUrl: string;
  /** The zone's short name at the start, e.g. "AEDT" or "BST". */
  zoneLabel: string;
  /** IANA zone used to print band labels, e.g. Australia/Adelaide. */
  timeZone: string;
  /** Brigade.themeColor, any hex form. Missing or invalid falls back to Santa red. */
  themeColor?: string;
  /** Brigade logo as PNG or JPEG bytes (see loadPosterLogo). */
  logo?: Buffer;
  /**
   * The plain base map for the second page (see fetchRouteBaseMap). With no map
   * the poster is the one page alone: the public poster never says a map is missing.
   */
  map?: RouteMapImage | null;
  /** The route line, [lng, lat], drawn over the map. */
  geometry?: [number, number][];
  /** Turn-by-turn steps with their maneuver points, for the turn arrows. */
  steps?: MapStep[];
}

/** Turn-arrow length on the map page at A3, in points: 15.6 pt on A4. */
export const POSTER_ARROW_A3 = 22;
/** Stop-number circle diameter on the map page at A3, in points. */
export const POSTER_MAP_PIN_A3 = 22;

/** Renders the QR code as a PNG so PDFKit can embed it without a canvas. */
export async function buildQrPng(value: string): Promise<Buffer> {
  return QRCode.toBuffer(value, { type: 'png', errorCorrectionLevel: 'M', margin: 1, width: 900 });
}

/** Width of one printed time band: the run moves around, so 10 minutes is as precise as the poster claims. */
export const BAND_MINUTES = 10;

/**
 * Groups stops into fixed 10-minute clock windows, e.g. "5:00–5:10 pm".
 * Stops in the same window share a band; the order of the stops is kept.
 * Stops without an arrival time are not dropped: they form their own band
 * at the end, with no label.
 */
export function bandStops(input: PosterStop[], timeZone: string): TimeBand[] {
  const windowMs = BAND_MINUTES * 60_000;
  const bands: TimeBand[] = [];
  const byWindow = new Map<number, TimeBand>();
  const untimed: PosterStop[] = [];
  for (const stop of input) {
    if (stop.arrival === undefined || Number.isNaN(stop.arrival)) {
      untimed.push(stop);
      continue;
    }
    const start = Math.floor(stop.arrival / windowMs) * windowMs;
    let band = byWindow.get(start);
    if (!band) {
      const end = start + windowMs;
      band = { label: `${formatClock(start, timeZone)}–${formatClock(end, timeZone)}`, stops: [] };
      byWindow.set(start, band);
      bands.push(band);
    }
    band.stops.push(stop);
  }
  if (untimed.length) bands.push({ label: '', stops: untimed });
  return bands;
}

/** Heading over the poster's time table: "ROUGH RUN TIMES (AEDT)". */
export function posterTimesHeading(zoneLabel: string): string {
  return zoneLabel ? `ROUGH RUN TIMES (${zoneLabel.toUpperCase()})` : 'ROUGH RUN TIMES';
}

function formatClock(epochMs: number, timeZone: string): string {
  return new Date(epochMs).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone });
}

// ---------------------------------------------------------------------------
// Accent colour: same rule as src/utils/brandAccent.ts. Borders use the raw
// theme colour; text uses it darkened just enough to reach 4.5:1 on white.

/** Normalise #rgb, #rgba, #rrggbb or #rrggbbaa to #RRGGBB (alpha dropped). */
export function normalizeHexColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim());
  if (!m) return null;
  let hex = m[1];
  if (hex.length <= 4) hex = hex.slice(0, 3).split('').map(c => c + c).join('');
  return `#${hex.slice(0, 6).toUpperCase()}`;
}

function rgbOf(hex: string): number[] {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}

function toHex(channels: number[]): string {
  return `#${channels.map(c => Math.round(c).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = rgbOf(hex).map(c => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The accent as a text colour on white, darkened toward black until it reaches 4.5:1. */
export function accentTextOnWhite(accent: string | null | undefined, fallback = DEFAULT_ACCENT): string {
  const hex = normalizeHexColor(accent);
  if (!hex) return fallback;
  const rgb = rgbOf(hex);
  for (let k = 1; k >= 0; k -= 0.02) {
    const candidate = toHex(rgb.map(c => c * k));
    if (contrastRatio(candidate, WHITE) >= 4.5) return candidate;
  }
  return INK;
}

/** White or ink, whichever reads better on the accent fill. */
function textOnAccent(hex: string): string {
  return contrastRatio(WHITE, hex) >= contrastRatio(INK, hex) ? WHITE : INK;
}

/** The accent mixed toward white, for a faint row tint. */
function tint(hex: string, amount: number): string {
  return toHex(rgbOf(hex).map(c => 255 - (255 - c) * amount));
}

// ---------------------------------------------------------------------------
// Brigade logo: fetched server-side, PNG/JPEG only, small and quick or not at all.

export interface LogoFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  /** Injected in tests. */
  fetchImpl?: typeof fetch;
}

const MAX_LOGO_REDIRECTS = 2;

/** PNG or JPEG by magic bytes; anything else (SVG, GIF, WebP, HTML) is refused. */
export function isPngOrJpeg(bytes: Buffer): boolean {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** Hosts a public logo never legitimately lives on: loopback, private names and bare IPs. */
function isDisallowedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  return /^[\d.]+$/.test(h) || h.includes(':');
}

/**
 * Loads Brigade.logo for the poster. Accepts an https URL or a base64
 * `data:image/png|jpeg` URL; anything else returns undefined. Redirects are
 * followed only to the same https host, the body is capped at `maxBytes`, and
 * the whole fetch at `timeoutMs`. Never throws and never logs the URL (it may
 * carry a SAS token): any failure simply means no logo on the poster.
 */
export async function loadPosterLogo(value: string | null | undefined, options: LogoFetchOptions = {}): Promise<Buffer | undefined> {
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 3000;
  const doFetch = options.fetchImpl ?? fetch;
  if (!value || typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  try {
    const data = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
    if (data) {
      if (data[2].length > Math.ceil(maxBytes / 3) * 4 + 4) return undefined;
      const bytes = Buffer.from(data[2], 'base64');
      return bytes.length <= maxBytes && isPngOrJpeg(bytes) ? bytes : undefined;
    }

    let url = new URL(trimmed);
    if (url.protocol !== 'https:' || isDisallowedHost(url.hostname)) return undefined;
    const host = url.host;
    const signal = AbortSignal.timeout(timeoutMs);
    for (let hop = 0; hop <= MAX_LOGO_REDIRECTS; hop++) {
      const res = await doFetch(url.href, { redirect: 'manual', signal, headers: { Accept: 'image/png,image/jpeg' } });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => undefined);
        if (!location) return undefined;
        const next = new URL(location, url);
        if (next.protocol !== 'https:' || next.host !== host) return undefined;
        url = next;
        continue;
      }
      if (!res.ok || !res.body) return undefined;
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > maxBytes) {
        await res.body.cancel().catch(() => undefined);
        return undefined;
      }
      const reader = res.body.getReader();
      const parts: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        total += chunk.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return undefined;
        }
        parts.push(chunk);
      }
      const bytes = Buffer.concat(parts);
      return isPngOrJpeg(bytes) ? bytes : undefined;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Layout

/** Smallest table scale before a very long route spills onto a second page. */
const MIN_FIT = 0.45;

export async function buildPosterPdf(input: PosterInput, qrPng: Buffer, size: PosterSize = 'A3'): Promise<Buffer> {
  // Everything is designed at A3 and multiplied by `s`, so A4 is a uniform
  // shrink of the same sheet rather than a second layout.
  const s = size === 'A3' ? 1 : Math.SQRT1_2;
  const MARGIN = 48 * s;
  // No bottom margin: every block is placed explicitly and measured first, so
  // PDFKit must never add a page on its own (the footer used to trigger one).
  const doc = new PDFDocument({
    size,
    margins: { top: MARGIN, left: MARGIN, right: MARGIN, bottom: 0 },
    info: { Title: `Poster: ${input.routeName}` },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const width = pageW - MARGIN * 2;
  const accent = normalizeHexColor(input.themeColor) ?? DEFAULT_ACCENT;
  const accentText = accentTextOnWhite(accent);
  const bands = bandStops(input.stops, input.timeZone);
  // The numbers printed in the table, in table order (untimed stops come last), for the map pins.
  const stopNumbers = new Map<PosterStop, number>();
  bands.flatMap(band => band.stops).forEach((stop, i) => stopNumbers.set(stop, i + 1));
  const showTable = bands.some(band => band.label);

  // Logo: PDFKit parses on embed, so a corrupt image is dropped here, not mid-layout.
  // openImage is public at runtime but missing from @types/pdfkit; doc.image accepts its result.
  type Embeddable = Parameters<typeof doc.image>[0];
  let logo: Embeddable | undefined;
  if (input.logo) {
    try { logo = (doc as unknown as { openImage(src: Buffer): Embeddable }).openImage(input.logo); } catch { logo = undefined; }
  }

  const heightOf = (text: string, font: string, fontSize: number, w = width) =>
    doc.font(font).fontSize(fontSize).heightOfString(text, { width: w });
  const widthOf = (text: string, font: string, fontSize: number) => doc.font(font).fontSize(fontSize).widthOfString(text);

  // Fixed blocks at the foot of the sheet, measured from the bottom up.
  const footerSize = 12 * s;
  const footerY = pageH - MARGIN * 0.75 - footerSize;
  const url = input.shareUrl.replace(/^https?:\/\//, '');
  const ctaLines: Array<[string, string, number, string]> = [
    ['Scan to track Santa LIVE', 'Helvetica-Bold', 28 * s, INK],
    [url, 'Helvetica', 17 * s, MUTED],
    ['Free on any phone. No app, no sign-up. Watch the truck move street by street.', 'Helvetica', 15 * s, MUTED],
  ];
  const ctaGap = 4 * s;
  const ctaHeight = ctaLines.reduce((sum, [text, font, fs]) => sum + heightOf(text, font, fs) + ctaGap, 0);
  const qrSize = 220 * s;
  const qrPad = 14 * s;
  const qrBorder = 6 * s;
  const qrBox = qrSize + qrPad * 2;
  const ctaY = footerY - 14 * s - ctaHeight;
  const qrBoxY = ctaY - 12 * s - qrBox;

  // Top of the sheet: accent bar, identity, hat, headline, run, date.
  const barH = 26 * s;
  doc.rect(0, 0, pageW, barH).fill(accent);
  let y = barH + 26 * s;

  const logoSize = 76 * s;
  const nameSize = 34 * s;
  const locSize = 19 * s;
  const gap = 16 * s;
  const textMax = width - (logo ? logoSize + gap : 0);
  const textW = Math.min(textMax, Math.max(
    widthOf(input.brigadeName, 'Helvetica-Bold', nameSize),
    input.brigadeLocation ? widthOf(input.brigadeLocation, 'Helvetica', locSize) : 0,
  ) + 2);
  const nameH = heightOf(input.brigadeName, 'Helvetica-Bold', nameSize, textW);
  const locH = input.brigadeLocation ? heightOf(input.brigadeLocation, 'Helvetica', locSize, textW) : 0;
  const idH = Math.max(logo ? logoSize : 0, nameH + locH);
  const idX = (pageW - ((logo ? logoSize + gap : 0) + textW)) / 2;
  if (logo) doc.image(logo, idX, y + (idH - logoSize) / 2, { fit: [logoSize, logoSize], align: 'center', valign: 'center' });
  const textX = idX + (logo ? logoSize + gap : 0);
  const textY = y + (idH - nameH - locH) / 2;
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(nameSize).text(input.brigadeName, textX, textY, { width: textW, align: logo ? 'left' : 'center' });
  if (input.brigadeLocation) {
    doc.fillColor(MUTED).font('Helvetica').fontSize(locSize).text(input.brigadeLocation, textX, textY + nameH, { width: textW, align: logo ? 'left' : 'center' });
  }
  y += idH + 18 * s;

  const hatH = 70 * s;
  drawSantaHat(doc, pageW / 2, y, hatH);
  y += hatH + 10 * s;

  const headSize = 84 * s;
  doc.fillColor(accentText).font('Helvetica-Bold').fontSize(headSize).text('Santa is coming!', MARGIN, y, { width, align: 'center' });
  y = doc.y + 4 * s;
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(32 * s).text(input.routeName, MARGIN, y, { width, align: 'center' });
  y = doc.y + 6 * s;
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(25 * s).text(`${input.dayLabel}  ·  from ${input.timeLabel}`, MARGIN, y, { width, align: 'center' });
  y = doc.y + 22 * s;

  // Time-band table, scaled to fit between the date line and the QR box.
  if (showTable) {
    const room = qrBoxY - 20 * s - y;
    let fit = 1;
    while (fit > MIN_FIT && measureTable(fit) > room) fit = Math.max(MIN_FIT, fit - 0.02);
    y = drawTable(fit, y, measureTable(fit) <= room ? Infinity : qrBoxY - 20 * s);
  }

  // Too long even at the smallest scale: the QR block goes on a fresh page.
  if (y > qrBoxY - 20 * s) doc.addPage();

  // QR in a framed box, then the call to action and footer.
  const qrBoxX = (pageW - qrBox) / 2;
  doc.lineWidth(qrBorder).strokeColor(accent)
    .roundedRect(qrBoxX + qrBorder / 2, qrBoxY + qrBorder / 2, qrBox - qrBorder, qrBox - qrBorder, 16 * s).stroke();
  doc.image(qrPng, qrBoxX + qrPad, qrBoxY + qrPad, { width: qrSize, height: qrSize });

  let cy = ctaY;
  for (const [text, font, fs, colour] of ctaLines) {
    doc.fillColor(colour).font(font).fontSize(fs).text(text, MARGIN, cy, { width, align: 'center' });
    cy = doc.y + ctaGap;
  }

  drawFooter();

  // The route map on a page of its own, when Mapbox answered.
  drawMapPage();

  doc.end();
  return done;

  function drawFooter(): void {
    doc.moveTo(MARGIN + width * 0.3, footerY - 8 * s).lineTo(MARGIN + width * 0.7, footerY - 8 * s).lineWidth(0.8 * s).strokeColor(RULE).stroke();
    doc.fillColor(MUTED).font('Helvetica').fontSize(footerSize)
      .text('Powered by Fire Santa Run', MARGIN, footerY, { width, align: 'center', lineBreak: false });
  }

  function drawMapPage(): void {
    const map = input.map;
    const pins = input.stops.flatMap(stop => (stop.coordinates ? [{ number: stopNumbers.get(stop) ?? 0, lngLat: stop.coordinates }] : []));
    if (!map || pins.length === 0) return;
    // Check PDFKit can read the image before starting the page, so a bad image leaves no blank page.
    try { (doc as unknown as { openImage(src: Buffer): unknown }).openImage(map.image); } catch { return; }
    doc.addPage();
    doc.rect(0, 0, pageW, barH).fill(accent);
    let my = barH + 30 * s;
    doc.fillColor(accentText).font('Helvetica-Bold').fontSize(54 * s).text("Santa's route", MARGIN, my, { width, align: 'center' });
    my = doc.y + 4 * s;
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(24 * s)
      .text(`${input.routeName}  ·  ${input.dayLabel}`, MARGIN, my, { width, align: 'center', height: 24 * s * 1.3, ellipsis: true });
    my = doc.y + 16 * s;
    const legendSize = 15 * s;
    const legend = 'The numbers match the stops on the poster. Arrows show which way Santa turns.';
    const legendY = footerY - 22 * s - heightOf(legend, 'Helvetica', legendSize);
    const box = { x: MARGIN, y: my, width, height: legendY - 12 * s - my };
    const pinD = POSTER_MAP_PIN_A3 * s;
    const drawn = drawRouteMap(doc, {
      map,
      box,
      geometry: input.geometry ?? [],
      steps: input.steps ?? [],
      pins,
      lineColour: accent,
      lineWidth: 5 * s,
      arrowSize: POSTER_ARROW_A3 * s,
      arrowColour: INK,
      pinFootprint: ([cx, cy]) => ({ cx, cy, r: pinD / 2 + 1.5 * s }),
      drawPin: (pin, [cx, cy]) => {
        const label = String(pin.number);
        const fs = pinD * (label.length > 2 ? 0.42 : 0.52);
        doc.circle(cx, cy, pinD / 2).lineWidth(1.5 * s).fillAndStroke(accentText, WHITE);
        doc.fillColor(textOnAccent(accentText)).font('Helvetica-Bold').fontSize(fs)
          .text(label, cx - widthOf(label, 'Helvetica-Bold', fs) / 2, cy - CAP_MID * fs * 1.05, { lineBreak: false });
      },
    });
    const { placed } = drawn;
    doc.lineWidth(3 * s).strokeColor(accent).rect(placed.x - 1.5 * s, placed.y - 1.5 * s, placed.width + 3 * s, placed.height + 3 * s).stroke();
    doc.fillColor(MUTED).font('Helvetica').fontSize(legendSize).text(legend, MARGIN, legendY, { width, align: 'center' });
    drawFooter();
  }

  // ---- table helpers (hoisted; they close over the values above) ----

  function tableMetrics(fit: number) {
    const k = s * fit;
    const labelSize = 20 * k;
    const nameSize = 18 * k;
    const padY = 7 * k;
    const padX = 12 * s * Math.max(fit, 0.7);
    const headSize = Math.max(12 * k, 10 * s);
    const labels = bands.map(band => band.label || 'Time to be confirmed');
    const labelW = Math.max(...labels.map(label => widthOf(label, 'Helvetica-Bold', labelSize))) + padX * 2;
    const namesW = width - labelW - padX * 2;
    // Each stop is a filled number badge, then its address; stops never split across lines.
    const numSize = nameSize * 0.72;
    const badgeH = nameSize * 1.25;
    const badgeGap = nameSize * 0.35;
    const sepW = widthOf('   ·   ', 'Helvetica', nameSize);
    const textLineH = heightOf('X', 'Helvetica', nameSize, namesW);
    const lineH = Math.max(badgeH, textLineH) + 3 * k;
    let n = 0;
    const rows = bands.map((band, i) => {
      const lines: StopLine[] = [];
      let line: StopLine | null = null;
      for (const stop of band.stops) {
        const num = String(++n);
        const badgeW = Math.max(badgeH, widthOf(num, 'Helvetica-Bold', numSize) + badgeH * 0.5);
        const addrX = badgeW + badgeGap;
        const addrMax = namesW - addrX;
        const addrW = Math.min(widthOf(stop.name, 'Helvetica', nameSize), addrMax);
        // An address too long for one line wraps under itself, on a line of its own.
        const addrH = heightOf(stop.name, 'Helvetica', nameSize, addrMax);
        const height = addrH > textLineH * 1.5 ? lineH / 2 - CAP_MID * nameSize + addrH + 3 * k : lineH;
        const piece: StopPiece = { num, name: stop.name, x: 0, badgeW, addrX, addrW, wrapW: addrMax, height };
        const w = addrX + addrW;
        if (line && line.width + sepW + w <= namesW && height === lineH && line.height === lineH) {
          piece.x = line.width + sepW;
          line.width = piece.x + w;
          line.pieces.push(piece);
        } else {
          line = { pieces: [piece], width: w, height };
          lines.push(line);
        }
      }
      const namesH = lines.reduce((sum, l) => sum + l.height, 0);
      const textH = Math.max(namesH, heightOf(labels[i], 'Helvetica-Bold', labelSize, labelW));
      return { label: labels[i], lines, height: textH + padY * 2 };
    });
    const titleH = heightOf('X', 'Helvetica-Bold', 15 * s) + 6 * s;
    const headH = heightOf('X', 'Helvetica-Bold', headSize) + padY * 1.4;
    return { labelSize, nameSize, numSize, badgeH, sepW, lineH, padY, padX, headSize, labelW, namesW, rows, titleH, headH };
  }

  /** Draws one row's stops: accent number badges with white numbers, then the address in ink. */
  function drawStops(m: ReturnType<typeof tableMetrics>, lines: StopLine[], left: number, top: number): void {
    const badgeFill = accentText; // the accent darkened until white text on it reaches 4.5:1
    const numColour = textOnAccent(badgeFill);
    const capMid = CAP_MID;
    let ly = top;
    for (const line of lines) {
      const cy = ly + m.lineH / 2;
      line.pieces.forEach((p, j) => {
        const x = left + p.x;
        if (j > 0) {
          doc.fillColor(MUTED).font('Helvetica').fontSize(m.nameSize)
            .text('·', x - (m.sepW + widthOf('·', 'Helvetica', m.nameSize)) / 2, cy - capMid * m.nameSize, { lineBreak: false });
        }
        doc.roundedRect(x, cy - m.badgeH / 2, p.badgeW, m.badgeH, m.badgeH / 2).fill(badgeFill);
        doc.fillColor(numColour).font('Helvetica-Bold').fontSize(m.numSize)
          .text(p.num, x + (p.badgeW - widthOf(p.num, 'Helvetica-Bold', m.numSize)) / 2, cy - capMid * m.numSize, { lineBreak: false });        // PDFKit wraps whenever a width is given, even with lineBreak: false, and its wrapper can
        // break a string that widthOf says fits. A piece measured as one line is drawn with no
        // width, so it can never wrap into the row below; only pieces laid out as wrapped get one.
        const textOpts = p.height > m.lineH ? { width: p.wrapW } : { lineBreak: false };
        doc.fillColor(INK).font('Helvetica').fontSize(m.nameSize).text(p.name, x + p.addrX, cy - capMid * m.nameSize, textOpts);
      });
      ly += line.height;
    }
  }

  function measureTable(fit: number): number {
    const m = tableMetrics(fit);
    return m.titleH + m.headH + m.rows.reduce((sum, row) => sum + row.height, 0);
  }

  /** Draws the table from `top`; rows past `limit` continue on a new page. Returns the y below it. */
  function drawTable(fit: number, top: number, limit: number): number {
    const m = tableMetrics(fit);
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(15 * s)
      .text(posterTimesHeading(input.zoneLabel), MARGIN, top, { width, align: 'center', characterSpacing: 1 * s });
    let ty = top + m.titleH;
    let sectionTop = ty;
    const header = () => {
      const fill = accent;
      doc.rect(MARGIN, ty, width, m.headH).fill(fill);
      doc.fillColor(textOnAccent(fill)).font('Helvetica-Bold').fontSize(m.headSize);
      const textY = ty + (m.headH - doc.currentLineHeight()) / 2;
      doc.text('TIME', MARGIN + m.padX, textY, { width: m.labelW - m.padX, lineBreak: false });
      doc.text('STOPS', MARGIN + m.labelW + m.padX, textY, { width: m.namesW, lineBreak: false });
      ty += m.headH;
    };
    const frame = () => {
      doc.lineWidth(2 * s).strokeColor(accent).rect(MARGIN, sectionTop, width, ty - sectionTop).stroke();
    };
    header();
    const pale = tint(accent, 0.07);
    m.rows.forEach((row, i) => {
      if (ty + row.height > limit) {
        frame();
        doc.addPage();
        ty = MARGIN;
        sectionTop = ty;
        limit = pageH - MARGIN;
        header();
      }
      if (i % 2 === 1) doc.rect(MARGIN, ty, width, row.height).fill(pale);
      if (i > 0) doc.moveTo(MARGIN, ty).lineTo(MARGIN + width, ty).lineWidth(0.6 * s).strokeColor(RULE).stroke();
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(m.labelSize).text(row.label, MARGIN + m.padX, ty + m.padY, { width: m.labelW - m.padX });
      drawStops(m, row.lines, MARGIN + m.labelW + m.padX, ty + m.padY);
      ty += row.height;
    });
    doc.moveTo(MARGIN + m.labelW, sectionTop + m.headH).lineTo(MARGIN + m.labelW, ty).lineWidth(0.6 * s).strokeColor(RULE).stroke();
    frame();
    return ty;
  }
}

/**
 * A Santa hat drawn in vector shapes, centred on `cx` with its top at `top`.
 * Stands in for the 🎅 of the web poster: Helvetica has no emoji glyph.
 */
export function drawSantaHat(doc: PDFKit.PDFDocument, cx: number, top: number, height: number): void {
  const k = height / 80; // drawn in a 120 x 80 box
  doc.save();
  doc.translate(cx - 60 * k, top).scale(k);
  doc.moveTo(18, 62)
    .bezierCurveTo(22, 30, 46, 8, 84, 10)
    .bezierCurveTo(98, 12, 104, 24, 100, 34)
    .bezierCurveTo(92, 26, 84, 30, 86, 44)
    .lineTo(98, 62)
    .closePath()
    .fill(HAT_RED);
  doc.roundedRect(8, 56, 100, 20, 10).lineWidth(1.5).fillAndStroke(WHITE, '#B8BEC8');
  doc.circle(102, 36, 10).lineWidth(1.5).fillAndStroke(WHITE, '#B8BEC8');
  doc.restore();
}
