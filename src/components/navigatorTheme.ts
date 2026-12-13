/**
 * Shared colours for the in-truck navigator.
 *
 * Each value is a CSS variable defined in index.css under
 * [data-nav-theme="dark"] (the truck-cab night palette) and
 * [data-nav-theme="light"]. NavigationView sets data-nav-theme from the
 * device's light or dark setting. Every text/background pair is at least
 * WCAG AA (most AAA) against --nav-surface / --nav-raised in both themes.
 */
export const NAV = {
  surface: 'var(--nav-surface)',
  overlaySurface: 'var(--nav-overlay-surface)',
  raised: 'var(--nav-raised)',
  border: 'var(--nav-border)',
  text: 'var(--nav-text)',
  textMuted: 'var(--nav-text-muted)',
  accentGreen: 'var(--nav-accent-green)',
  accentAmber: 'var(--nav-accent-amber)',
  /** Text on an accentAmber fill. */
  onAmber: 'var(--nav-on-amber)',
  accentRed: 'var(--nav-accent-red)',
  arrived: 'var(--nav-arrived)', // white text 5.1:1
  arrivedDark: 'var(--nav-arrived-dark)',
  disabledBg: 'var(--nav-disabled-bg)',
  disabledText: 'var(--nav-disabled-text)',
  danger: 'var(--nav-danger)',
  shadow: 'var(--nav-shadow)',
  /** Outline and fill of the header's menu button. */
  controlBorder: 'var(--nav-control-border)',
  controlBg: 'var(--nav-control-bg)',
} as const;
