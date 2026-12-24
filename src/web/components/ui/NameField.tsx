// The text field a name turns into where it stands, while one gives it another. Enter and a press elsewhere keep what is
// written, Esc gives up.
import { useLayoutEffect, useRef, type CSSProperties } from 'react';

const NAME_MAX = 200;

export interface NameFieldProps {
  initial: string;
  onCommit(value: string, how: 'enter' | 'blur'): void;
  onCancel(): void;
  /** Nothing around it scrolls to show it: what it is on goes there itself. */
  preventScroll?: boolean;
  style?: CSSProperties;
}

export function NameField({ initial, onCommit, onCancel, preventScroll, style }: NameFieldProps) {
  const ref = useRef<HTMLInputElement>(null);
  const ended = useRef(false);
  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll });
    ref.current?.select();
  }, [preventScroll]);
  const end = (how: () => void) => {
    if (ended.current) return; // Enter already ended it: the blur that follows must not end it again
    ended.current = true;
    how();
  };
  return (
    <input
      ref={ref}
      aria-label="名称"
      defaultValue={initial}
      maxLength={NAME_MAX}
      spellCheck={false}
      autoComplete="off"
      className="sk-text-caption"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation(); // typing here is typing: arrows, Delete and F2 are not commands for what is around it
        if (e.nativeEvent.isComposing || e.keyCode === 229) return; // Enter that picks an input-method candidate
        if (e.key === 'Enter') {
          e.preventDefault();
          const value = e.currentTarget.value;
          end(() => onCommit(value, 'enter'));
        } else if (e.key === 'Escape') {
          e.preventDefault();
          end(onCancel);
        }
      }}
      onBlur={(e) => {
        const value = e.currentTarget.value;
        end(() => onCommit(value, 'blur'));
      }}
      style={{
        flex: 1,
        minWidth: 0,
        height: 24,
        boxSizing: 'border-box',
        padding: '0 6px',
        border: '1px solid var(--sk-primary-solid)',
        borderRadius: 'var(--sk-radius-list-icon)',
        outline: 'none',
        background: 'var(--sk-card)',
        color: 'var(--sk-ink)',
        fontFamily: 'inherit',
        ...style,
      }}
    />
  );
}
