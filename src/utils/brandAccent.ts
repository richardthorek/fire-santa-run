/**
 * Legible colours derived from a brigade's self-chosen theme colour.
 *
 * Brigades pick any colour in settings (Brigade.themeColor). Used raw as text
 * on white, or as a fill behind white text, pale picks (yellow, sky blue,
 * pastels) fail WCAG AA. These helpers keep the brand hue but guarantee
 * contrast:
 *  - accentTextOn(): the accent, darkened just enough to reach 4.5:1 on a
 *    light background (unchanged when it already passes).
 *  - textOnAccent(): white or ink, whichever reads better on the accent fill.
 */
import { getContrastRatio } from './accessibility';

/** Same ink as --ink in light mode; hardcoded because these colours also
 * feed standalone print HTML that has no CSS variables. */
const INK = '#0C1220';
const WHITE = '#FFFFFF';
const AA_TEXT = 4.5;

/** Normalise #rgb, #rgba, #rrggbb or #rrggbbaa to #rrggbb (alpha dropped). */
export function normalizeHexColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim());
  if (!m) return null;
  let hex = m[1];
  if (hex.length <= 4) hex = hex.slice(0, 3).split('').map(c => c + c).join('');
  return `#${hex.slice(0, 6).toUpperCase()}`;
}

function toHex(channels: number[]): string {
  return `#${channels.map(c => Math.round(c).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/**
 * The accent as a text colour on `background` (default white), darkened
 * toward black in small steps until it reaches 4.5:1. Returns `fallback` when
 * the accent is not a hex colour.
 */
export function accentTextOn(
  accent: string | null | undefined,
  fallback: string,
  background: string = WHITE,
): string {
  const hex = normalizeHexColor(accent);
  if (!hex) return fallback;
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  for (let k = 1; k >= 0; k -= 0.02) {
    const candidate = toHex(rgb.map(c => c * k));
    if (getContrastRatio(candidate, background) >= AA_TEXT) return candidate;
  }
  return INK;
}

/** White or ink — whichever has the higher contrast on the accent fill. */
export function textOnAccent(accent: string | null | undefined, fallback: string = WHITE): string {
  const hex = normalizeHexColor(accent);
  if (!hex) return fallback;
  return getContrastRatio(WHITE, hex) >= getContrastRatio(INK, hex) ? WHITE : INK;
}

/**
 * Fill + text pair for a button or header in the accent colour. Keeps the
 * accent fill with white or ink text when either reaches 4.5:1; mid-tones
 * where neither does (around #777) fall back to the darkened accent with
 * white text. Non-hex accents return the fallback fill with white text.
 */
export function accentFill(
  accent: string | null | undefined,
  fallbackFill: string,
): { background: string; color: string } {
  const hex = normalizeHexColor(accent);
  if (!hex) return { background: fallbackFill, color: WHITE };
  const color = textOnAccent(hex);
  if (getContrastRatio(color, hex) >= AA_TEXT) return { background: hex, color };
  return { background: accentTextOn(hex, fallbackFill), color: WHITE };
}
