/**
 * Run-specific link previews for /track/:routeId.
 *
 * The SPA serves one index.html, so chat and social crawlers (which do not run
 * JavaScript) only ever see the generic Fire Santa Run tags. These helpers
 * swap the run's own title, description and social card into that HTML on the
 * server. Only the document head changes; the page the viewer sees is the same.
 */

export interface RunPreviewInput {
  routeId: string;
  brigadeId: string;
  name: string;
  /** ISO date, e.g. "2026-12-24". Shown as typed; the server does not re-zone it. */
  date?: string;
  /** 24-hour "HH:mm". */
  startTime?: string;
  /** Absolute origin of the app, e.g. "https://santa.stationkit.com.au". */
  appBaseUrl: string;
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** The social card for one run, served by /api/og-image (cached per run). */
export function runPreviewImageUrl(input: Pick<RunPreviewInput, 'routeId' | 'brigadeId' | 'appBaseUrl'>): string {
  const params = new URLSearchParams({ routeId: input.routeId, brigadeId: input.brigadeId });
  return `${input.appBaseUrl.replace(/\/$/, '')}/api/og-image?${params.toString()}`;
}

export function runPreviewText(input: Pick<RunPreviewInput, 'name' | 'date' | 'startTime'>): { title: string; description: string } {
  const title = `Track Santa: ${input.name} | Fire Santa Run`;
  const when = [input.date, input.startTime].filter(Boolean).join(' at ');
  const description = when
    ? `Follow Santa live on the ${input.name} run, starting ${when}.`
    : `Follow Santa live on the ${input.name} run.`;
  return { title, description };
}

/**
 * Replace the generic head tags in the built index.html with the run's own.
 * Tags that are missing from the template are left alone rather than added.
 */
export function renderRunPreviewHtml(indexHtml: string, input: RunPreviewInput): string {
  const { title, description } = runPreviewText(input);
  const image = runPreviewImageUrl(input);

  const setMeta = (html: string, attr: 'name' | 'property', key: string, value: string): string =>
    html.replace(
      new RegExp(`<meta\\s+${attr}="${key}"\\s+content="[^"]*"\\s*/?>`),
      `<meta ${attr}="${key}" content="${escapeAttr(value)}" />`,
    );

  let html = indexHtml.replace(/<title>[^<]*<\/title>/, `<title>${escapeAttr(title)}</title>`);
  html = setMeta(html, 'name', 'description', description);
  html = setMeta(html, 'property', 'og:title', title);
  html = setMeta(html, 'property', 'og:description', description);
  html = setMeta(html, 'property', 'og:image', image);
  html = setMeta(html, 'name', 'twitter:title', title);
  html = setMeta(html, 'name', 'twitter:description', description);
  html = setMeta(html, 'name', 'twitter:image', image);
  // The card is an SVG, so the generic og:image type and size tags still hold.
  return html;
}
