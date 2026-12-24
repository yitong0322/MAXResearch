// SmartKit SegmentedPills: 44px glass capsule track, 4px padding, the selected item is a raised pill
// (navPill background, navTabOn text, 0 4px 12px soft shadow) that slides to the one chosen. Keyboard: ←/→ move the
// selection.
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { GlassSurface } from './GlassSurface';

export interface PillOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Shown as a hint, e.g. "1". The parent decides how shortcuts are bound. */
  shortcut?: string;
  title?: string;
  /** Its name, where the label is only an icon. */
  ariaLabel?: string;
  /** Not to be chosen now; its title says why. */
  disabled?: boolean;
}

export interface SegmentedPillsProps<T extends string> {
  options: readonly PillOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  ariaLabel: string;
  /** 'regular' = 44px (SmartKit). 'compact' = 28px, for use inside cards. */
  size?: 'regular' | 'compact';
  /** At the end of the same capsule: a button that goes with what is chosen. */
  trailing?: ReactNode;
  /** Opaque: where pages pass under it. */
  solid?: boolean;
  className?: string;
}

export function SegmentedPills<T extends string>({ options, value, onChange, ariaLabel, size = 'regular', trailing, solid, className }: SegmentedPillsProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const compact = size === 'compact';
  const height = compact ? 28 : 'var(--sk-pills-height)';
  const pad = compact ? 2 : 'var(--sk-pills-padding)';
  const group = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);
  const at = options.findIndex((o) => o.value === value);

  // the raised pill lies under the one chosen, and slides there when another is
  useLayoutEffect(() => {
    const place = () => {
      const el = at < 0 ? null : refs.current[at];
      setThumb(el ? { left: el.offsetLeft, width: el.offsetWidth } : null);
    };
    place();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (group.current) watch?.observe(group.current);
    return () => watch?.disconnect();
  }, [at, options.length]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const i = Math.max(0, options.findIndex((o) => o.value === value));
    const step = e.key === 'ArrowRight' ? 1 : -1;
    let next = i;
    do next = (next + step + options.length) % options.length;
    while (options[next].disabled && next !== i);
    if (next === i) return;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };

  return (
    <GlassSurface
      radius="pill"
      solid={solid}
      className={['nodrag', className].filter(Boolean).join(' ')}
      style={{ display: 'inline-flex', alignItems: 'stretch', height, padding: pad, gap: 2, boxSizing: 'border-box' }}
    >
      <div ref={group} role="radiogroup" aria-label={ariaLabel} onKeyDown={onKeyDown} style={{ position: 'relative', display: 'flex', gap: 2 }}>
        <span
          aria-hidden
          className="sk-pills-thumb"
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: thumb?.left ?? 0,
            width: thumb?.width ?? 0,
            opacity: thumb ? 1 : 0,
            borderRadius: 'var(--sk-radius-pill)',
            background: 'var(--sk-nav-pill)',
            boxShadow: 'var(--sk-shadow-pill)',
            transition: 'left var(--sk-duration-in-page) var(--sk-ease), width var(--sk-duration-in-page) var(--sk-ease)',
            pointerEvents: 'none',
          }}
        />
        {options.map((o, i) => {
          const selected = o.value === value;
          return (
            <button
              key={o.value}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={o.ariaLabel}
              tabIndex={selected || (value === null && i === 0) ? 0 : -1}
              title={o.title ?? (o.shortcut ? `${typeof o.label === 'string' ? o.label : ''} (${o.shortcut})` : undefined)}
              disabled={o.disabled}
              onClick={() => onChange(o.value)}
              className="sk-pressable"
              style={{
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: 'none',
                cursor: o.disabled ? 'default' : 'pointer',
                opacity: o.disabled ? 0.4 : undefined,
                borderRadius: 'var(--sk-radius-pill)',
                padding: compact ? '0 10px' : '0 16px',
                fontFamily: 'inherit',
                fontSize: compact ? 'var(--sk-font-tag)' : 'var(--sk-font-caption)',
                fontWeight: selected ? 'var(--sk-weight-tag)' : 'var(--sk-weight-caption)',
                color: selected ? 'var(--sk-nav-tab-on)' : 'var(--sk-ink2)',
                background: 'transparent',
                transition: 'color var(--sk-duration-in-page) var(--sk-ease)',
                whiteSpace: 'nowrap',
              }}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      {trailing}
    </GlassSurface>
  );
}
