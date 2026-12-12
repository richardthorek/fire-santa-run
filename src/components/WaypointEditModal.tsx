import { useEffect, useRef, useState } from 'react';
import { COLORS } from '../utils/constants';

export interface WaypointEditModalProps {
  initialName: string;
  initialNotes: string;
  onSave: (values: { name: string; notes: string }) => void;
  onClose: () => void;
}

const TITLE_ID = 'waypoint-edit-title';

const fieldStyle = {
  width: '100%',
  padding: '0.75rem',
  border: '1px solid #e0e0e0',
  borderRadius: '8px',
  fontSize: '1rem',
  boxSizing: 'border-box' as const,
  fontFamily: 'inherit',
};

const labelStyle = { display: 'block', marginBottom: '0.5rem', fontWeight: 600, fontSize: '0.875rem' };

/**
 * Edit a stop's name and notes. Behaves like ShareModal: a labelled modal
 * dialog, Escape closes, Tab stays inside, and focus returns to whatever
 * opened it (the stop's edit button).
 */
export function WaypointEditModal({ initialName, initialNotes, onSave, onClose }: WaypointEditModalProps) {
  const [name, setName] = useState(initialName);
  const [notes, setNotes] = useState(initialNotes);
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    nameRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus?.();
    };
  }, []);

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0,0,0,0.5)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 2000,
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={TITLE_ID}
        style={{
          backgroundColor: 'white',
          padding: '2rem',
          borderRadius: '16px',
          maxWidth: '500px',
          width: '90%',
          boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
        }}
      >
        <h3 id={TITLE_ID} style={{ margin: '0 0 1.5rem 0' }}>Edit stop</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSave({ name, notes });
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '1.5rem' }}>
            <div>
              <label htmlFor="waypoint-edit-name" style={labelStyle}>Name</label>
              <input
                id="waypoint-edit-name"
                ref={nameRef}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Town Square"
                style={fieldStyle}
              />
            </div>
            <div>
              <label htmlFor="waypoint-edit-notes" style={labelStyle}>Notes</label>
              <textarea
                id="waypoint-edit-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Any additional notes..."
                rows={3}
                style={{ ...fieldStyle, resize: 'vertical' }}
              />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '0.75rem 1.5rem',
                border: '1px solid #e0e0e0',
                borderRadius: '8px',
                background: 'white',
                color: 'var(--neutral-900)',
                cursor: 'pointer',
                fontWeight: 500,
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              style={{
                padding: '0.75rem 1.5rem',
                border: 'none',
                borderRadius: '8px',
                backgroundColor: COLORS.fireRed,
                color: 'white',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
