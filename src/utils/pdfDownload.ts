/**
 * Downloads a server-built PDF (the run plan or the poster) with the sign-in
 * header. Both documents use the same URL shape, paper sizes, file names and
 * error wording, so every "Download PDF" control behaves the same. The maps
 * in the PDFs are drawn on the server; no map token is involved here.
 */
import type { Route } from '../types';
import { getApiAuthHeaders } from '../auth/apiToken';
import { pdfFilename, type PaperSize, type PrintKind } from './printTheme';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';

export type PdfDownloadResult = { ok: true; message: string } | { ok: false; message: string };

type RouteRef = Pick<Route, 'id' | 'brigadeId' | 'name'>;

/** GET /api/routes/:id/{run-plan|poster}.pdf?brigadeId=…[&size=A4]; A3 is the default. */
export function pdfUrl(kind: PrintKind, route: Pick<Route, 'id' | 'brigadeId'>, size: PaperSize = 'A3'): string {
  const query = `brigadeId=${encodeURIComponent(route.brigadeId)}${size === 'A4' ? '&size=A4' : ''}`;
  return `${API_BASE_URL}/routes/${encodeURIComponent(route.id)}/${kind}.pdf?${query}`;
}

export async function downloadPdf(kind: PrintKind, route: RouteRef, size: PaperSize = 'A3'): Promise<PdfDownloadResult> {
  try {
    const response = await fetch(pdfUrl(kind, route, size), { headers: await getApiAuthHeaders() });
    if (!response.ok) return { ok: false, message: 'The PDF could not be made. Sign in as the brigade and try again.' };
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = pdfFilename(route.name, kind, size);
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Give the browser a moment to start the download before the URL goes.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { ok: true, message: `${size} PDF downloaded.` };
  } catch {
    return { ok: false, message: 'The PDF could not be made. Check your connection and try again.' };
  }
}
