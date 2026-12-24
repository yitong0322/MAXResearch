// A question that needs a yes before something that cannot be undone. Starts on the safe answer; Esc and a click
// beside it mean no. Drawn over the whole window.
import { useEffect, useId, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { GlassSurface } from './GlassSurface';

export interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** The yes button is red: it deletes something. */
  danger?: boolean;
  onConfirm(): void;
  onCancel(): void;
}

const button: CSSProperties = {
  border: 'none',
  borderRadius: 'var(--sk-radius-input)',
  padding: '8px 14px',
  fontFamily: 'inherit',
  cursor: 'pointer',
};

export function ConfirmDialog({ title, message, confirmLabel, cancelLabel = '取消', danger = false, onConfirm, onCancel }: ConfirmDialogProps) {
  const titleId = useId();
  const messageId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => {
      // back to where the keyboard was, unless something else has taken the focus meanwhile
      const active = document.activeElement;
      if (before?.isConnected && (!active || active === document.body || !active.isConnected)) before.focus();
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation(); // keys pressed here answer the question; they are not shortcuts of what is behind it
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      (document.activeElement === cancelRef.current ? confirmRef : cancelRef).current?.focus();
    }
  };

  return createPortal(
    <div
      className="nokey"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      style={{ position: 'fixed', inset: 0, zIndex: 70, display: 'grid', placeItems: 'center', background: 'rgb(var(--sk-shadow-rgb) / 0.16)' }}
    >
      <GlassSurface
        solid
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        onKeyDown={onKeyDown}
        style={{ width: 'min(400px, calc(100vw - 32px))', padding: 20, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <h2 id={titleId} className="sk-text-body" style={{ margin: 0, fontWeight: 'var(--sk-weight-tag)', color: 'var(--sk-ink)', overflowWrap: 'anywhere' }}>
          {title}
        </h2>
        <p id={messageId} className="sk-text-caption" style={{ margin: 0, color: 'var(--sk-ink2)', overflowWrap: 'anywhere' }}>
          {message}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
          <button ref={cancelRef} type="button" onClick={onCancel} className="sk-pressable sk-text-caption" style={{ ...button, background: 'var(--sk-fill)', color: 'var(--sk-ink)' }}>
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            className="sk-pressable sk-text-caption"
            style={{
              ...button,
              fontWeight: 'var(--sk-weight-tag)',
              background: danger ? 'var(--sk-red-surface)' : 'var(--sk-primary-fill)',
              color: danger ? 'var(--sk-danger)' : 'var(--sk-on-primary-fill)',
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </GlassSurface>
    </div>,
    document.body,
  );
}
