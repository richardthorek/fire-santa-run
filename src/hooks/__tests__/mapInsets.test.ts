import { describe, it, expect } from 'vitest';
import { measureMapInsets, paddingFromInsets } from '../tracking/mapInsets';

describe('paddingFromInsets', () => {
  it('pads by the measured header and sheet heights', () => {
    // 375 x 812 phone: 100px header (with safe area), 262px collapsed sheet.
    const p = paddingFromInsets(812, 375, { top: 100, bottom: 262 });
    expect(p.top).toBe(116);
    expect(p.bottom).toBe(278);
    expect(p.left).toBe(38);
    expect(p.right).toBe(38);
    // Roughly half the screen is left for the route.
    expect(812 - p.top - p.bottom).toBeGreaterThan(400);
  });

  it('falls back to a share of the map when nothing is measured', () => {
    expect(paddingFromInsets(600, 400, { top: null, bottom: null })).toEqual({ top: 120, bottom: 210, left: 40, right: 40 });
  });

  it('pads past a side column that covers the map', () => {
    // 1440 wide desktop with a 380px column over the right of the map.
    const p = paddingFromInsets(844, 1440, { top: 56, bottom: null, right: 380 });
    expect(p.right).toBe(396);
    expect(p.left).toBe(60);
    expect(p.top).toBe(72);
  });

  it('keeps the usual side margin when the map ends at the column', () => {
    const p = paddingFromInsets(844, 1060, { top: 56, bottom: 0, left: null, right: 0 });
    expect(p).toEqual({ top: 72, bottom: 60, left: 60, right: 60 });
  });

  it('always leaves a strip for the route across the width too', () => {
    const p = paddingFromInsets(800, 500, { top: null, bottom: null, right: 460 });
    expect(p.left + p.right).toBeLessThanOrEqual(Math.round(500 * 0.85));
  });

  it('always leaves a strip for the route', () => {
    const p = paddingFromInsets(500, 375, { top: 100, bottom: 450 });
    expect(p.top + p.bottom).toBeLessThanOrEqual(Math.round(500 * 0.85));
  });
});

describe('measureMapInsets', () => {
  const rect = (r: Partial<DOMRect>) => () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, ...r } as DOMRect);

  it('with a side column beside the map, nothing covers the sides or bottom', () => {
    // 1440 x 900 desktop: map 0..1060, header over the top 56px, column 1060..1440 below it.
    const scope = document.createElement('div');
    const map = document.createElement('div');
    const header = document.createElement('header');
    header.dataset.mapInset = 'top';
    const panel = document.createElement('section');
    panel.dataset.mapInset = 'right';
    scope.append(map, header, panel);
    map.getBoundingClientRect = rect({ top: 0, bottom: 900, left: 0, right: 1060, width: 1060, height: 900 });
    header.getBoundingClientRect = rect({ top: 0, bottom: 56, left: 0, right: 1440, width: 1440, height: 56 });
    panel.getBoundingClientRect = rect({ top: 56, bottom: 900, left: 1060, right: 1440, width: 380, height: 844 });
    expect(measureMapInsets(map)).toEqual({ top: 56, bottom: 0, left: null, right: 0 });
  });

  it('without a side column, a missing sheet is still "not measured"', () => {
    const scope = document.createElement('div');
    const map = document.createElement('div');
    scope.append(map);
    map.getBoundingClientRect = rect({ bottom: 800, right: 400, width: 400, height: 800 });
    expect(measureMapInsets(map)).toEqual({ top: null, bottom: null, left: null, right: null });
  });
});
