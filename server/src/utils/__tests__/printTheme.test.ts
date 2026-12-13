// @vitest-environment node
import { describe, it, expect } from 'vitest';
import zlib from 'node:zlib';
import {
  MAP_STYLE, PRINT_COLOURS, PRINT_FONTS, PRINT_SIZES_A3, STATIC_MAP_PADDING, paperFromQuery, pdfFilename, stopMarkerFill,
} from '../printTheme.js';
import { buildPosterPdf, buildQrPng, POSTER_ARROW_A3, POSTER_MAP_PIN_A3, type PosterInput } from '../posterPdf.js';
import { buildRunPlanPdf, MAP_ARROW_A3, MAP_PIN_A3, RUN_PLAN_A3_SIZES } from '../runPlanPdf.js';
import { buildBaseMapRequest, buildStaticMapRequests, routeMapPoints } from '../runPlan.js';
import { buildMapboxStaticUrl } from '../ogImageBuilder.js';
import { makeRunPlanInput } from './runPlanFixtures.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** Every page content stream of the PDF, inflated. */
function contentStreams(pdf: Buffer): string {
  let out = '';
  for (const [, body] of pdf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try { out += zlib.inflateSync(Buffer.from(body, 'latin1')).toString('latin1') + '\n'; } catch { /* not a content stream */ }
  }
  return out;
}

/** The fill and stroke colours the PDF sets, as #RRGGBB. */
function coloursUsed(pdf: Buffer): Set<string> {
  const used = new Set<string>();
  for (const m of contentStreams(pdf).matchAll(/([\d.]+) ([\d.]+) ([\d.]+) (?:rg|RG|scn|SCN)\b/g)) {
    used.add(`#${[m[1], m[2], m[3]].map(v => Math.round(Number(v) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`);
  }
  return used;
}

/** The font names the PDF embeds. */
function fontsUsed(pdf: Buffer): Set<string> {
  return new Set([...pdf.toString('latin1').matchAll(/\/BaseFont \/([A-Za-z-]+)/g)].map(m => m[1]));
}

function posterInput(): PosterInput {
  const plan = makeRunPlanInput(12, 30);
  const start = Date.UTC(2026, 11, 24, 6, 0);
  return {
    brigadeName: 'Test Brigade',
    routeName: plan.name,
    dayLabel: 'Thursday 24 December',
    timeLabel: '5:00 pm AEDT',
    zoneLabel: 'AEDT',
    timeZone: 'Australia/Sydney',
    shareUrl: 'https://santa.example.org/track/route_1',
    stops: plan.stops.map((s, i) => ({ name: s.name, arrival: start + i * 4 * 60_000, coordinates: s.coordinates })),
    geometry: plan.geometry!.coordinates,
    steps: plan.steps,
    map: { image: PNG, view: buildBaseMapRequest(routeMapPoints(plan), 'pk.test-token')!.view },
  };
}

describe('shared print theme', () => {
  it('gives the poster and the run plan the same map marker, arrow and footer sizes', () => {
    expect(POSTER_MAP_PIN_A3).toBe(PRINT_SIZES_A3.mapMarker);
    expect(MAP_PIN_A3).toBe(PRINT_SIZES_A3.mapMarker);
    expect(POSTER_ARROW_A3).toBe(PRINT_SIZES_A3.mapArrow);
    expect(MAP_ARROW_A3).toBe(PRINT_SIZES_A3.mapArrow);
    expect(RUN_PLAN_A3_SIZES.footerFont).toBe(PRINT_SIZES_A3.footerFont);
  });

  it('draws the poster and the run plan with the shared ink, muted, start-marker and white colours', async () => {
    const input = posterInput();
    const poster = coloursUsed(await buildPosterPdf(input, await buildQrPng(input.shareUrl)));
    const plan = makeRunPlanInput(12, 30);
    const runPlan = coloursUsed(await buildRunPlanPdf(plan, { image: PNG, view: input.map!.view }));
    for (const colour of [PRINT_COLOURS.ink, PRINT_COLOURS.muted, PRINT_COLOURS.start, PRINT_COLOURS.white, PRINT_COLOURS.rule]) {
      expect(poster, `poster uses ${colour}`).toContain(colour);
      expect(runPlan, `run plan uses ${colour}`).toContain(colour);
    }
    // With no theme colour the poster's accent is the brand red, the run plan's accent always is.
    expect(poster).toContain(PRINT_COLOURS.brand);
    expect(runPlan).toContain(PRINT_COLOURS.brand);
    // The old per-document greys and the pure black are gone.
    for (const old of ['#3D4451', '#000000', '#1E9E62']) expect(runPlan).not.toContain(old);
  });

  it('keeps the run plan neutral: no Santa hat on the missing-map panel', async () => {
    const pdf = await buildRunPlanPdf(makeRunPlanInput(5, 8), null);
    const used = coloursUsed(pdf);
    // The hat's trim colour only appears where the hat is drawn.
    expect(used).not.toContain('#B8BEC8');
    expect(used).toContain(PRINT_COLOURS.panel);
  });

  it('uses only the shared fonts in both PDFs', async () => {
    const input = posterInput();
    const allowed = new Set<string>(Object.values(PRINT_FONTS));
    for (const pdf of [await buildPosterPdf(input, await buildQrPng(input.shareUrl)), await buildRunPlanPdf(makeRunPlanInput(5, 8), null)]) {
      for (const font of fontsUsed(pdf)) expect(allowed).toContain(font);
    }
  });

  it('colours the start marker green and every other stop with the accent', () => {
    expect(stopMarkerFill(0, '#123456')).toBe(PRINT_COLOURS.start);
    expect(stopMarkerFill(4, '#123456')).toBe('#123456');
  });

  it('asks Mapbox for the same style everywhere', () => {
    const plan = makeRunPlanInput(5, 8);
    expect(buildBaseMapRequest(routeMapPoints(plan), 'pk.t')!.url).toContain(`/styles/v1/${MAP_STYLE}/static/`);
    const email = buildStaticMapRequests(plan, 'pk.t')[0].url;
    expect(email).toContain(`/styles/v1/${MAP_STYLE}/static/`);
    expect(email).toContain(`padding=${STATIC_MAP_PADDING}`);
    expect(email).toContain(`pin-s-1+${PRINT_COLOURS.start.slice(1)}`);
    expect(email).toContain(`pin-s-2+${PRINT_COLOURS.brand.slice(1)}`);
    const share = buildMapboxStaticUrl([[149.4, -35.2], [149.5, -35.3]], 'pk.t', 560, 400);
    expect(share).toContain(`/styles/v1/${MAP_STYLE}/static/`);
    expect(share).toContain(`padding=${STATIC_MAP_PADDING}`);
  });
});

describe('paper sizes and file names', () => {
  it('reads A4 when asked, A3 otherwise', () => {
    expect(paperFromQuery('A4')).toBe('A4');
    expect(paperFromQuery('a4')).toBe('A4');
    expect(paperFromQuery(undefined)).toBe('A3');
    expect(paperFromQuery('letter')).toBe('A3');
  });

  it('names both PDFs the same way, with the paper size', () => {
    expect(pdfFilename('Bungendore "2026" run', 'poster', 'A3')).toBe('Bungendore-2026-run-poster-A3.pdf');
    expect(pdfFilename('Bungendore "2026" run', 'run-plan', 'A4')).toBe('Bungendore-2026-run-run-plan-A4.pdf');
    expect(pdfFilename('', 'poster', 'A4')).toBe('santa-run-poster-A4.pdf');
    expect(pdfFilename(null, 'run-plan', 'A3')).toBe('santa-run-run-plan-A3.pdf');
  });
});
