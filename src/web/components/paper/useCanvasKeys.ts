// Reading with the keyboard: arrows, Page Up and Down, the space bar, Home and End move the window, as in any document.
// N writes a note about what one is reading, or about the words that are selected; after L one presses two cards that
// belong together, or a figure and a card. (What is picked has keys of its own: Action.tsx.)
import { useReactFlow } from '@xyflow/react';
import { useEffect, type RefObject } from 'react';
import { canLink, startLinking, stopLinking, useLinking } from '../../store/linking';
import { pickBoxes, pickSection } from '../../store/picked';
import { selectNothing, useSelected } from '../../store/selected';
import { useSight } from '../../store/sight';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { shouldIgnoreCanvasShortcut } from '../../utils/shortcuts';
import { idOf, type Item } from '../../views/layout';
import { linkEnd } from '../../views/links';
import { besidePage } from '../../views/spots';
import { ROOM, type Stage } from '../../views/stage';
import { addAbout, addForPage, addNote, selectedHome } from '../shared/boxActions';
import { letGo, pressCard } from '../shared/linkActions';
import type { Drawn } from './useDrawn';

const STEP = 60;
const PAGE_MS = 200;
/** Controls that use these keys themselves. */
const OWN_KEYS = 'button, a, summary, [role="tree"], [role="menu"], [role="radiogroup"], [role="dialog"], [role="slider"], [role="separator"]';

/** One does not write, and no dialog is open. */
const isFree = (e: KeyboardEvent): boolean =>
  !(e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || shouldIgnoreCanvasShortcut(e.target)) && !document.querySelector('[aria-modal="true"]');

/** What the keyboard is on: the page as a whole when it is on nothing. */
export const keyboardOn = ({ target }: KeyboardEvent): Element => (target instanceof Element ? target : document.body);

/** After a press with the mouse: the keys are for what it picked, not for what was pressed. */
export function freeKeys(): void {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

/** Nor has what the keyboard is on a use for the key itself. */
export function isForCanvas(e: KeyboardEvent, root: HTMLElement | null): boolean {
  const on = keyboardOn(e);
  return isFree(e) && (on === document.body || (!!root?.contains(on) && !on.closest(OWN_KEYS)));
}

/** As a press on it does. */
function pick(item: Item): void {
  if (item.kind === 'card' || item.kind === 'extra') pickBoxes([item.id]);
  else if (item.kind === 'frame' || item.kind === 'label' || item.kind === 'root') pickSection(idOf(item));
}

/** How far the content moves for a key, in pixels of the window; null for a key that is not for reading. */
export function moveOf({ key, shiftKey }: Pick<KeyboardEvent, 'key' | 'shiftKey'>, stage: Stage): { x: number; y: number; far: boolean } | null {
  const page = stage.h - ROOM.top - ROOM.bottom - 40; // a little of the last window stays to find one's place by
  const by = (x: number, y: number, far = false) => ({ x, y, far });
  switch (key) {
    case 'ArrowUp': return by(0, STEP);
    case 'ArrowDown': return by(0, -STEP);
    case 'ArrowLeft': return by(STEP, 0);
    case 'ArrowRight': return by(-STEP, 0);
    case 'PageUp': return by(0, page, true);
    case 'PageDown': return by(0, -page, true);
    case ' ': return by(0, shiftKey ? page : -page, true);
    case 'Home': return by(0, 1e7, true);
    case 'End': return by(0, -1e7, true);
    default: return null;
  }
}

/** For the page one is reading, at the height `y` one is looking at; in a file without pages for that part of it, and
 * elsewhere for the card or figure that is picked. */
function writeNote({ view, layout: { items }, layout }: Drawn, y: number): void {
  const { page, sectionId } = useSight.getState();
  const beside = view === 'read' && page ? besidePage(layout, page.sourceId, page.page, y) : null;
  if (beside) return void addForPage('note', beside);
  const picked = selectedHome();
  const home = items.find((i) => (i.kind === 'card' || i.kind === 'extra') && i.id === picked) ?? (view === 'read' ? items.find((i) => i.kind === 'card' && i.card.box.treeNodeId === sectionId) : undefined);
  if (home) addNote(home.id);
}

export function useCanvasKeys(root: RefObject<HTMLElement | null>, stage: Stage, pan: (x: number, y: number, duration?: number) => void, now: RefObject<Drawn | null>): void {
  const flow = useReactFlow();
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isFree(e)) return;
      const on = keyboardOn(e);
      const words = useSelected.getState().now;
      if (e.key === 'Escape') {
        if (words) return selectNothing();
        if (useLinking.getState().on) stopLinking();
        else letGo();
        if (on instanceof HTMLElement && on.matches('.react-flow__node')) on.blur(); // or the ring of the keyboard comes up round it instead
        return;
      }
      const pressed = (e.key === 'Enter' || e.key === ' ') && on.matches('.react-flow__node') && now.current?.layout.items.find((i) => i.id === on.getAttribute('data-id'));
      if (pressed) {
        e.preventDefault();
        const end = useLinking.getState().on ? linkEnd(now.current!.view, pressed) : null;
        if (end) pressCard(end);
        else pick(pressed);
        return;
      }
      if (e.key.toLowerCase() === 'l' && now.current) {
        if (useLinking.getState().on) stopLinking();
        else if (canLink(useWorkspaceStore.getState())) startLinking();
        return;
      }
      if (e.key.toLowerCase() === 'n' && now.current) {
        e.preventDefault(); // or the letter is the first of the note
        const { y, zoom } = flow.getViewport();
        if (words) addAbout('note', words.quote, { layout: now.current.layout });
        else writeNote(now.current, (stage.h / 2 - y) / zoom);
        return;
      }
      if (!isForCanvas(e, root.current)) return;
      const move = moveOf(e, stage);
      if (!move || (words && e.shiftKey && e.key.startsWith('Arrow'))) return; // with Shift the arrows select more words
      e.preventDefault();
      pan(move.x, move.y, move.far ? PAGE_MS : undefined);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [flow, now, pan, root, stage]);
}
