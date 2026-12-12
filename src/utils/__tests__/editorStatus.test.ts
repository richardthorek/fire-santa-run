import { describe, it, expect } from 'vitest';
import { getPublishBlocker, canAutosave, parseNumberInput, type AutosaveState } from '../editorStatus';
import type { Route, Waypoint } from '../../types';

const wp = (id: string): Waypoint => ({ id, coordinates: [151, -33], order: Number(id.slice(1)), isCompleted: false });

function makeRoute(overrides: Partial<Route> = {}): Route {
  return {
    id: 'r1',
    brigadeId: 'b1',
    name: 'North Run',
    date: '2099-12-24',
    startTime: '18:00',
    status: 'draft',
    waypoints: [wp('w0'), wp('w1')],
    geometry: { type: 'LineString', coordinates: [[151, -33], [151.1, -33.1]] },
    navigationSteps: [{ instruction: 'Go', distance: 1, duration: 1, maneuver: { type: 'depart', location: [151, -33] } }] as Route['navigationSteps'],
    createdAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('getPublishBlocker', () => {
  it('is empty when the route can be published', () => {
    expect(getPublishBlocker(makeRoute())).toBe('');
  });

  it('asks for stops before anything about the path', () => {
    expect(getPublishBlocker(makeRoute({ waypoints: [], geometry: undefined }))).toBe('Add at least 2 stops');
    expect(getPublishBlocker(makeRoute({ waypoints: [wp('w0')], geometry: undefined }))).toBe('Add 1 more stop');
  });

  it('asks for the driving path when stops exist but no path', () => {
    expect(getPublishBlocker(makeRoute({ geometry: undefined }))).toBe('Plan the driving path first');
    expect(getPublishBlocker(makeRoute({ navigationSteps: [] }))).toBe('Plan the driving path first');
  });

  it('says planning is in progress while it runs', () => {
    expect(getPublishBlocker(makeRoute({ geometry: undefined }), { isPlanning: true })).toBe('Planning the driving path…');
  });

  it('covers name, date and status', () => {
    expect(getPublishBlocker(makeRoute({ name: '  ' }))).toBe('Name the run first');
    expect(getPublishBlocker(makeRoute({ date: '' }))).toBe('Choose a date first');
    expect(getPublishBlocker(makeRoute({ date: '2000-01-01' }))).toBe('Choose a current or future date');
    expect(getPublishBlocker(makeRoute({ status: 'published' }))).toBe('Already published');
    expect(getPublishBlocker(makeRoute({ status: 'completed' }))).toMatch(/draft/i);
  });
});

describe('canAutosave', () => {
  const ok: AutosaveState = {
    persisted: true,
    status: 'draft',
    isDirty: true,
    isSaving: false,
    isPlanning: false,
    otherEditors: 0,
    conflictPaused: false,
    valid: true,
  };

  it('allows a dirty, valid, existing draft', () => {
    expect(canAutosave(ok)).toBe(true);
  });

  it.each<[string, Partial<AutosaveState>]>([
    ['new (unsaved) run', { persisted: false }],
    ['published run', { status: 'published' }],
    ['live run', { status: 'active' }],
    ['no changes', { isDirty: false }],
    ['save in progress', { isSaving: true }],
    ['path being planned', { isPlanning: true }],
    ['someone else editing', { otherEditors: 1 }],
    ['after a conflict', { conflictPaused: true }],
    ['invalid route', { valid: false }],
  ])('blocks for %s', (_label, change) => {
    expect(canAutosave({ ...ok, ...change })).toBe(false);
  });
});

describe('parseNumberInput', () => {
  it('keeps 0 when allowed (stop duration)', () => {
    expect(parseNumberInput('0', 2, { allowZero: true, integer: true })).toBe(0);
  });

  it('falls back for 0 when not allowed (speeds)', () => {
    expect(parseNumberInput('0', 4)).toBe(4);
  });

  it('falls back for empty, junk and negative input', () => {
    expect(parseNumberInput('', 2, { allowZero: true })).toBe(2);
    expect(parseNumberInput('abc', 2)).toBe(2);
    expect(parseNumberInput('-3', 2, { allowZero: true })).toBe(2);
  });

  it('parses decimals and integers', () => {
    expect(parseNumberInput('4.5', 4)).toBe(4.5);
    expect(parseNumberInput('7.9', 2, { integer: true })).toBe(7);
  });
});
