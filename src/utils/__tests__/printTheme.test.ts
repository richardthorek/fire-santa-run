import { describe, it, expect, vi } from 'vitest';

vi.mock('../../auth/apiToken', () => ({ getApiAuthHeaders: async () => ({}) }));

import * as client from '../printTheme';
import * as server from '../../../server/src/utils/printTheme';
import { pdfUrl } from '../pdfDownload';

const route = { id: 'route 1', brigadeId: 'b/1', name: 'Bungendore "2026" run' };

describe('client print theme', () => {
  it('matches the server print theme the PDFs are drawn with', () => {
    expect(client.PRINT_COLOURS).toEqual(server.PRINT_COLOURS);
    expect(client.PAPER_SIZES).toEqual(server.PAPER_SIZES);
  });

  it('names files and colours stop markers by the same rule as the server', () => {
    for (const kind of ['poster', 'run-plan'] as const) {
      for (const size of client.PAPER_SIZES) {
        for (const name of [route.name, '', null, '  Night  run  ']) {
          expect(client.pdfFilename(name, kind, size)).toBe(server.pdfFilename(name, kind, size));
        }
      }
    }
    for (const i of [0, 1, 7]) expect(client.stopMarkerFill(i, '#123456')).toBe(server.stopMarkerFill(i, '#123456'));
  });

  it('asks the server for either PDF the same way', () => {
    expect(pdfUrl('poster', route)).toMatch(/\/routes\/route%201\/poster\.pdf\?brigadeId=b%2F1$/);
    expect(pdfUrl('poster', route, 'A4')).toMatch(/\/poster\.pdf\?brigadeId=b%2F1&size=A4$/);
    expect(pdfUrl('run-plan', route, 'A4')).toMatch(/\/run-plan\.pdf\?brigadeId=b%2F1&size=A4$/);
  });
});
