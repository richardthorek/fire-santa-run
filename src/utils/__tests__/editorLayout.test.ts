/**
 * Route editor on phones: the stacked layout must scroll as one page, and a
 * sideways phone must get it too.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EDITOR_STACKED_QUERY } from '../editorLayout';

/** Enough of a media-query matcher for "(max-width: Npx), (max-height: Npx)". */
function matches(query: string, width: number, height: number): boolean {
  return query.split(',').some((clause) => {
    const w = clause.match(/max-width:\s*(\d+)px/);
    const h = clause.match(/max-height:\s*(\d+)px/);
    return (!w || width <= Number(w[1])) && (!h || height <= Number(h[1])) && Boolean(w || h);
  });
}

describe('route editor phone layout', () => {
  it('uses the stacked layout on phones, upright and sideways', () => {
    expect(matches(EDITOR_STACKED_QUERY, 375, 812)).toBe(true);
    expect(matches(EDITOR_STACKED_QUERY, 390, 844)).toBe(true);
    expect(matches(EDITOR_STACKED_QUERY, 844, 390)).toBe(true);
    expect(matches(EDITOR_STACKED_QUERY, 1280, 800)).toBe(false);
    expect(matches(EDITOR_STACKED_QUERY, 1024, 768)).toBe(false);
  });

  it('lets the stacked editor scroll: no inline overflow on the container', () => {
    const src = readFileSync(resolve(__dirname, '../../pages/RouteEditor.tsx'), 'utf-8');
    const start = src.indexOf('className="route-editor-container');
    const styleStart = src.indexOf('style={{', start);
    const containerStyle = src.slice(styleStart, src.indexOf('}}>', styleStart));
    // An inline overflow beats the stylesheet and stopped the page scrolling.
    expect(containerStyle).not.toMatch(/overflow\s*:/);
    expect(src).toMatch(/@media \$\{NARROW_QUERY\}[\s\S]*?\.route-editor-container \{[\s\S]*?overflow-y: auto;/);
    expect(src).toContain('const NARROW_QUERY = EDITOR_STACKED_QUERY;');
    // It fits the space it is given, so the bottom bar is never pushed off screen.
    expect(src).toMatch(/\.route-editor-container \{[^}]*max-height: 100%;/);
    // The bottom bar stays reachable and clear of the home indicator.
    expect(src).toMatch(/route-editor-actionbar[\s\S]*?position: 'sticky'[\s\S]*?env\(safe-area-inset-bottom\)/);
  });
});
