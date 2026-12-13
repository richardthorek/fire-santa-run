/**
 * PrintMenu — every printed document for one run in one place: the run plan
 * for the truck, the public poster and the turn-by-turn list. Opened from the
 * route page's More menu ("Print and PDFs"). The PDFs use the shared
 * PdfDownloadButtons (A3, or A4); the turn-by-turn list opens its view, which
 * has the Print button.
 */
import { useEffect, useRef } from 'react';
import { ExternalLink, ListOrdered, X } from 'lucide-react';
import type { Route } from '../types';
import { Button } from './ui/Button';
import { PdfDownloadButtons } from './PdfDownloadButtons';
import { Z_INDEX } from '../utils/constants';

export interface PrintMenuProps {
  route: Route;
  /** Whether the run has turn-by-turn directions to print. */
  canPrintTurnByTurn: boolean;
  onOpenTurnByTurn: () => void;
  onClose: () => void;
}

const sectionStyle = { borderTop: '1px solid var(--hairline)', paddingTop: '0.875rem', marginTop: '0.875rem' } as const;
const headingStyle = { margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--ink)' } as const;
const hintStyle = { margin: '0.125rem 0 0.625rem', fontSize: '0.85rem', color: 'var(--slate-500)' } as const;

export function PrintMenu({ route, canPrintTurnByTurn, onOpenTurnByTurn, onClose }: PrintMenuProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    panelRef.current?.querySelector<HTMLButtonElement>('button:not([aria-label="Close"])')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-menu-title"
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0, 0, 0, 0.5)', display: 'flex',
        alignItems: 'center', justifyContent: 'center', zIndex: Z_INDEX.modal, padding: '1rem',
      }}
    >
      <div
        ref={panelRef}
        onClick={e => e.stopPropagation()}
        style={{
          background: 'var(--surface-raised)', borderRadius: '16px', boxShadow: '0 8px 32px rgba(0,0,0,0.25)',
          padding: '1.5rem', width: 'min(440px, 100%)', maxHeight: '90vh', overflowY: 'auto',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 id="print-menu-title" style={{ margin: 0, fontSize: '1.25rem', color: 'var(--ink)' }}>Print and PDFs</h2>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close" icon={<X size={18} />} />
        </div>

        <section style={sectionStyle}>
          <h3 style={headingStyle}>Run plan</h3>
          <p style={hintStyle}>For the truck: full-page map, stops with room for notes, turn by turn.</p>
          <PdfDownloadButtons kind="run-plan" route={route} />
        </section>

        <section style={sectionStyle}>
          <h3 style={headingStyle}>Poster</h3>
          <p style={hintStyle}>For the public: date, stop times and the QR code to track Santa.</p>
          <PdfDownloadButtons kind="poster" route={route} />
          {route.status !== 'draft' && (
            <a
              href={`/routes/${route.id}/poster`}
              target="_blank"
              rel="noopener"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem', minHeight: '44px', color: 'var(--ink)', fontSize: '0.9rem' }}
            >
              <ExternalLink size={16} aria-hidden="true" /> Open the poster page
            </a>
          )}
        </section>

        <section style={sectionStyle}>
          <h3 style={headingStyle}>Turn-by-turn list</h3>
          <p style={hintStyle}>
            {canPrintTurnByTurn ? 'Every direction on one list, printed from your browser.' : 'Optimise the route first to create the directions.'}
          </p>
          <Button
            variant="secondary"
            icon={<ListOrdered size={18} />}
            disabled={!canPrintTurnByTurn}
            onClick={() => { onClose(); onOpenTurnByTurn(); }}
          >
            Open the list to print
          </Button>
        </section>
      </div>
    </div>
  );
}
