// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildPosterPdf, buildQrPng, type PosterInput } from '../posterPdf.js';

function input(stopCount: number, nameLength = 20): PosterInput {
  return {
    brigadeName: 'Bungendore Fire Brigade',
    brigadeLocation: 'Bungendore NSW',
    routeName: 'Test Route - December 2026',
    dayLabel: 'Sunday 20 December',
    timeLabel: '5:30 pm AEDT',
    zoneLabel: 'Sydney',
    shareUrl: 'https://santa.stationkit.com.au/track/route_1797064218732_mskmxizhs',
    stops: Array.from({ length: stopCount }, (_, i) => ({
      name: `${'Long street name '.repeat(Math.ceil(nameLength / 17)).slice(0, nameLength)} ${i + 1}`,
      plannedTime: `${5 + Math.floor(i / 6)}:${String((i * 7) % 60).padStart(2, '0')} pm`,
    })),
  };
}

function pageCount(pdf: Buffer): number {
  return (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
}

describe('buildPosterPdf', () => {
  it('produces a one-page A4 poster for a short route', async () => {
    const pdf = await buildPosterPdf(input(5), await buildQrPng(input(5).shareUrl));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pageCount(pdf)).toBe(1);
  });

  it('keeps a 14-stop route with long names on the poster', async () => {
    const pdf = await buildPosterPdf(input(14, 60), await buildQrPng(input(14).shareUrl));
    expect(pageCount(pdf)).toBeLessThanOrEqual(2);
  });

  it('spills long routes onto further pages rather than clipping stops', async () => {
    const pdf = await buildPosterPdf(input(60, 40), await buildQrPng(input(60).shareUrl));
    expect(pageCount(pdf)).toBeGreaterThanOrEqual(2);
  });

});
