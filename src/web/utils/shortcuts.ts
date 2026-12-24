// Global canvas keyboard shortcuts and the guard that keeps them out of text fields.
//   1 2 3      the three views: the whole file, boxes in boxes, the tree
//   [ ]        less text, more text (Topic / Takeaway / Full)
//   N          a note about what one is reading (useCanvasKeys, with the keys that move the window)
//   L          linking two cards, or a figure and a card (useCanvasKeys)
//   ⌘K / ⌘F    open global search
//   ⌘Z / ⌘⇧Z   undo / redo (Ctrl on non-Mac; Ctrl+Y also redoes)
// While focus is in an input, textarea, select or contenteditable element every shortcut is ignored,
// so the browser's own typing and text undo keep working. While something is opened large over the canvas (a card to
// read closely, a figure) the view behind it stays as it is; undo still takes back what one has marked there.
import { useEffect, useRef } from 'react';
import { PAPER_VIEWS, TEXT_LEVELS, type PaperView } from '../../shared/types';
import { useWorkspaceStore } from '../store/workspaceStore';

/** True when a key event on `target` belongs to text editing and must not trigger canvas shortcuts. */
export function shouldIgnoreCanvasShortcut(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  const el = target as HTMLElement;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  // jsdom and detached nodes do not compute isContentEditable; check the attribute chain ourselves.
  const editable = el.closest('[contenteditable]');
  if (editable && editable.getAttribute('contenteditable') !== 'false') return true;
  if (el.closest('[role="textbox"], [role="searchbox"]')) return true;
  return false;
}

export type CanvasShortcut =
  | { kind: 'view'; view: PaperView }
  /** One step: 1 for more text, -1 for less. */
  | { kind: 'text'; step: 1 | -1 }
  | { kind: 'search' }
  | { kind: 'undo' }
  | { kind: 'redo' };

type KeyLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'target'>;

/** Map a key event to a canvas shortcut, or null. Applies shouldIgnoreCanvasShortcut. */
export function matchCanvasShortcut(e: KeyLike): CanvasShortcut | null {
  if (shouldIgnoreCanvasShortcut(e.target)) return null;
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (mod && !e.altKey) {
    if (key === 'k' || key === 'f') return { kind: 'search' };
    if (key === 'z') return e.shiftKey ? { kind: 'redo' } : { kind: 'undo' };
    if (key === 'y' && e.ctrlKey && !e.metaKey) return { kind: 'redo' };
    return null;
  }
  if (mod || e.altKey) return null;
  const view = PAPER_VIEWS[Number(key) - 1];
  if (view) return { kind: 'view', view };
  if (key === '[' || key === ']') return { kind: 'text', step: key === ']' ? 1 : -1 };
  return null;
}

export interface CanvasShortcutHandlers {
  onOpenSearch?: () => void;
  /** When false the listener is not installed (e.g. while a modal owns the keyboard). */
  enabled?: boolean;
}

/** Install the global shortcuts on `window`. The views, the amount of text and undo/redo act on the workspace store. */
export function useCanvasShortcuts(handlers: CanvasShortcutHandlers = {}): void {
  const ref = useRef(handlers);
  ref.current = handlers;
  const enabled = handlers.enabled ?? true;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const action = matchCanvasShortcut(e);
      if (!action) return;
      if ((action.kind === 'view' || action.kind === 'text') && document.querySelector('[aria-modal="true"]')) return;
      const store = useWorkspaceStore.getState();
      switch (action.kind) {
        case 'view':
          if (!store.snapshot) return;
          store.setView(action.view);
          break;
        case 'text': {
          if (!store.snapshot) return;
          const { view, views } = store.snapshot.workspace;
          const level = TEXT_LEVELS[TEXT_LEVELS.indexOf(views[view].level) - action.step];
          if (level) store.setLevel(level);
          break;
        }
        case 'undo':
          store.undo();
          break;
        case 'redo':
          store.redo();
          break;
        case 'search':
          if (!ref.current.onOpenSearch) return;
          ref.current.onOpenSearch();
          break;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
