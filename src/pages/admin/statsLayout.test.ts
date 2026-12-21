import { describe, it, expect } from 'vitest';
import {
  addDays,
  assignLanes,
  barPosition,
  minutesOfDay,
  monthWeeks,
  rangeFor,
  shiftAnchor,
  startOfWeek,
  weekDays,
} from './statsLayout';

describe('date helpers', () => {
  it('finds the Monday on or before a day', () => {
    expect(startOfWeek('2026-12-21')).toBe('2026-12-21'); // Monday
    expect(startOfWeek('2026-12-27')).toBe('2026-12-21'); // Sunday
    expect(startOfWeek('2026-12-20')).toBe('2026-12-14'); // Sunday before
  });

  it('lists seven Monday-first days', () => {
    expect(weekDays('2026-12-24')).toEqual([
      '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27',
    ]);
  });

  it('crosses month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftAnchor('month', '2026-12-15', 1)).toBe('2027-01-01');
    expect(shiftAnchor('week', '2026-12-28', -1)).toBe('2026-12-21');
  });

  it('builds full Monday-first month weeks', () => {
    // December 2026 starts on a Tuesday and ends on a Thursday.
    const weeks = monthWeeks('2026-12-10');
    expect(weeks[0][0]).toBe('2026-11-30');
    expect(weeks[weeks.length - 1][6]).toBe('2027-01-03');
    expect(weeks.every((w) => w.length === 7)).toBe(true);
  });

  it('returns the query range for each view', () => {
    expect(rangeFor('week', '2026-12-24')).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(rangeFor('month', '2026-12-10')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});

describe('time helpers', () => {
  it('parses HH:mm and rejects junk', () => {
    expect(minutesOfDay('09:30')).toBe(570);
    expect(minutesOfDay('')).toBeNull();
    expect(minutesOfDay('25:99x')).toBeNull();
  });

  it('positions a run on the 06:00 to 22:00 axis', () => {
    const p = barPosition('08:00', '10:00');
    expect(p?.leftPct).toBeCloseTo((2 / 16) * 100);
    expect(p?.widthPct).toBeCloseTo((2 / 16) * 100);
  });

  it('gives a run with no end time one hour, and clamps to the axis', () => {
    expect(barPosition('05:00', undefined)).toMatchObject({ leftPct: 0 });
    expect(barPosition('21:30', undefined)?.widthPct).toBeCloseTo((30 / 960) * 100);
    expect(barPosition(undefined, '10:00')).toBeNull();
  });
});

describe('assignLanes', () => {
  it('reuses a lane when runs do not overlap', () => {
    const out = assignLanes([
      { startMin: 480, endMin: 540 },
      { startMin: 540, endMin: 600 },
    ]);
    expect(out.map((r) => r.lane)).toEqual([0, 0]);
  });

  it('places overlapping runs on separate lanes', () => {
    const out = assignLanes([
      { startMin: 480, endMin: 600 },
      { startMin: 500, endMin: 520 },
      { startMin: 610, endMin: 620 },
    ]);
    expect(out.map((r) => r.lane)).toEqual([0, 1, 0]);
  });
});
