// Small SmartKit controls shared by the workbench panels: 44px glass toolbar buttons, primary / plain buttons,
// icon buttons, a modal shell with a dimmed backdrop, notices and form inputs. Colors, sizes, radii and motion only
// come from smartkit-tokens.css variables.
import { useEffect, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { GlassSurface } from '../ui/GlassSurface';

export interface GlassPillButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Square 44px icon button instead of a text pill. */
  iconOnly?: boolean;
  /** Tint the label with the active nav color. */
  active?: boolean;
  /** Opaque: where pages pass under it. */
  solid?: boolean;
}

/** A 44px glass toolbar button (GlassSurface pill wrapping a native button). */
export function GlassPillButton({ iconOnly, active, solid, style, className, children, disabled, ...rest }: GlassPillButtonProps) {
  return (
    <GlassSurface radius="pill" shadow="pill" solid={solid} style={{ display: 'inline-flex', opacity: disabled ? 0.6 : 1, ...(active ? { background: 'var(--sk-nav-pill)' } : null) }}>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={active === undefined ? undefined : active}
        className={['sk-pressable sk-text-caption', className].filter(Boolean).join(' ')}
        style={{
          height: 'var(--sk-pills-height)',
          minWidth: 'var(--sk-pills-height)',
          padding: iconOnly ? 0 : '0 16px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          border: 'none',
          background: 'transparent',
          borderRadius: 'var(--sk-radius-pill)',
          fontFamily: 'inherit',
          fontWeight: active ? 'var(--sk-weight-tag)' : undefined,
          cursor: disabled ? 'default' : 'pointer',
          color: active ? 'var(--sk-nav-tab-on)' : 'var(--sk-ink2)',
          whiteSpace: 'nowrap',
          ...style,
        }}
        {...rest}
      >
        {children}
      </button>
    </GlassSurface>
  );
}

export function IconButton({ label, onClick, disabled, children, style }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode; style?: CSSProperties }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="sk-pressable"
      style={{
        border: 'none',
        background: 'transparent',
        color: 'var(--sk-ink2)',
        cursor: disabled ? 'default' : 'pointer',
        width: 32,
        height: 32,
        display: 'inline-grid',
        placeItems: 'center',
        borderRadius: 'var(--sk-radius-list-icon)',
        flex: 'none',
        ...style,
      }}
    >
      {children}
    </button>
  );
}

export function PrimaryButton({ onClick, disabled, children, type = 'button', style }: { onClick?: () => void; disabled?: boolean; children: ReactNode; type?: 'button' | 'submit'; style?: CSSProperties }) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className="sk-pressable sk-text-caption"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        border: 'none',
        borderRadius: 'var(--sk-radius-input)',
        padding: '0 14px',
        minHeight: 32,
        fontFamily: 'inherit',
        fontWeight: 'var(--sk-weight-tag)',
        background: disabled ? 'var(--sk-disabled)' : 'var(--sk-primary-fill)',
        color: disabled ? 'var(--sk-on-disabled)' : 'var(--sk-on-primary-fill)',
        boxShadow: 'var(--sk-shadow-button)',
        cursor: disabled ? 'default' : 'pointer',
        whiteSpace: 'nowrap',
        flex: 'none',
        ...style,
      }}
    >
      {children}
    </button>
  );
}

export function PlainButton({ onClick, disabled, children, title, style, ariaLabel }: { onClick: () => void; disabled?: boolean; children: ReactNode; title?: string; style?: CSSProperties; ariaLabel?: string }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
      className="sk-pressable sk-text-caption"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        border: '0.5px solid var(--sk-border)',
        borderRadius: 'var(--sk-radius-input)',
        padding: '0 10px',
        minHeight: 32,
        fontFamily: 'inherit',
        background: 'var(--sk-card)',
        color: disabled ? 'var(--sk-ink3)' : 'var(--sk-ink)',
        cursor: disabled ? 'default' : 'pointer',
        whiteSpace: 'nowrap',
        flex: 'none',
        ...style,
      }}
    >
      {children}
    </button>
  );
}

export const inputStyle: CSSProperties = {
  border: '0.5px solid var(--sk-border)',
  borderRadius: 'var(--sk-radius-input)',
  background: 'var(--sk-card)',
  color: 'var(--sk-ink)',
  padding: '8px 10px',
  fontFamily: 'inherit',
  fontSize: 'var(--sk-font-caption)',
  minWidth: 0,
  boxSizing: 'border-box',
};

export function TextInput({ value, onChange, style, ...rest }: { value: string; onChange: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return <input {...rest} value={value} onChange={(e) => onChange(e.target.value)} style={{ ...inputStyle, flex: 1, ...style }} />;
}

/** ok: done; error: it failed; warning: it works, but not all of it (the canvas is not being saved); info: to know. */
export type NoticeTone = 'ok' | 'error' | 'warning' | 'info';

const NOTICE_FAMILY: Record<NoticeTone, string> = { ok: 'green', error: 'red', warning: 'orange', info: 'blue' };

/** A message in a tone's light colour. `action`: one button at its right (重试, a close button). */
export function Notice({ tone, children, action, style }: { tone: NoticeTone; children: ReactNode; action?: ReactNode; style?: CSSProperties }) {
  const family = NOTICE_FAMILY[tone];
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className="sk-text-caption"
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        padding: '10px 12px',
        borderRadius: 'var(--sk-radius-input)',
        background: `var(--sk-${family}-surface)`,
        color: tone === 'error' ? 'var(--sk-danger)' : `var(--sk-${family}-text)`,
        ...style,
      }}
    >
      {/* a failed model call puts its reason on a line of its own; a long word in it wraps */}
      <span style={{ flex: 1, minWidth: 0, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{children}</span>
      {/* a 32-high shared button, over the padding so the note is no higher for it */}
      {action ? <span style={{ flex: 'none', display: 'flex', marginBlock: -7 }}>{action}</span> : null}
    </div>
  );
}

/** Dimmed backdrop + glass dialog. Escape and a click on the backdrop close it (unless `locked`). */
export function Modal({
  label,
  title,
  onClose,
  children,
  width = 640,
  locked = false,
  headerExtra,
  align = 'center',
}: {
  label: string;
  title?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  width?: number | string;
  locked?: boolean;
  headerExtra?: ReactNode;
  align?: 'center' | 'top';
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !locked) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, locked]);
  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !locked) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        display: 'flex',
        justifyContent: 'center',
        alignItems: align === 'top' ? 'flex-start' : 'center',
        paddingTop: align === 'top' ? '12vh' : 0,
        background: 'rgb(var(--sk-shadow-rgb) / 0.16)',
      }}
    >
      <GlassSurface
        solid
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="mx-pop-in"
        style={{
          width: typeof width === 'number' ? `min(${width}px, calc(100vw - 32px))` : width,
          maxHeight: '86vh',
          overflowY: 'auto',
          padding: title ? 24 : 0,
          boxSizing: 'border-box',
        }}
      >
        {title ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 16 }}>
            <h2 className="sk-text-number" style={{ margin: 0, flex: 1, color: 'var(--sk-ink)' }}>
              {title}
            </h2>
            {headerExtra}
            <IconButton label="关闭" onClick={onClose} disabled={locked}>
              <X size={18} />
            </IconButton>
          </div>
        ) : null}
        {children}
      </GlassSurface>
    </div>
  );
}

export function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section style={{ marginBottom: 18 }}>
      <h3 className="sk-text-tag" style={{ margin: '0 0 8px', color: 'var(--sk-ink2)' }}>
        {title}
      </h3>
      {children}
      {hint ? (
        <p className="sk-text-caption" style={{ margin: '6px 0 0', color: 'var(--sk-ink3)' }}>
          {hint}
        </p>
      ) : null}
    </section>
  );
}

/** Small capsule label (SmartTag, 22px). */
export function Tag({ children, family = 'gray', title }: { children: ReactNode; family?: string; title?: string }) {
  return (
    <span
      title={title}
      className="sk-text-mini"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        height: 22,
        padding: '0 8px',
        borderRadius: 'var(--sk-radius-pill)',
        background: `var(--sk-${family}-surface)`,
        color: `var(--sk-${family}-text)`,
        whiteSpace: 'nowrap',
        flex: 'none',
      }}
    >
      {children}
    </span>
  );
}

export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
