/**
 * The printed run plan, a PDF built on the server (A3 by default, or A4).
 * A thin wrapper over pdfDownload.ts, which the poster uses too, so both
 * downloads share their URL shape, file names and wording.
 */
import type { Route } from '../types';
import { downloadPdf, pdfUrl, type PdfDownloadResult } from './pdfDownload';
import { pdfFilename, type PaperSize } from './printTheme';

export type RunPlanPaper = PaperSize;

export type RunPlanDownloadResult = PdfDownloadResult;

export function runPlanPdfUrl(route: Pick<Route, 'id' | 'brigadeId'>, size: RunPlanPaper = 'A3'): string {
  return pdfUrl('run-plan', route, size);
}

export function runPlanFilename(route: Pick<Route, 'name'>, size: RunPlanPaper = 'A3'): string {
  return pdfFilename(route.name, 'run-plan', size);
}

export function downloadRunPlanPdf(route: Pick<Route, 'id' | 'brigadeId' | 'name'>, size: RunPlanPaper = 'A3'): Promise<RunPlanDownloadResult> {
  return downloadPdf('run-plan', route, size);
}
