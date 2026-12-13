// @vitest-environment node
import { describe, it, expect } from 'vitest';
import PDFDocument from 'pdfkit';
import { buildPosterPdf, buildQrPng, bandStops, loadPosterLogo, accentTextOnWhite, contrastRatio, posterTimesHeading, type PosterInput } from '../posterPdf.js';

const SYDNEY = 'Australia/Sydney';
// 24 Dec 2026, 17:00 Sydney (AEDT, UTC+11)
const START = Date.UTC(2026, 11, 24, 6, 0);

function input(stopCount: number, nameLength = 20): PosterInput {
  return {
    brigadeName: 'Bungendore Fire Brigade',
    brigadeLocation: 'Bungendore NSW',
    routeName: 'Test Route - December 2026',
    dayLabel: 'Sunday 20 December',
    timeLabel: '5:30 pm AEDT',
    zoneLabel: 'AEDT',
    timeZone: SYDNEY,
    shareUrl: 'https://santa.stationkit.com.au/track/route_1797064218732_mskmxizhs',
    stops: Array.from({ length: stopCount }, (_, i) => ({
      name: `${'Long street name '.repeat(Math.ceil(nameLength / 17)).slice(0, nameLength)} ${i + 1}`,
      arrival: START + i * 3.5 * 60_000,
    })),
  };
}

function pageCount(pdf: Buffer): number {
  return (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
}

describe('bandStops', () => {
  it('groups stops into fixed 10-minute clock windows, in order', () => {
    const stops = [
      { name: 'a', arrival: START },
      { name: 'b', arrival: START + 4 * 60_000 },
      { name: 'c', arrival: START + 10 * 60_000 },
    ];
    const bands = bandStops(stops, SYDNEY);
    expect(bands.map(b => b.stops.map(s => s.name))).toEqual([['a', 'b'], ['c']]);
    expect(bands[0].label).toBe('5:00 pm–5:10 pm');
    expect(bands[1].label).toBe('5:10 pm–5:20 pm');
  });

  it('keeps stops without an arrival time in a final unlabelled band', () => {
    const bands = bandStops([{ name: 'a', arrival: START }, { name: 'x' }], SYDNEY);
    expect(bands.at(-1)).toEqual({ label: '', stops: [{ name: 'x' }] });
  });
});

describe('posterTimesHeading', () => {
  it('names the zone by its short name, with no city and no "time" suffix', () => {
    expect(posterTimesHeading('ACDT')).toBe('ROUGH RUN TIMES (ACDT)');
    expect(posterTimesHeading('bst')).toBe('ROUGH RUN TIMES (BST)');
    expect(posterTimesHeading('')).toBe('ROUGH RUN TIMES');
  });
});

describe('buildPosterPdf', () => {
  it('produces a one-page A3 poster for a short route by default', async () => {
    const pdf = await buildPosterPdf(input(5), await buildQrPng(input(5).shareUrl));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pageCount(pdf)).toBe(1);
  });

  it('keeps a 40-stop route on one A3 page', async () => {
    const pdf = await buildPosterPdf(input(40), await buildQrPng(input(40).shareUrl));
    expect(pageCount(pdf)).toBe(1);
  });

  it('keeps a 40-stop route on one A4 page when A4 is asked for', async () => {
    const pdf = await buildPosterPdf(input(40), await buildQrPng(input(40).shareUrl), 'A4');
    expect(pageCount(pdf)).toBe(1);
  });

  it('spills very long routes onto further pages rather than clipping stops', async () => {
    const pdf = await buildPosterPdf(input(160, 40), await buildQrPng(input(160).shareUrl));
    expect(pageCount(pdf)).toBeGreaterThanOrEqual(2);
  });

  it('keeps a 40-stop route with long street names on one A3 page', async () => {
    const pdf = await buildPosterPdf(input(40, 45), await buildQrPng(input(40).shareUrl));
    expect(pageCount(pdf)).toBe(1);
  });

  it('keeps one page when a single address is too long for a line', async () => {
    const base = input(40);
    base.stops[3] = { ...base.stops[3], name: '3 King Street and the whole of the Ricketts Place cul-de-sac behind the old school hall' };
    const pdf = await buildPosterPdf(base, await buildQrPng(base.shareUrl), 'A4');
    expect(pageCount(pdf)).toBe(1);
  });

  it('never wraps a stop address that was laid out as one line', async () => {
    const streets = ['King Street', 'Ricketts Place', 'Gibraltar Street', 'Turallo Terrace', 'Majara Street', 'Butmaroo Street'];
    const base = input(40);
    base.stops = base.stops.map((stop, i) => ({ ...stop, name: `${(i * 8) % 60 + 1} ${streets[i % streets.length]}` }));
    const names = new Set(base.stops.map(stop => stop.name));
    const proto = PDFDocument.prototype as unknown as { text: (...args: unknown[]) => unknown };
    const original = proto.text;
    const wrapped: string[] = [];
    proto.text = function (this: PDFKit.PDFDocument, ...args: unknown[]) {
      const [text, , y] = args as [string, number, number];
      const result = original.apply(this, args);
      if (names.has(text) && this.y - y > this.currentLineHeight(true) * 1.5) wrapped.push(text);
      return result;
    };
    try {
      for (const size of ['A3', 'A4'] as const) {
        const pdf = await buildPosterPdf(base, await buildQrPng(base.shareUrl), size);
        expect(pageCount(pdf)).toBe(1);
      }
    } finally {
      proto.text = original;
    }
    expect(wrapped).toEqual([]);
  });

  it('builds the poster with a theme colour and a logo', async () => {
    const logo = await buildQrPng('logo');
    const pdf = await buildPosterPdf({ ...input(40), themeColor: '#FFD400', logo }, await buildQrPng(input(40).shareUrl));
    expect(pageCount(pdf)).toBe(1);
  });

  it('still builds a one-page poster when the logo bytes are not a usable image', async () => {
    const pdf = await buildPosterPdf({ ...input(5), logo: Buffer.from('not an image') }, await buildQrPng(input(5).shareUrl));
    expect(pageCount(pdf)).toBe(1);
  });
});

describe('accentTextOnWhite', () => {
  it('darkens a pale theme colour until it reaches 4.5:1 on white', () => {
    const text = accentTextOnWhite('#FFE66D');
    expect(text).not.toBe('#FFE66D');
    expect(contrastRatio(text, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps a colour that already passes and falls back for non-hex values', () => {
    expect(accentTextOnWhite('#B01620')).toBe('#B01620');
    expect(accentTextOnWhite('red', '#D8232A')).toBe('#D8232A');
  });
});

describe('loadPosterLogo', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  it('returns no logo when the fetch fails, and the poster still builds', async () => {
    const failing = (async () => { throw new Error('network down'); }) as unknown as typeof fetch;
    const logo = await loadPosterLogo('https://example.com/logo.png', { fetchImpl: failing });
    expect(logo).toBeUndefined();
    const pdf = await buildPosterPdf({ ...input(5), logo }, await buildQrPng(input(5).shareUrl));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('accepts a PNG data URL and refuses SVG, http and private hosts without fetching', async () => {
    const never = (async () => { throw new Error('should not fetch'); }) as unknown as typeof fetch;
    expect(await loadPosterLogo(`data:image/png;base64,${PNG.toString('base64')}`)).toEqual(PNG);
    expect(await loadPosterLogo('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBeUndefined();
    expect(await loadPosterLogo('http://example.com/logo.png', { fetchImpl: never })).toBeUndefined();
    expect(await loadPosterLogo('https://127.0.0.1/logo.png', { fetchImpl: never })).toBeUndefined();
    expect(await loadPosterLogo('https://localhost/logo.png', { fetchImpl: never })).toBeUndefined();
  });

  it('refuses a redirect to another host and a body over the size cap', async () => {
    const redirect = (async () => new Response(null, { status: 302, headers: { location: 'https://evil.example.net/x.png' } })) as unknown as typeof fetch;
    expect(await loadPosterLogo('https://example.com/logo.png', { fetchImpl: redirect })).toBeUndefined();
    const big = (async () => new Response(new Uint8Array(4096))) as unknown as typeof fetch;
    expect(await loadPosterLogo('https://example.com/logo.png', { fetchImpl: big, maxBytes: 1024 })).toBeUndefined();
  });

  it('follows a same-host redirect and returns PNG bytes only', async () => {
    const fetchImpl = (async (url: string) => url.endsWith('/old.png')
      ? new Response(null, { status: 301, headers: { location: '/new.png' } })
      : new Response(new Uint8Array(PNG))) as unknown as typeof fetch;
    expect(await loadPosterLogo('https://example.com/old.png', { fetchImpl })).toEqual(PNG);
    const html = (async () => new Response('<html>')) as unknown as typeof fetch;
    expect(await loadPosterLogo('https://example.com/logo.png', { fetchImpl: html })).toBeUndefined();
  });
});
