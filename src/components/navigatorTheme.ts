/** Shared colours for the in-truck navigator's night theme. */

/**
 * Night palette for the navigator. Every text/background pair here is at
 * least WCAG AA (most AAA) against NIGHT.surface / NIGHT.raised.
 */
export const NIGHT = {
  surface: 'rgba(17, 21, 27, 0.97)',
  raised: '#1F262F',
  border: '#3A4552',
  text: '#F5F7FA', // ~17:1 on surface
  textMuted: '#C9D1DA', // ~12:1 on surface
  accentGreen: '#81C784', // ~9:1 on surface
  accentAmber: '#FFCC80', // ~12:1 on surface
  accentRed: '#FF8A80', // ~8:1 on surface
  arrived: '#2E7D32', // white text 5.1:1
  arrivedDark: '#1B5E20',
  disabledBg: '#2A323C',
  disabledText: '#E3E8EE', // ~11:1 on disabledBg
  danger: '#FF8A80',
} as const;
