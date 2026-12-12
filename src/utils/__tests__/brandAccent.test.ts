import { describe, expect, it } from 'vitest';
import { accentFill, accentTextOn, normalizeHexColor, textOnAccent } from '../brandAccent';
import { getContrastRatio } from '../accessibility';

describe('brandAccent', () => {
  it('normalises short and alpha hex forms', () => {
    expect(normalizeHexColor('#abc')).toBe('#AABBCC');
    expect(normalizeHexColor('#abcd')).toBe('#AABBCC');
    expect(normalizeHexColor('#D32F2F80')).toBe('#D32F2F');
    expect(normalizeHexColor('red')).toBeNull();
    expect(normalizeHexColor('red; } body {')).toBeNull();
  });

  it('keeps an accent that already passes on white', () => {
    expect(accentTextOn('#D32F2F', 'x')).toBe('#D32F2F');
  });

  it('darkens pale accents to at least 4.5:1 on white', () => {
    for (const pale of ['#FFFF00', '#29B6F6', '#F6A609', '#FFFFFF', '#E0E0E0', '#66BB6A']) {
      const text = accentTextOn(pale, 'x');
      expect(getContrastRatio(text, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('falls back for non-hex values', () => {
    expect(accentTextOn('var(--x)', 'var(--fire-red)')).toBe('var(--fire-red)');
    expect(accentTextOn(undefined, 'fb')).toBe('fb');
  });

  it('picks a readable on-accent text colour', () => {
    expect(textOnAccent('#D32F2F')).toBe('#FFFFFF');
    expect(textOnAccent('#FFFF00')).toBe('#0C1220');
  });

  it('accentFill always yields an AA pair, including mid-tones', () => {
    for (const fill of ['#FFFF00', '#29B6F6', '#D32F2F', '#000000', '#777777', '#7A7A7A', '#FFFFFF', '#1E9E62']) {
      const { background, color } = accentFill(fill, '#D32F2F');
      expect(getContrastRatio(color, background)).toBeGreaterThanOrEqual(4.5);
    }
    expect(accentFill('#FFFF00', 'x')).toEqual({ background: '#FFFF00', color: '#0C1220' });
    expect(accentFill('nope', '#D32F2F')).toEqual({ background: '#D32F2F', color: '#FFFFFF' });
  });
});
