// Selecting words of the paper with the mouse, on the pages and in the original of a file without pages. The browser
// does it; what it has selected is read from it, and kept until one presses somewhere else. Beside the words the nearest
// are meant, and near an edge of the canvas the window goes on, as far as there are more of them.
import { useEffect, type RefObject } from 'react';
import { isOnPage } from '../../../shared/cardText';
import { pickSection } from '../../store/picked';
import { selectNothing, useSelected } from '../../store/selected';
import type { PaperView } from '../../../shared/types';
import { ROOM } from '../../views/stage';
import { holderOf, letterAt, lineOf, selectedWords, textsIn } from './measure';
import { glideOf, swallowClick } from './useCarrying';
import type { Drawn } from './useDrawn';

/** What is a word to a press, in what holds the words. */
const WORD = '[data-words] .nopan';
/** The text of a card or a block that is picked, to be copied. */
const READABLE = '[data-readable="true"]';
/** Where one can select something. From anywhere else (the sidebar, "select all") it would run through the words of the
 * pages, and no one would see that they are selected. */
const SELECTABLE = `${WORD}, ${READABLE}, input, textarea, [contenteditable], [role="dialog"]`;
const html = document.documentElement;
/** A press that moves less than this is a click, whatever letter it may have touched. */
const STILL = 3;

export function useSelecting(
  root: RefObject<HTMLElement | null>,
  now: RefObject<Drawn | null>,
  view: PaperView | undefined,
  pan: (x: number, y: number) => void,
): void {
  useEffect(() => {
    /** What the text is in that one selects from, for as long as the button is down: what one selects keeps to it. */
    let holder: HTMLElement | null = null;
    let press = { x: 0, y: 0 };
    /** The letter one pressed on, once the mouse moves on from there. */
    let from: [node: Node, offset: number] | null = null;
    let at = press;
    /** Whether the mouse is on a word of the holder, so that the browser knows which one is meant. */
    let onWord = true;
    let frame = 0;

    /** Puts right what the browser makes of a move. Pressed between two pixels in the middle of a letter, Chrome forgets
     * where that was and begins anew at every move; and where there are no words it goes by the order of the document. */
    const correct = () => {
      const selection = window.getSelection();
      if (!holder || !selection?.anchorNode || !selection.focusNode) return;
      const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
      const start = from ?? ([anchorNode, anchorOffset] as const);
      const end = (onWord ? null : letterAt(holder, at)) ?? ([focusNode, focusOffset] as const);
      if (start[0] === anchorNode && start[1] === anchorOffset && end[0] === focusNode && end[1] === focusOffset) return;
      selection.setBaseAndExtent(...start, ...end);
    };
    const read = () => {
      const before = useSelected.getState().now;
      correct();
      const words = now.current && selectedWords(now.current.layout.items);
      if (!words) {
        // what is framed on a page is no selection of the browser's
        if (before && !(isOnPage(before.quote) && before.quote.region)) useSelected.setState({ now: null });
        return;
      }
      if (!before) pickSection(null);
      useSelected.setState({ now: { ...words, done: !holder } });
    };
    /** While the mouse stays at an edge the words move on under it, and what is selected goes with them. */
    const follow = (seen: DOMRect) => {
      if (!holder) return;
      const [all, box] = [holder.getBoundingClientRect(), root.current!.getBoundingClientRect()];
      if (all.x !== seen.x || all.y !== seen.y || all.width !== seen.width) {
        onWord = false;
        correct();
      }
      if (box.width > 0) {
        const { x, y } = glideOf(at, box, press);
        /** No further than to the end of the words. */
        const upTo = (by: number, before: number, after: number) => Math.max(Math.min(by, Math.max(before, 0)), Math.min(after, 0));
        const [right, down] = [
          upTo(x, box.left + ROOM.side - all.left, box.right - ROOM.side - all.right),
          upTo(y, box.top + ROOM.top - all.top, box.bottom - ROOM.bottom - all.bottom),
        ];
        if (right || down) pan(right, down);
      }
      frame = requestAnimationFrame(() => follow(all));
    };
    const onPointerDown = (e: PointerEvent) => {
      const on = e.target instanceof Element ? e.target : null;
      if (e.button !== 0 || on?.closest('.mx-actions-at')) return; // the buttons are for what is selected
      [press, from, onWord] = [{ x: e.clientX, y: e.clientY }, null, true];
      const word = on?.closest(WORD);
      // Chrome keeps what is selected when one presses beside words, and begins to drag it when one presses on it
      if (useSelected.getState().now && !(word && e.shiftKey)) selectNothing();
      holder = word ? holderOf(word) : (on?.closest<HTMLElement>(READABLE) ?? null);
      if (!holder) return;
      holder.dataset.selecting = '';
      html.dataset.selecting = '';
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!holder) return;
      const selection = window.getSelection();
      if (!from && selection?.isCollapsed && selection.anchorNode) from = [selection.anchorNode, selection.anchorOffset];
      at = { x: e.clientX, y: e.clientY };
      const on = e.target instanceof Element ? e.target.closest(holder.matches(READABLE) ? READABLE : WORD) : null;
      onWord = holder.contains(on);
      correct();
      if (!frame) follow(holder.getBoundingClientRect());
    };
    const onPointerUp = (e?: PointerEvent) => {
      if (!holder) return;
      const isClick = e?.type === 'pointerup' && Math.hypot(e.clientX - press.x, e.clientY - press.y) < STILL;
      if (from && isClick) selectNothing();
      else correct(); // the browser may tell of its last move only after this
      if (!isClick) swallowClick();
      cancelAnimationFrame(frame);
      frame = 0;
      const focused = document.activeElement;
      // a page pressed on is nothing the keyboard is on
      if (!holder.matches(READABLE) && focused instanceof HTMLElement && focused.matches('.react-flow__node')) focused.blur();
      from = null;
      delete holder.dataset.selecting;
      delete html.dataset.selecting;
      holder = null;
      read();
    };
    const onClick = (e: MouseEvent) => {
      const words = e.detail === 3 && e.target instanceof Element ? e.target.closest<HTMLElement>('.mx-words > span') : null;
      if (!words) return;
      const [first, last] = lineOf(holderOf(words)!, textsIn(words)[0]);
      window.getSelection()!.setBaseAndExtent(first, 0, last, last.length);
      read();
    };
    const onSelectStart = (e: Event) => {
      const on = e.target instanceof Element ? e.target : (e.target as Node).parentElement;
      if (!on?.closest(SELECTABLE)) e.preventDefault();
    };
    const onCopy = (e: ClipboardEvent) => {
      const words = useSelected.getState().now;
      if (!words || !e.clipboardData || (e.target instanceof Element && e.target.closest('input, textarea'))) return;
      e.clipboardData.setData('text/plain', words.copy);
      e.preventDefault();
    };
    window.addEventListener('pointerdown', onPointerDown, { capture: true });
    window.addEventListener('pointermove', onPointerMove, { capture: true });
    window.addEventListener('pointerup', onPointerUp, { capture: true });
    window.addEventListener('pointercancel', onPointerUp, { capture: true });
    window.addEventListener('click', onClick, { capture: true });
    document.addEventListener('selectstart', onSelectStart);
    document.addEventListener('selectionchange', read);
    document.addEventListener('copy', onCopy);
    return () => {
      onPointerUp();
      window.removeEventListener('pointerdown', onPointerDown, { capture: true });
      window.removeEventListener('pointermove', onPointerMove, { capture: true });
      window.removeEventListener('pointerup', onPointerUp, { capture: true });
      window.removeEventListener('pointercancel', onPointerUp, { capture: true });
      window.removeEventListener('click', onClick, { capture: true });
      document.removeEventListener('selectstart', onSelectStart);
      document.removeEventListener('selectionchange', read);
      document.removeEventListener('copy', onCopy);
      if (useSelected.getState().now) selectNothing();
    };
  }, [now, pan, root, view]);
}
