/**
 * RoutePosterPage — printable A4 promo poster for a published Santa run.
 *
 * Brigades promote runs with corflute signs, noticeboards, and Facebook posts;
 * this page gives them a ready-to-print poster (QR code + date/time + brigade
 * branding) in one click from the share flow. Uses the public route lookup so
 * the poster keeps working for anyone with the link — no login required.
 *
 * The sheet here is an A4 preview for the browser's own print (A4 portrait;
 * the toolbar hides itself). The toolbar's shared PdfDownloadButtons give the
 * server-built poster PDF, A3 by default or A4, as on every other PDF control.
 */

import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { QRCodeCanvas } from 'qrcode.react';
import { storageAdapter } from '../storage';
import { PdfDownloadButtons } from '../components/PdfDownloadButtons';
import { stopMarkerFill } from '../utils/printTheme';

// Direct import: the components barrel drags mapbox-gl into this page's chunk.
import { SEO } from '../components/SEO';
import { safeImageSrc } from '../utils/publicBrigade';
import { generateShareableLink } from '../utils/routeHelpers';
import type { Route } from '../types';
import { formatClockTime, formatEventStartInEventZone } from '../utils/countdown';
import { routeTimeZone } from '../utils/timeZone';
import type { Brigade } from '../storage/types';
import { accentTextOn } from '../utils/brandAccent';


export function RoutePosterPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [route, setRoute] = useState<Route | null>(null);
  const [brigade, setBrigade] = useState<Brigade | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await storageAdapter.getPublicRoute(id);
        if (cancelled) return;
        setRoute(r ?? null);
        if (r) {
          const b = await storageAdapter.getBrigade(r.brigadeId).catch(() => null);
          if (!cancelled) setBrigade(b ?? null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh' }}>
        <p>Loading poster…</p>
      </div>
    );
  }

  if (!route) {
    return (
      <div style={{ textAlign: 'center', padding: '4rem 2rem' }}>
        <SEO title="Poster not found" />
        <h1 style={{ color: 'var(--fire-red)' }}>We couldn&apos;t find that Santa run</h1>
        <p>The route may not be published yet.</p>
        <Link to="/dashboard">← Back to dashboard</Link>
      </div>
    );
  }

  const shareUrl = route.shareableLink || generateShareableLink(route.id);
  const eventZone = routeTimeZone(route);
  const { day, time } = formatEventStartInEventZone(route.date, route.startTime, eventZone);
  const stopTimes = route.waypoints.map((waypoint, index) => ({
    id: waypoint.id,
    name: waypoint.name || `Stop ${index + 1}`,
    time: waypoint.estimatedArrival ? formatClockTime(waypoint.estimatedArrival, eventZone) : '',
  }));
  const logoSrc = safeImageSrc(brigade?.logo);
  const accent = brigade?.themeColor || 'var(--fire-red)';
  // Brigades pick any theme colour; the headline uses it as text on white,
  // so darken pale picks (yellow, pastels) to reach 4.5:1. Borders stay raw.
  const accentText = accentTextOn(brigade?.themeColor, 'var(--fire-red)');

  return (
    <div style={{ background: 'var(--neutral-100)', minHeight: '100vh', padding: '1rem' }}>
      <SEO title={`Poster — ${route.name}`} />

      {/* Toolbar — hidden when printing */}
      <div
        className="poster-toolbar"
        style={{
          maxWidth: '210mm',
          margin: '0 auto 1rem',
          display: 'flex',
          gap: '0.75rem',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
        }}
      >
        <Link to="/dashboard" style={{ color: 'var(--fire-red)', fontWeight: 600, textDecoration: 'none' }}>
          ← Dashboard
        </Link>
        <PdfDownloadButtons kind="poster" route={route} />
      </div>

      {/* The A4 poster */}
      <div
        className="poster-sheet"
        style={{
          width: '210mm',
          minHeight: '285mm',
          maxWidth: '100%',
          margin: '0 auto',
          background: 'white',
          boxShadow: '0 8px 30px rgba(0,0,0,0.15)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          padding: '14mm 12mm',
          boxSizing: 'border-box',
          borderTop: `10mm solid ${accent}`,
        }}
      >
        {/* Brigade identity */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '4mm' }}>
          {logoSrc ? (
            <img src={logoSrc} alt="" style={{ width: '22mm', height: '22mm', objectFit: 'contain' }} />
          ) : (
            <span style={{ fontSize: '18mm', lineHeight: 1 }} aria-hidden="true">🚒</span>
          )}
          {brigade && (
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '7mm', color: 'var(--neutral-900)' }}>
                {brigade.name}
              </div>
              {brigade.location && (
                <div style={{ fontSize: '4mm', color: 'var(--neutral-700)' }}>{brigade.location}</div>
              )}
            </div>
          )}
        </div>

        <div style={{ fontSize: '26mm', lineHeight: 1, margin: '2mm 0' }} aria-hidden="true">🎅</div>

        <h1
          style={{
            fontFamily: 'var(--font-heading)',
            fontSize: '15mm',
            lineHeight: 1.1,
            color: accentText,
            margin: '2mm 0 1mm',
          }}
        >
          Santa is coming!
        </h1>
        <p style={{ fontFamily: 'var(--font-heading)', fontSize: '7mm', margin: '0 0 4mm', color: 'var(--neutral-900)' }}>
          {route.name}
        </p>

        <div
          style={{
            display: 'flex',
            gap: '6mm',
            alignItems: 'center',
            justifyContent: 'center',
            flexWrap: 'wrap',
            margin: '0 0 6mm',
            fontSize: '7mm',
            fontWeight: 700,
            color: 'var(--neutral-900)',
          }}
        >
          <span>📅 {day}</span>
          <span>⏰ from {time}</span>
        </div>

        {stopTimes.some(stop => stop.time) && (
          <div style={{ width: '100%', margin: '0 0 6mm' }}>
            <p style={{ fontSize: '4mm', fontWeight: 800, color: 'var(--neutral-700)', margin: '0 0 2mm', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
              Planned stops ({eventZone.split('/').pop()?.replace(/_/g, ' ')} time)
            </p>
            <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5mm 8mm', fontSize: '4.2mm', color: 'var(--neutral-900)' }}>
              {stopTimes.map((stop, index) => (
                <li key={stop.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '3mm', borderBottom: '0.3mm solid var(--neutral-200)', paddingBottom: '1mm', minWidth: 0 }}>
                  {/* The same numbered marker as the PDFs: route order, the start is 1 and green. */}
                  <span
                    aria-hidden="true"
                    style={{
                      flexShrink: 0, minWidth: '5.5mm', height: '5.5mm', padding: '0 1mm', borderRadius: '999px', boxSizing: 'border-box',
                      background: stopMarkerFill(index, accentText), color: 'white', fontWeight: 700, fontSize: '3.1mm',
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {index + 1}
                  </span>
                  <span style={{ overflowWrap: 'anywhere', textAlign: 'left', flex: 1 }}>{stop.name}</span>
                  <span style={{ fontWeight: 700, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{stop.time}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* QR code */}
        <div
          style={{
            padding: '6mm',
            border: `2mm solid ${accent}`,
            borderRadius: '6mm',
            background: 'white',
          }}
        >
          <QRCodeCanvas value={shareUrl} size={420} includeMargin={false} style={{ width: '80mm', height: '80mm' }} />
        </div>

        <p style={{ fontSize: '6.5mm', fontWeight: 800, margin: '5mm 0 1mm', color: 'var(--neutral-900)' }}>
          📱 Scan to track Santa LIVE
        </p>
        <p style={{ fontSize: '4mm', color: 'var(--neutral-700)', margin: 0, wordBreak: 'break-all' }}>
          {shareUrl.replace(/^https?:\/\//, '')}
        </p>
        <p style={{ fontSize: '3.8mm', color: 'var(--neutral-600)', margin: '3mm 0 0' }}>
          Free on any phone — no app, no sign-up. Watch the truck move street by street.
        </p>

        <div style={{ marginTop: 'auto', paddingTop: '5mm', fontSize: '3.2mm', color: 'var(--neutral-600)' }}>
          🎄 Powered by Fire Santa Run
        </div>
      </div>

      {/* Print rules: only the sheet, at true A4 */}
      <style>
        {`
          @media print {
            @page { size: A4 portrait; margin: 0; }
            body { background: white !important; }
            /* The global html/body rules make body a viewport-height scroll
               box, so print only captured the visible window. Let the whole
               document flow onto the printed pages. */
            html, body, #root {
              height: auto !important;
              min-height: 0 !important;
              overflow: visible !important;
            }
            .poster-toolbar { display: none !important; }
            .poster-sheet {
              box-shadow: none !important;
              width: 210mm !important;
              min-height: 297mm !important;
              margin: 0 !important;
            }
          }
        `}
      </style>
    </div>
  );
}
