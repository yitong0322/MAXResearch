// A small menu at a point of the window (right-click, or a row's ⋯ button). Arrows move, Enter picks, Esc, Tab
// and a press outside close it. Kept inside the window when opened near an edge. Items may come in groups under a small
// heading (the chat's model picker: one group per account), and be choices of which one is checked.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';

export interface ContextMenuItem {
  label: string;
  danger?: boolean;
  /** Items next to each other with the same group stand under it as a heading. */
  group?: string;
  /** A choice of one among several: whether it is the one chosen. */
  checked?: boolean;
  onSelect(): void;
}

const ITEM = '[role="menuitem"], [role="menuitemradio"]';

export interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose(): void;
  /** Opens upwards from `y` (its bottom edge at `y`): for a button at the bottom of the window (the chat's model). */
  above?: boolean;
}

const MARGIN = 8;

export function ContextMenu({ x, y, items, onClose, above = false }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  const close = useRef(onClose);
  close.current = onClose;

  // Move it left / up when it would stick out of the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setAt({
      left: Math.max(MARGIN, Math.min(x, window.innerWidth - width - MARGIN)),
      top: Math.max(MARGIN, Math.min(above ? y - height : y, window.innerHeight - height - MARGIN)),
    });
  }, [x, y, items.length, above]);

  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (ref.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? ref.current?.querySelector<HTMLElement>(ITEM))?.focus();
    const outside = (e: Event) => {
      if (!(e.target instanceof Node) || !ref.current?.contains(e.target)) close.current();
    };
    const away = () => close.current();
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('wheel', outside, true);
    window.addEventListener('blur', away);
    window.addEventListener('resize', away);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('wheel', outside, true);
      window.removeEventListener('blur', away);
      window.removeEventListener('resize', away);
      // back to where the keyboard was, unless what was picked has taken the focus itself (a name field, a dialog)
      const active = document.activeElement;
      if (before?.isConnected && (!active || active === document.body || !active.isConnected)) before.focus();
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    const list = Array.from(ref.current?.querySelectorAll<HTMLElement>(ITEM) ?? []);
    const index = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      list[(index + step + list.length) % list.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      list[e.key === 'Home' ? 0 : list.length - 1]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      onClose();
    }
  };

  return createPortal(
    <div
      ref={ref}
      role="menu"
      className="nokey"
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: 'fixed',
        left: at.left,
        top: at.top,
        zIndex: 80,
        minWidth: 148,
        padding: 4,
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        background: 'var(--sk-card)',
        border: 'var(--sk-glass-border-outer)',
        borderRadius: 'var(--sk-radius-input)',
        boxShadow: 'var(--sk-shadow-pill)',
      }}
    >
      {groupsOf(items).map(({ group, items: inGroup }, g) => {
        const buttons = inGroup.map(({ item, index }) => (
          <button
            key={index}
            type="button"
            role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={item.checked}
            tabIndex={-1}
            className="lib-menu-item sk-text-caption"
            onClick={() => {
              // close first: the menu hands the focus back, then what was picked may take it
              onClose();
              item.onSelect();
            }}
            style={{ color: item.danger ? 'var(--sk-danger)' : 'var(--sk-ink)', ...(item.checked === undefined ? {} : { display: 'flex', alignItems: 'center', gap: 6 }) }}
          >
            {item.checked === undefined ? null : <Check size={14} aria-hidden style={{ flex: 'none', visibility: item.checked ? 'visible' : 'hidden', color: 'var(--sk-primary)' }} />}
            {item.label}
          </button>
        ));
        return group ? (
          <div key={`g${g}`} role="group" aria-label={group} style={{ display: 'flex', flexDirection: 'column' }}>
            <div aria-hidden className="sk-text-tag" style={{ padding: '6px 10px 2px', color: 'var(--sk-ink2)' }}>
              {group}
            </div>
            {buttons}
          </div>
        ) : (
          buttons
        );
      })}
    </div>,
    document.body,
  );
}

/** Items next to each other with the same group, in order; those of none each alone. */
function groupsOf(items: ContextMenuItem[]): Array<{ group: string | undefined; items: Array<{ item: ContextMenuItem; index: number }> }> {
  const out: Array<{ group: string | undefined; items: Array<{ item: ContextMenuItem; index: number }> }> = [];
  items.forEach((item, index) => {
    const last = out.at(-1);
    if (last && item.group !== undefined && last.group === item.group) last.items.push({ item, index });
    else out.push({ group: item.group, items: [{ item, index }] });
  });
  return out;
}
