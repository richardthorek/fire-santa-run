// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { renderRunPreviewHtml, runPreviewImageUrl } from '../trackingPreview';

const shell = `<!doctype html><html><head>
    <meta name="description" content="Generic description" />
    <meta property="og:title" content="Fire Santa Run" />
    <meta property="og:description" content="Generic description" />
    <meta property="og:image" content="/og-image.svg" />
    <meta name="twitter:title" content="Fire Santa Run" />
    <meta name="twitter:description" content="Generic description" />
    <meta name="twitter:image" content="/og-image.svg" />
    <title>Fire Santa Run</title>
  </head><body></body></html>`;

const run = {
  routeId: 'r-123',
  brigadeId: 'brigade-a',
  name: 'Terrey Hills & Forest <Run>',
  date: '2026-12-24',
  startTime: '18:30',
  appBaseUrl: 'https://santa.example.test/',
};

describe('renderRunPreviewHtml', () => {
  it('swaps the title, description and social card for the run', () => {
    const html = renderRunPreviewHtml(shell, run);
    expect(html).toContain('<title>Track Santa: Terrey Hills &amp; Forest &lt;Run&gt; | Fire Santa Run</title>');
    expect(html).toContain('<meta property="og:title" content="Track Santa: Terrey Hills &amp; Forest &lt;Run&gt; | Fire Santa Run" />');
    expect(html).toContain('starting 2026-12-24 at 18:30.');
    expect(html).toContain(`content="${runPreviewImageUrl(run).replace(/&/g, '&amp;')}"`);
    expect(html).not.toContain('og-image.svg');
    expect(html).not.toContain('Generic description');
  });

  it('builds an absolute og-image URL with the run ids', () => {
    expect(runPreviewImageUrl(run)).toBe(
      'https://santa.example.test/api/og-image?routeId=r-123&brigadeId=brigade-a',
    );
  });

  it('leaves the shell unchanged apart from head tags', () => {
    const html = renderRunPreviewHtml(shell, { ...run, date: undefined, startTime: undefined });
    expect(html).toContain('on the Terrey Hills &amp; Forest &lt;Run&gt; run.');
    expect(html).toContain('<body></body></html>');
  });

  it('does not add tags the template lacks', () => {
    const bare = '<html><head><title>x</title></head><body></body></html>';
    const html = renderRunPreviewHtml(bare, run);
    expect(html).not.toContain('og:image');
    expect(html).toContain('<title>Track Santa:');
  });
});
