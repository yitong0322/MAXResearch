// Something that can be done, as a button in a row of them: its name, its picture, and the key that does the same.
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, type Ref, type RefObject } from 'react';
import { isForCanvas, keyboardOn } from './useCanvasKeys';

export interface Action {
  name: string;
  title: string;
  icon: LucideIcon;
  keys?: readonly string[];
  /** The picture says it alone. */
  bare?: boolean;
  act(): void;
}

export function ActionButton({ action: { name, title, icon: Icon, bare, act }, ref }: { action: Action; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={ref} type="button" title={title} {...(bare ? { 'data-icon': true, 'aria-label': name } : {})} onClick={act}>
      <Icon size={15} aria-hidden />
      {bare ? null : name}
    </button>
  );
}

/** Their keys, for as long as the row is there. `onOther` may take what is left. While the keyboard is on another piece
 * than the one the row is for, its keys are for that one. */
export function useActionKeys(root: RefObject<HTMLElement | null>, pieceId: string, actions: readonly Action[], onOther?: (key: string) => boolean): void {
  const latest = useRef({ actions, onOther });
  useEffect(() => {
    latest.current = { actions, onOther };
  });
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.shiftKey || !isForCanvas(e, root.current)) return;
      const on = keyboardOn(e).closest<HTMLElement>('.react-flow__node');
      if (on && on.dataset.id !== pieceId) return;
      const action = latest.current.actions.find((a) => a.keys?.includes(e.key));
      if (!action && !latest.current.onOther?.(e.key)) return;
      e.preventDefault();
      action?.act();
    };
    // before the keys that move the window
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [root, pieceId]);
}
