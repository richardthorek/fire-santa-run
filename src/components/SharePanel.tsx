/**
 * SharePanel component
 * Displays the shareable link, QR code, and a copyable share message
 * For published routes only
 */

import { useState, useRef, useEffect } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { COLORS, FLOATING_PANEL } from '../utils/constants';
import type { Route } from '../types';

export interface SharePanelProps {
  route: Route;
  showPrintButton?: boolean;
  compact?: boolean;
}

export function SharePanel({ route, showPrintButton = true, compact = false }: SharePanelProps) {
  const [copySuccess, setCopySuccess] = useState(false);
  const [copyTextSuccess, setCopyTextSuccess] = useState(false);
  const qrRef = useRef<HTMLDivElement>(null);

  const shareableLink = route.shareableLink || `${window.location.origin}/track/${route.id}`;

  // Reset copy success message after 2 seconds
  useEffect(() => {
    if (copySuccess) {
      const timer = setTimeout(() => setCopySuccess(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [copySuccess]);

  useEffect(() => {
    if (copyTextSuccess) {
      const timer = setTimeout(() => setCopyTextSuccess(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [copyTextSuccess]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareableLink);
      setCopySuccess(true);
    } catch (err) {
      console.error('Failed to copy:', err);
      // Fallback for older browsers
      const textArea = document.createElement('textarea');
      textArea.value = shareableLink;
      textArea.style.position = 'fixed';
      textArea.style.opacity = '0';
      document.body.appendChild(textArea);
      textArea.select();
      try {
        document.execCommand('copy');
        setCopySuccess(true);
      } catch (fallbackErr) {
        console.error('Fallback copy failed:', fallbackErr);
      }
      document.body.removeChild(textArea);
    }
  };

  const handleDownloadQR = () => {
    const canvas = qrRef.current?.querySelector('canvas');
    if (!canvas) return;

    // Create a larger canvas with padding and branding
    const size = 400;
    const padding = 40;
    const brandingHeight = 80;
    const totalHeight = size + padding * 2 + brandingHeight;

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = size + padding * 2;
    exportCanvas.height = totalHeight;
    const ctx = exportCanvas.getContext('2d');
    
    if (!ctx) return;

    // White background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

    // Add branding text at top
    ctx.fillStyle = COLORS.fireRed;
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🎅 Fire Santa Run', exportCanvas.width / 2, 40);

    ctx.fillStyle = COLORS.neutral700;
    ctx.font = '16px sans-serif';
    ctx.fillText(route.name, exportCanvas.width / 2, 65);

    // Draw QR code
    ctx.drawImage(canvas, padding, brandingHeight + padding, size, size);

    // Add link text at bottom (truncated if too long)
    ctx.fillStyle = COLORS.neutral700;
    ctx.font = '12px monospace';
    ctx.textAlign = 'center';
    const linkText = shareableLink.length > 50 
      ? shareableLink.substring(0, 47) + '...' 
      : shareableLink;
    ctx.fillText(linkText, exportCanvas.width / 2, totalHeight - 15);

    // Download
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

  // Plain-text summary the organiser can paste into any app (SMS, email, group chat, post).
  const runDate = new Date(`${route.date}T00:00:00`);
  const whenText = Number.isNaN(runDate.getTime())
    ? `${route.date} at ${route.startTime}`
    : `${runDate.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} at ${route.startTime}`;
  const shareText = [
    `🎅 Track Santa live for ${route.name}!`,
    `When: ${whenText}`,
    `Follow the run: ${shareableLink}`,
  ].join('\n');

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopyTextSuccess(true);
    } catch (err) {
      console.error('Failed to copy share text:', err);
    }
  };

  return (
    <div style={{
      backgroundColor: 'white',
      borderRadius: FLOATING_PANEL.borderRadius.standard,
      padding: compact ? '1rem' : '1.5rem',
      boxShadow: FLOATING_PANEL.shadow.standard,
    }}>
      <h3 style={{ 
        margin: 0,
        marginBottom: '1rem',
        color: COLORS.neutral900,
        fontSize: compact ? '1rem' : '1.25rem',
      }}>
        🎁 Share Your Route
      </h3>

      {/* QR Code */}
      <div ref={qrRef} style={{
        textAlign: 'center',
        marginBottom: '1.5rem',
      }}>
        <div style={{
          display: 'inline-block',
          padding: '1rem',
          backgroundColor: 'white',
          borderRadius: '12px',
          border: `2px solid ${COLORS.neutral200}`,
        }}>
          <QRCodeCanvas
            value={shareableLink}
            size={compact ? 150 : 200}
            level="H"
            includeMargin={true}
          />
        </div>
      </div>

      {/* Link Display */}
      <div style={{
        backgroundColor: COLORS.neutral100,
        padding: '0.75rem',
        borderRadius: '8px',
        marginBottom: '1rem',
        display: 'flex',
        alignItems: 'center',
        gap: '0.5rem',
      }}>
        <input
          type="text"
          value={shareableLink}
          readOnly
          style={{
            flex: 1,
            border: 'none',
            backgroundColor: 'transparent',
            color: COLORS.neutral900,
            fontSize: '0.875rem',
            fontFamily: 'monospace',
            outline: 'none',
          }}
        />
        <button
          onClick={handleCopyLink}
          style={{
            padding: '0.5rem 1rem',
            backgroundColor: copySuccess ? COLORS.christmasGreenText : COLORS.oceanBlueText,
            color: 'white',
            border: 'none',
            borderRadius: '8px',
            fontSize: '0.875rem',
            fontWeight: 600,
            cursor: 'pointer',
            transition: 'all 0.2s',
            whiteSpace: 'nowrap',
          }}
        >
          {copySuccess ? '✓ Copied!' : '📋 Copy'}
        </button>
      </div>

      {/* Action Buttons */}
      <div style={{
        display: 'flex',
        gap: '0.5rem',
        marginBottom: '1rem',
        flexWrap: 'wrap',
      }}>
        <button
          onClick={handleDownloadQR}
          style={{
            flex: 1,
            minWidth: '140px',
            padding: '0.75rem 1rem',
            backgroundColor: COLORS.fireRed,
            color: 'white',
            border: 'none',
            borderRadius: FLOATING_PANEL.borderRadius.button,
            fontSize: '0.875rem',
            fontWeight: 600,
            cursor: 'pointer',
            transition: 'transform 0.2s',
          }}
          onMouseEnter={(e) => e.currentTarget.style.transform = 'translateY(-2px)'}
          onMouseLeave={(e) => e.currentTarget.style.transform = 'translateY(0)'}
        >
          ⬇️ Download QR
        </button>
        {showPrintButton && (
          <button
            // Full A4 poster page (brigade branding + big QR) — replaces the
            // old inline print view with a properly designed printable.
            onClick={() => window.open(`/routes/${route.id}/poster`, '_blank', 'noopener')}
            style={{
              flex: 1,
              minWidth: '140px',
              padding: '0.75rem 1rem',
              backgroundColor: COLORS.summerGold,
              color: COLORS.summerGoldInk,
              border: 'none',
              borderRadius: FLOATING_PANEL.borderRadius.button,
              fontSize: '0.875rem',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'transform 0.2s',
            }}
            onMouseEnter={(e) => e.currentTarget.style.transform = 'translateY(-2px)'}
            onMouseLeave={(e) => e.currentTarget.style.transform = 'translateY(0)'}
          >
            🖨️ Poster & QR
          </button>
        )}
      </div>

      {/* Copyable share message (works in any app; no platform-specific links) */}
      <div style={{
        borderTop: `1px solid ${COLORS.neutral200}`,
        paddingTop: '1rem',
      }}>
        <p style={{
          margin: 0,
          marginBottom: '0.5rem',
          color: COLORS.neutral700,
          fontSize: '0.875rem',
          fontWeight: 600,
        }}>
          Share message
        </p>
        <textarea
          readOnly
          value={shareText}
          rows={3}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            padding: '0.75rem',
            borderRadius: '8px',
            border: `1px solid ${COLORS.neutral200}`,
            backgroundColor: COLORS.neutral100,
            color: COLORS.neutral900,
            fontSize: '0.875rem',
            fontFamily: 'inherit',
            resize: 'vertical',
          }}
        />
        <button
          onClick={handleCopyText}
          style={{
            marginTop: '0.5rem',
            width: '100%',
            padding: '0.65rem 1rem',
            backgroundColor: copyTextSuccess ? COLORS.christmasGreenText : COLORS.oceanBlueText,
            color: 'white',
            border: 'none',
            borderRadius: FLOATING_PANEL.borderRadius.button,
            fontSize: '0.875rem',
            fontWeight: 600,
            cursor: 'pointer',
            transition: 'all 0.2s',
          }}
        >
          {copyTextSuccess ? '✓ Message copied!' : '📋 Copy message'}
        </button>
      </div>
    </div>
  );
}
