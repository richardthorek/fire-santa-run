/**
 * Downloads the printed run plan, a PDF built on the server (A3 by default, or
 * A4), with the sign-in header. The route page's print action and the
 * dashboard's "Download PDF" both use it, so they give the same document. The
 * map in the PDF is drawn on the server; no map token is involved here.
 */
import type { Route } from '../types';
import { getApiAuthHeaders } from '../auth/apiToken';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';

export type RunPlanPaper = 'A3' | 'A4';

export type RunPlanDownloadResult = { ok: true; message: string } | { ok: false; message: string };

export function runPlanPdfUrl(route: Pick<Route, 'id' | 'brigadeId'>, size: RunPlanPaper = 'A3'): string {
  const query = `brigadeId=${encodeURIComponent(route.brigadeId)}${size === 'A4' ? '&size=A4' : ''}`;
  return `${API_BASE_URL}/routes/${encodeURIComponent(route.id)}/run-plan.pdf?${query}`;
}

export function runPlanFilename(route: Pick<Route, 'name'>, size: RunPlanPaper = 'A3'): string {
  return `${route.name || 'run'}-run-plan-${size}.pdf`.replace(/[^A-Za-z0-9 ._-]+/g, '');
}

export async function downloadRunPlanPdf(route: Pick<Route, 'id' | 'brigadeId' | 'name'>, size: RunPlanPaper = 'A3'): Promise<RunPlanDownloadResult> {
  try {
    const response = await fetch(runPlanPdfUrl(route, size), { headers: await getApiAuthHeaders() });
    if (!response.ok) return { ok: false, message: 'The PDF could not be made. Try again.' };
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = runPlanFilename(route, size);
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Give the browser a moment to start the download before the URL goes.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { ok: true, message: `${size} PDF downloaded. Print it for the truck.` };
  } catch {
    return { ok: false, message: 'The PDF could not be made. Check your connection and try again.' };
  }
}
