/**
 * SharePanel component
 * Family-first sharing for a published route: a native share sheet (or copy
 * when the browser has none), the link, a ready-to-paste message and a QR
 * code. Organisers additionally get the printable poster and QR download.
 */

import { useState, useRef, useEffect } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { Share2, Copy, Check, Download, Printer } from 'lucide-react';
import { Button } from './ui/Button';
import { buildShareMessage } from '../utils/shareMessage';
import type { Route } from '../types';

export type ShareAudience = 'family' | 'organiser';

export interface SharePanelProps {
  route: Route;
  /** 'organiser' adds the poster and QR download. Defaults to 'family'. */
  audience?: ShareAudience;
  /** @deprecated use `audience="organiser"`; kept so older callers compile. */
  showPrintButton?: boolean;
  compact?: boolean;
}

type CopyTarget = 'link' | 'message' | null;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for browsers without the async clipboard API.
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.opacity = '0';
    document.body.appendChild(textArea);
    textArea.select();
    let ok: boolean;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    document.body.removeChild(textArea);
    return ok;
  }
}

/** Read a design token for canvas drawing, which can't use CSS variables. */
function tokenValue(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

export function SharePanel({ route, audience, showPrintButton, compact = false }: SharePanelProps) {
  const isOrganiser = (audience ?? (showPrintButton ? 'organiser' : 'family')) === 'organiser';
  const [copied, setCopied] = useState<CopyTarget>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const qrRef = useRef<HTMLDivElement>(null);

  const shareableLink = route.shareableLink || `${window.location.origin}/track/${route.id}`;
  const shareText = buildShareMessage(route, shareableLink);
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  // Clear the "Copied!" state after 2 seconds.
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const handleCopy = async (target: Exclude<CopyTarget, null>) => {
    const ok = await copyText(target === 'link' ? shareableLink : shareText);
    if (ok) {
      setCopied(target);
      setStatusMessage(target === 'link' ? 'Link copied!' : 'Message copied!');
    } else {
      setStatusMessage('Could not copy. Select the text and copy it yourself.');
    }
  };

  const handleShare = async () => {
    if (!canNativeShare) {
      await handleCopy('message');
      return;
    }
    try {
      // The link is already in the text; passing `url` too makes some share
      // targets paste it twice, so only text and title are sent.
      await navigator.share({ title: `Track Santa: ${route.name}`, text: shareText });
    } catch (err) {
      // The person closed the share sheet: nothing to do.
      if (err instanceof DOMException && err.name === 'AbortError') return;
      await handleCopy('message');
    }
  };

  const handleDownloadQR = () => {
    const canvas = qrRef.current?.querySelector('canvas');
    if (!canvas) return;

    // Larger canvas with padding and branding
    const size = 400;
    const padding = 40;
    const brandingHeight = 80;
    const totalHeight = size + padding * 2 + brandingHeight;

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = size + padding * 2;
    exportCanvas.height = totalHeight;
    const ctx = exportCanvas.getContext('2d');
    if (!ctx) return;

    // The download is a printable image: always light, whatever the theme.
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

    ctx.fillStyle = tokenValue('--santa-red', '#D8232A');
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🎅 Fire Santa Run', exportCanvas.width / 2, 40);

    ctx.fillStyle = '#55607A';
    ctx.font = '16px sans-serif';
    ctx.fillText(route.name, exportCanvas.width / 2, 65);

    ctx.drawImage(canvas, padding, brandingHeight + padding, size, size);

    ctx.font = '12px monospace';
    const linkText = shareableLink.length > 50 ? shareableLink.substring(0, 47) + '...' : shareableLink;
    ctx.fillText(linkText, exportCanvas.width / 2, totalHeight - 15);

    exportCanvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = `santa-run-${route.id}-qr.png`;
      link.href = url;
      link.click();
      URL.revokeObjectURL(url);
    });
  };

  const labelStyle: React.CSSProperties = {
    margin: 0,
    marginBottom: '0.5rem',
    color: 'var(--slate-500)',
    fontSize: '0.875rem',
    fontWeight: 600,
  };

  return (
    <div
      style={{
        backgroundColor: 'var(--surface-raised)',
        color: 'var(--ink)',
        borderRadius: 'var(--radius-lg)',
        padding: compact ? '1rem' : '1.5rem',
        boxShadow: 'var(--shadow-md)',
      }}
    >
      <h3
        style={{
          margin: 0,
          marginBottom: '0.25rem',
          paddingRight: '3rem', // room for the modal's close button
          color: 'var(--ink)',
          fontSize: compact ? '1rem' : '1.25rem',
        }}
      >
        {isOrganiser ? 'Share your route' : 'Share with family and friends'}
      </h3>
      <p style={{ margin: 0, marginBottom: '1rem', color: 'var(--slate-500)', fontSize: '0.875rem' }}>
        Send the live tracker so everyone can see where Santa is.
      </p>

      {/* Screen-reader announcement for copy results. */}
      <p role="status" aria-live="polite" className="sr-only">
        {statusMessage}
      </p>

      {/* Primary action: native share sheet, or copy where there isn't one. */}
      <Button
        variant="primary"
        size="lg"
        fullWidth
        onClick={handleShare}
        icon={canNativeShare ? <Share2 size={20} /> : copied === 'message' ? <Check size={20} /> : <Copy size={20} />}
      >
        {canNativeShare ? 'Share' : copied === 'message' ? 'Copied!' : 'Copy message to share'}
      </Button>

      {/* Link: wraps instead of being cut off on narrow phones. */}
      <div style={{ marginTop: '1.25rem' }}>
        <p id="share-link-label" style={labelStyle}>
          Tracker link
        </p>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '0.5rem',
            backgroundColor: 'var(--paper)',
            border: '1px solid var(--hairline)',
            borderRadius: 'var(--radius-sm)',
            padding: '0.5rem 0.5rem 0.5rem 0.75rem',
          }}
        >
          <code
            aria-labelledby="share-link-label"
            style={{
              flex: '1 1 12rem',
              minWidth: 0,
              overflowWrap: 'anywhere',
              fontFamily: 'var(--font-mono)',
              fontSize: '0.875rem',
              color: 'var(--ink)',
              userSelect: 'all',
            }}
          >
            {shareableLink}
          </code>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => handleCopy('link')}
            icon={copied === 'link' ? <Check size={16} /> : <Copy size={16} />}
            aria-label={copied === 'link' ? 'Link copied' : 'Copy link'}
          >
            {copied === 'link' ? 'Copied!' : 'Copy link'}
          </Button>
        </div>
      </div>

      {/* Ready-to-paste message. Its own copy button only appears when the
          primary button opens the share sheet; otherwise that button copies it. */}
      <div style={{ marginTop: '1.25rem' }}>
        <label htmlFor={`share-message-${route.id}`} style={{ ...labelStyle, display: 'block' }}>
          Message
        </label>
        <textarea
          id={`share-message-${route.id}`}
          readOnly
          value={shareText}
          rows={3}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            padding: '0.75rem',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--hairline)',
            backgroundColor: 'var(--paper)',
            color: 'var(--ink)',
            fontSize: '0.875rem',
            fontFamily: 'inherit',
            resize: 'vertical',
          }}
        />
        {canNativeShare && (
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            onClick={() => handleCopy('message')}
            icon={copied === 'message' ? <Check size={16} /> : <Copy size={16} />}
            style={{ marginTop: '0.5rem' }}
          >
            {copied === 'message' ? 'Copied!' : 'Copy message'}
          </Button>
        )}
      </div>

      {/* QR code: handy for showing a neighbour's phone. */}
      <div ref={qrRef} style={{ textAlign: 'center', marginTop: '1.25rem' }}>
        <div
          style={{
            display: 'inline-block',
            padding: '0.75rem',
            backgroundColor: '#FFFFFF', // QR codes need a light background to scan
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--hairline)',
          }}
        >
          <QRCodeCanvas
            value={shareableLink}
            size={compact ? 140 : 168}
            level="H"
            includeMargin={true}
            aria-label={`QR code for ${shareableLink}`}
            role="img"
          />
        </div>
      </div>

      {/* Organiser-only: printable material, kept secondary. */}
      {isOrganiser && (
        <div style={{ marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--hairline)' }}>
          <p style={labelStyle}>For printing</p>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => window.open(`/routes/${route.id}/poster`, '_blank', 'noopener')}
              icon={<Printer size={16} />}
              style={{ flex: '1 1 140px' }}
            >
              Poster &amp; QR
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDownloadQR}
              icon={<Download size={16} />}
              style={{ flex: '1 1 140px' }}
            >
              Download QR
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
