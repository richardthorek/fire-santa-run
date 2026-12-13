/**
 * The one "Download PDF" control for the server-built PDFs (run plan and
 * poster): a primary A3 button with the download icon, then the A4 option as
 * a quiet link beneath it. Same labels, icon, order and error dialog on every
 * page that offers a PDF.
 */
import { useContext, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from './ui/Button';
import { DialogContext } from './ui/dialogContext';
import type { Route } from '../types';
import { downloadPdf, type PdfDownloadResult } from '../utils/pdfDownload';
import { PRINT_LABELS, type PaperSize, type PrintKind } from '../utils/printTheme';

export interface PdfDownloadButtonsProps {
  kind: PrintKind;
  route: Pick<Route, 'id' | 'brigadeId' | 'name'>;
  /** Called after a download starts or fails, e.g. to close a menu or show a status. */
  onDone?: (result: PdfDownloadResult) => void;
  /** Show failures in the in-app dialog (default) or leave them to onDone. */
  alertOnError?: boolean;
  /** Button size; the dashboard strip uses the small one. */
  size?: 'sm' | 'md';
  /** Primary on its own, ghost inside a row of secondary actions. */
  variant?: 'primary' | 'ghost';
  /** Extra class for the A3 button, to match the row it sits in. */
  buttonClassName?: string;
}

export function PdfDownloadButtons({ kind, route, onDone, alertOnError = true, size = 'md', variant = 'primary', buttonClassName }: PdfDownloadButtonsProps) {
  // The in-app dialog, never window.alert. A caller with alertOnError={false} may render it outside the provider.
  const dialog = useContext(DialogContext);
  const [busy, setBusy] = useState<PaperSize | null>(null);
  const what = kind === 'poster' ? 'poster' : 'run plan';

  const run = async (paper: PaperSize) => {
    if (busy) return;
    setBusy(paper);
    const result = await downloadPdf(kind, route, paper);
    setBusy(null);
    if (!result.ok && alertOnError) await dialog?.alert(result.message);
    onDone?.(result);
  };

  return (
    <div className="pdf-download" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '0.25rem' }}>
      <Button
        variant={variant}
        size={size}
        className={buttonClassName}
        icon={<Download size={18} />}
        onClick={() => run('A3')}
        disabled={busy !== null}
        aria-busy={busy === 'A3'}
      >
        {busy === 'A3' ? PRINT_LABELS.busyA3 : PRINT_LABELS.downloadA3}
        <span className="sr-only">: {what}</span>
      </Button>
      <button
        type="button"
        onClick={() => run('A4')}
        disabled={busy !== null}
        aria-busy={busy === 'A4'}
        style={{
          minHeight: '44px', padding: '0.5rem 0.25rem',
          background: 'none', border: 'none', color: 'var(--ink)',
          textDecoration: 'underline', cursor: busy ? 'progress' : 'pointer', fontSize: '0.9rem',
        }}
      >
        {busy === 'A4' ? PRINT_LABELS.busyA4 : PRINT_LABELS.downloadA4}
        <span className="sr-only">: {what}</span>
      </button>
    </div>
  );
}
