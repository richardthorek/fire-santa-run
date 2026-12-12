import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { DialogContext, type DialogApi } from './dialogContext';


/**
 * In-app replacement for window.confirm / window.alert / window.prompt.
 *
 * Browser-native dialogs can be suppressed or auto-answered (embedded browsers,
 * some in-app webviews, popup blockers), which silently cancels the action.
 * Everything that needs a yes/no, an acknowledgement, or a short note goes
 * through this instead, so it always shows and always returns an answer.
 */

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Use the destructive (red) style for the confirm button. */
  danger?: boolean;
}

export interface AlertOptions {
  title?: string;
  message: string;
  okLabel?: string;
}

export interface PromptOptions {
  title?: string;
  message: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

type ActiveDialog =
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (v: boolean) => void }
  | { kind: 'alert'; options: AlertOptions; resolve: () => void }
  | { kind: 'prompt'; options: PromptOptions; resolve: (v: string | null) => void };

export function DialogProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ActiveDialog | null>(null);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => setActive({ kind: 'confirm', options, resolve })),
    [],
  );
  const alert = useCallback(
    (options: AlertOptions | string) =>
      new Promise<void>((resolve) =>
        setActive({
          kind: 'alert',
          options: typeof options === 'string' ? { message: options } : options,
          resolve,
        }),
      ),
    [],
  );
  const prompt = useCallback(
    (options: PromptOptions) =>
      new Promise<string | null>((resolve) => setActive({ kind: 'prompt', options, resolve })),
    [],
  );

  const api: DialogApi = { confirm, alert, prompt };

  return (
    <DialogContext.Provider value={api}>
      {children}
      {active && <DialogView dialog={active} onClose={() => setActive(null)} />}
    </DialogContext.Provider>
  );
}

function DialogView({ dialog, onClose }: { dialog: ActiveDialog; onClose: () => void }) {
  const [value, setValue] = useState('');
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const titleId = 'app-dialog-title';
  const messageId = 'app-dialog-message';

  const cancel = useCallback(() => {
    if (dialog.kind === 'confirm') dialog.resolve(false);
    else if (dialog.kind === 'prompt') dialog.resolve(null);
    else dialog.resolve();
    onClose();
  }, [dialog, onClose]);

  const accept = useCallback(() => {
    if (dialog.kind === 'confirm') dialog.resolve(true);
    // Empty text is a valid answer (optional notes). Only Cancel returns null.
    else if (dialog.kind === 'prompt') dialog.resolve(value.trim());
    else dialog.resolve();
    onClose();
  }, [dialog, onClose, value]);

  // Focus the input (prompt) or the primary button, and close on Escape.
  useEffect(() => {
    if (dialog.kind === 'prompt') inputRef.current?.focus();
    else primaryRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [cancel, dialog.kind]);

  const { title, message } = dialog.options;
  const isDanger = dialog.kind === 'confirm' && dialog.options.danger;
  const confirmLabel =
    dialog.kind === 'alert'
      ? dialog.options.okLabel ?? 'OK'
      : dialog.options.confirmLabel ?? 'OK';
  const cancelLabel =
    dialog.kind === 'alert' ? null : dialog.options.cancelLabel ?? 'Cancel';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10000,
        background: 'rgba(14, 22, 38, 0.6)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) cancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        style={{
          background: '#fff',
          color: 'var(--ink, #1B2433)',
          borderRadius: '16px',
          maxWidth: '420px',
          width: '100%',
          padding: '1.25rem 1.25rem 1rem',
          boxShadow: '0 12px 40px rgba(0,0,0,0.3)',
        }}
      >
        <h2 id={titleId} style={{ margin: '0 0 0.5rem', fontSize: '1.125rem' }}>
          {title ?? (dialog.kind === 'alert' ? 'Heads up' : dialog.kind === 'prompt' ? 'Add a note' : 'Please confirm')}
        </h2>
        <p id={messageId} style={{ margin: '0 0 1rem', lineHeight: 1.5, whiteSpace: 'pre-line', fontSize: '0.95rem' }}>
          {message}
        </p>

        {dialog.kind === 'prompt' && (
          <input
            ref={inputRef}
            type="text"
            value={value}
            placeholder={dialog.options.placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') accept();
            }}
            aria-label={dialog.options.message}
            style={{
              width: '100%',
              padding: '0.6rem 0.75rem',
              border: '1.5px solid #C9CFDB',
              borderRadius: '10px',
              fontSize: '1rem',
              marginBottom: '1rem',
              boxSizing: 'border-box',
            }}
          />
        )}

        <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          {cancelLabel && (
            <button
              type="button"
              onClick={cancel}
              style={{
                padding: '0.7rem 1rem',
                minHeight: '44px',
                borderRadius: '10px',
                border: '1.5px solid #C9CFDB',
                background: '#fff',
                color: 'var(--ink, #1B2433)',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {cancelLabel}
            </button>
          )}
          <button
            ref={primaryRef}
            type="button"
            onClick={accept}
            style={{
              padding: '0.7rem 1rem',
              minHeight: '44px',
              borderRadius: '10px',
              border: 'none',
              background: isDanger ? '#B3261E' : 'var(--santa-red, #C8102E)',
              color: '#fff',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
