import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../auth/apiToken', () => ({ getApiAuthHeaders: async () => ({ Authorization: 'Bearer test' }) }));

import { downloadRunPlanPdf, runPlanFilename, runPlanPdfUrl } from '../runPlanDownload';

const route = { id: 'route 1', brigadeId: 'b/1', name: 'Bungendore "2026" run' };

afterEach(() => vi.unstubAllGlobals());

describe('runPlanDownload', () => {
  it('asks the server for A3 by default and A4 when chosen', () => {
    expect(runPlanPdfUrl(route)).toMatch(/\/routes\/route%201\/run-plan\.pdf\?brigadeId=b%2F1$/);
    expect(runPlanPdfUrl(route, 'A4')).toMatch(/brigadeId=b%2F1&size=A4$/);
  });

  it('names the file after the run and the paper', () => {
    expect(runPlanFilename(route, 'A4')).toBe('Bungendore-2026-run-run-plan-A4.pdf');
  });

  it('downloads with the sign-in header and reports a failure in words', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('nope', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await downloadRunPlanPdf(route);
    expect(fetchMock.mock.calls[0][1]).toEqual({ headers: { Authorization: 'Bearer test' } });
    expect(result).toEqual({ ok: false, message: 'The PDF could not be made. Sign in as the brigade and try again.' });
  });
});
