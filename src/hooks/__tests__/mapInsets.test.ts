import { describe, it, expect } from 'vitest';
import { paddingFromInsets } from '../tracking/mapInsets';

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

  it('always leaves a strip for the route', () => {
    const p = paddingFromInsets(500, 375, { top: 100, bottom: 450 });
    expect(p.top + p.bottom).toBeLessThanOrEqual(Math.round(500 * 0.85));
  });
});
