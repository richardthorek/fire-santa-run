import { describe, it, expect } from 'vitest';
import { lightPresetForDevice, lightPresetForHour } from '../mapbox';

describe('lightPresetForHour', () => {
  it.each([
    [4, 'night'],
    [5, 'dawn'],
    [6, 'dawn'],
    [7, 'day'],
    [16, 'day'],
    [17, 'dusk'],
    [18, 'dusk'],
    [19, 'night'],
    [23, 'night'],
  ])('hour %i gives %s', (hour, preset) => {
    expect(lightPresetForHour(hour)).toBe(preset);
  });
});

describe('lightPresetForDevice', () => {
  it('gives night on a dark device', () => {
    expect(lightPresetForDevice(true)).toBe('night');
  });

  it('gives day on a light device', () => {
    expect(lightPresetForDevice(false)).toBe('day');
  });
});
