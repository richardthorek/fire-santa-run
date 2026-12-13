import { useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';

interface TrackingSheetProps {
  open: boolean;
  onToggle: () => void;
  /** The one status line. */
  status: ReactNode;
  /** Left side of the stops row, e.g. "First stop · Stop 1, 12:30 pm". */
  stopsSummary: ReactNode;
  /** The two pinned buttons. */
  actions: ReactNode;
  /** Shown under the buttons, e.g. a pin error. */
  afterActions?: ReactNode;
  /** Floats just above the sheet's top edge (Follow Santa). */
  floating?: ReactNode;
  /** The open sheet's scrolling content: stops, progress, notes, legal. */
  children: ReactNode;
  /**
   * 'sheet' (default): the phone bottom sheet. 'side': the desktop column
   * beside the map, always open, with no grabber or stops toggle.
   */
  layout?: 'sheet' | 'side';
}

/** Movement (px) below which a press on the grabber counts as a tap. */
const DRAG_THRESHOLD = 6;
/** Used until the collapsed sheet has been measured. */
const FALLBACK_COLLAPSED_HEIGHT = 262;

interface DragState {
  pointerId: number;
  startY: number;
  startHeight: number;
  collapsedHeight: number;
  expandedHeight: number;
  moved: boolean;
}

/**
 * Bottom sheet over the full-screen map. Collapsed, it shows the status line,
 * a stops row and two buttons (about 262px on a phone). Open, it grows to 60%
 * of the screen (more on a short, sideways phone; see index.css); the middle
 * scrolls and the buttons stay pinned at the bottom.
 *
 * The grabber is a button: tap, Enter or Space toggles the sheet, and the
 * grabber or the status line can be dragged up or down. A drag snaps to
 * collapsed or expanded at the midpoint.
 */
export function TrackingSheet(props: TrackingSheetProps) {
  return props.layout === 'side' ? <TrackingSidePanel {...props} /> : <TrackingBottomSheet {...props} />;
}

/**
 * Desktop: the same content as a fixed column on the right of the map, as on
 * the organiser's route page (map | details column, the column on the right,
 * the same width). It sits below the header, which spans both. The status
 * line and the stops heading stay at the top, the stop list scrolls and the
 * buttons stay pinned at the bottom.
 */
function TrackingSidePanel({ status, stopsSummary, actions, afterActions, floating, children }: TrackingSheetProps) {
  return (
    <section
      aria-label="Santa run status"
      className="tracking-panel"
      data-map-inset="right"
      style={{
        position: 'absolute',
        top: 'calc(56px + env(safe-area-inset-top, 0px))',
        right: 0,
        bottom: 0,
        width: 'var(--route-side-panel-width, 380px)',
        zIndex: 1000,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        padding: '0.75rem 1rem calc(0.75rem + env(safe-area-inset-bottom, 0px))',
        background: 'var(--surface-raised)',
        color: 'var(--ink, var(--neutral-900))',
        borderLeft: '1px solid var(--border-color, var(--hairline))',
        fontFamily: 'var(--font-body)',
      }}
    >
      {/* Follow Santa floats over the map, just left of the column. */}
      {floating && (
        <div style={{ position: 'absolute', bottom: '1.5rem', right: 'calc(100% + 0.75rem)' }}>{floating}</div>
      )}

      <div style={{ flexShrink: 0 }}>{status}</div>

      <h2
        style={{
          flexShrink: 0,
          minHeight: '48px',
          margin: 0,
          display: 'flex',
          alignItems: 'center',
          borderTop: '1px solid var(--border-color, rgba(0,0,0,0.1))',
          borderBottom: '1px solid var(--border-color, rgba(0,0,0,0.1))',
          fontSize: '0.875rem',
          fontWeight: 400,
          color: 'var(--ink, var(--neutral-900))',
        }}
      >
        <span style={{ minWidth: 0, flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {stopsSummary}
        </span>
      </h2>

      <div
        id="tracking-sheet-content"
        style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', paddingBottom: '0.5rem' }}
      >
        {children}
      </div>

      <div className="tracking-sheet-actions" style={{ flexShrink: 0, display: 'flex', gap: '0.625rem' }}>{actions}</div>
      {afterActions}
    </section>
  );
}

function TrackingBottomSheet({ open, onToggle, status, stopsSummary, actions, afterActions, floating, children }: TrackingSheetProps) {
  const sheetRef = useRef<HTMLElement>(null);
  const collapsedHeightRef = useRef(FALLBACK_COLLAPSED_HEIGHT);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const [dragHeight, setDragHeight] = useState<number | null>(null);

  // Remember the collapsed height, so a drag from open knows where "down" ends.
  useLayoutEffect(() => {
    if (!open && dragHeight === null && sheetRef.current) {
      const h = sheetRef.current.getBoundingClientRect().height;
      if (h > 0) collapsedHeightRef.current = h;
    }
  }, [open, dragHeight]);

  /** The open sheet's height, read from its CSS without flashing it open. */
  const expandedHeight = (sheet: HTMLElement): number => {
    const parent = sheet.parentElement?.getBoundingClientRect().height ?? window.innerHeight;
    if (open) return sheet.getBoundingClientRect().height;
    const short = typeof window.matchMedia === 'function' && window.matchMedia('(max-height: 500px)').matches;
    return short ? parent - 64 : parent * 0.6;
  };

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    const startHeight = sheet.getBoundingClientRect().height;
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeight,
      collapsedHeight: open ? collapsedHeightRef.current : startHeight,
      expandedHeight: expandedHeight(sheet),
      moved: false,
    };
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dy = e.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.abs(dy) < DRAG_THRESHOLD) return;
      drag.moved = true;
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // The pointer may already be gone; the drag still works without capture.
      }
    }
    const lo = Math.min(drag.collapsedHeight, drag.expandedHeight);
    const hi = Math.max(drag.collapsedHeight, drag.expandedHeight);
    setDragHeight(Math.min(hi, Math.max(lo, drag.startHeight - dy)));
  };

  const endDrag = (e: PointerEvent<HTMLElement>, cancelled = false) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (!drag.moved) return;
    // A drag ends with a click on the grabber; that click must not toggle again.
    suppressClickRef.current = true;
    window.setTimeout(() => { suppressClickRef.current = false; }, 0);
    const finalHeight = drag.startHeight - (e.clientY - drag.startY);
    const midpoint = (drag.collapsedHeight + drag.expandedHeight) / 2;
    setDragHeight(null);
    if (cancelled) return;
    const shouldOpen = finalHeight > midpoint;
    if (shouldOpen !== open) onToggle();
  };

  const onGrabberClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onToggle();
  };

  // Enter and Space come free with the button; arrows open and close too.
  const onGrabberKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if ((e.key === 'ArrowUp' && !open) || (e.key === 'ArrowDown' && open)) {
      e.preventDefault();
      onToggle();
    }
  };

  const dragHandlers = {
    onPointerDown,
    onPointerMove,
    onPointerUp: (e: PointerEvent<HTMLElement>) => endDrag(e),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => endDrag(e, true),
  };

  const dragging = dragHeight !== null;

  return (
    <section
      ref={sheetRef}
      aria-label="Santa run status"
      className="tracking-sheet"
      data-map-inset="bottom"
      data-open={open ? 'true' : 'false'}
      data-dragging={dragging ? 'true' : undefined}
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        maxWidth: '600px',
        margin: '0 auto',
        zIndex: 1000,
        boxSizing: 'border-box',
        // Open height comes from index.css (60%, or near full height on a
        // short screen); a drag sets it directly until the sheet snaps.
        height: dragging ? `${dragHeight}px` : undefined,
        display: 'flex',
        flexDirection: 'column',
        padding: '0 1rem calc(0.625rem + env(safe-area-inset-bottom, 0px))',
        background: 'var(--surface-raised)',
        color: 'var(--ink, var(--neutral-900))',
        borderRadius: '20px 20px 0 0',
        borderTop: '3px solid var(--summer-gold)',
        boxShadow: '0 -6px 24px rgba(0,0,0,0.25)',
        fontFamily: 'var(--font-body)',
      }}
    >
      {floating && (
        <div style={{ position: 'absolute', bottom: 'calc(100% + 0.75rem)', right: '0.75rem' }}>{floating}</div>
      )}

      <button
        type="button"
        className="btn-plain tracking-sheet-grabber"
        aria-label={open ? 'Collapse Santa’s route' : 'Expand Santa’s route'}
        aria-expanded={open}
        aria-controls="tracking-sheet-content"
        onClick={onGrabberClick}
        onKeyDown={onGrabberKeyDown}
        {...dragHandlers}
        style={{
          flexShrink: 0,
          width: '100%',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          padding: 0,
          border: 'none',
          background: 'none',
          cursor: dragging ? 'grabbing' : 'grab',
          touchAction: 'none',
        }}
      >
        <span aria-hidden="true" style={{ width: '40px', height: '5px', borderRadius: '3px', background: 'var(--neutral-600)', opacity: 0.6 }} />
      </button>

      {/* The status line can be dragged too; it does nothing on a plain tap. */}
      <div {...dragHandlers} style={{ flexShrink: 0, touchAction: 'none' }}>{status}</div>

      <button
        type="button"
        className="btn-plain tracking-sheet-stops-toggle"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls="tracking-sheet-content"
        style={{
          flexShrink: 0,
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          padding: 0,
          borderTop: '1px solid var(--border-color, rgba(0,0,0,0.1))',
          borderBottom: '1px solid var(--border-color, rgba(0,0,0,0.1))',
          fontSize: '0.875rem',
          color: 'var(--ink, var(--neutral-900))',
          textAlign: 'left',
          cursor: 'pointer',
        }}
      >
        <span style={{ minWidth: 0, flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {stopsSummary}
        </span>
        <span
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            gap: '0.35rem',
            fontWeight: 700,
            color: 'var(--summer-gold-text, var(--santa-red))',
          }}
        >
          {open ? 'Hide stops' : 'Show stops'}
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            style={{ transform: open ? 'rotate(0deg)' : 'rotate(180deg)', transition: 'transform 0.25s ease' }}
          >
            <path d="M4 6L8 10L12 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </button>

      <div
        id="tracking-sheet-content"
        hidden={!open}
        style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', paddingBottom: '0.5rem' }}
      >
        {children}
      </div>

      <div className="tracking-sheet-actions" style={{ flexShrink: 0, display: 'flex', gap: '0.625rem' }}>{actions}</div>
      {afterActions}
    </section>
  );
}
