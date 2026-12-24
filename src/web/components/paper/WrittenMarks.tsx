// What is marked in what a card says (its sentence and its points), painted over its words by the browser 
// (CSS.highlights): the words are Markdown set by MarkdownView, which is not cut into pieces of our own. The marks are
// found again in the letters as they are shown (findWritten); one that is no longer there is not painted, and stays
// listed under the card (Marks.tsx).
import { useLayoutEffect, useMemo, useRef } from 'react';
import { findWritten, isWritten, markedIn, type Marked } from '../../../shared/cardText';
import type { TextRange } from '../../../shared/types';
import { useSelected } from '../../store/selected';
import { paintedBoxesIn } from '../../store/paper';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { textsIn } from './measure';

/** The name a mark is painted under: paper.css has the look of each. */
const nameOf = ({ id, color, style }: Marked): string => (id === SELECTED ? 'mx-selected' : color === null ? 'mx-asked' : `${style === 'underline' ? 'mx-ul' : 'mx-hl'}-${color}`);
const SELECTED = 'selected';

interface Painted { id: string; name: string; text: string; ranges: Range[] }
/** Card id → its marks where they are now. */
const drawn = new Map<string, Painted[]>();

/** All that is drawn, given to the browser anew. Underlines and questions come after highlights, so they are on top. */
function paint(): void {
  const highlights = (CSS as Partial<typeof CSS>).highlights;
  if (!highlights || typeof Highlight === 'undefined') return;
  const byName = new Map<string, Range[]>();
  for (const marks of drawn.values()) for (const m of marks) byName.set(m.name, [...(byName.get(m.name) ?? []), ...m.ranges]);
  for (const name of [...highlights.keys()]) if (name.startsWith('mx-') && !byName.has(name)) highlights.delete(name);
  for (const [name, ranges] of byName) {
    const highlight = new Highlight(...ranges);
    highlight.priority = name === 'mx-selected' ? 2 : name.startsWith('mx-hl') ? 0 : 1;
    highlights.set(name, highlight);
  }
}

/** A range of the document for some letters of a part, counted in its texts as they are read (measure.ts textsIn). */
function rangeOf(texts: readonly Text[], { start, end }: TextRange): Range | null {
  const range = document.createRange();
  let at = 0;
  let begun = false;
  for (const text of texts) {
    const next = at + text.length;
    if (!begun && start < next) {
      range.setStart(text, start - at);
      begun = true;
    }
    if (begun && end <= next) {
      range.setEnd(text, end - at);
      return range;
    }
    at = next;
  }
  return null;
}

/** Where a mark of what a card says is drawn now; none when it is not, because its words are gone or not shown. */
export const writtenRanges = (cardId: string, markId: string): Range[] => drawn.get(cardId)?.find((m) => m.id === markId)?.ranges ?? [];

/** The marks at a place among the words of a card, the one with the fewest words first. */
export function writtenMarksAt(cardId: string, node: Node, offset: number): string[] {
  const here = (drawn.get(cardId) ?? []).filter((m) => m.id !== SELECTED && m.ranges.some((r) => r.isPointInRange(node, offset) && !(r.endContainer === node && r.endOffset === offset)));
  return here.sort((a, b) => a.text.length - b.text.length).map((m) => m.id);
}

/** Paints the marks of a card over the element with its parts (`data-part`, `data-written`) that it stands in, after every
 * time it is drawn. It finds that by a mark of its own: the ref of the element around it is not there yet when it is first
 * drawn (React gives refs from the inside out), and nothing may draw it again. */
export function WrittenMarks({ cardId }: { cardId: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const boxes = useWorkspaceStore(paintedBoxesIn);
  // the words selected just now are shown here as on a page: once they are, the card is no longer picked, and the browser
  // shows nothing of what it has selected in a card that is not
  const selected = useSelected((s) => (s.now && isWritten(s.now.quote) && s.now.quote.boxId === cardId ? s.now.quote : null));
  const marks = useMemo(
    () => [...markedIn(boxes ?? []).filter((m) => isWritten(m.quote) && m.quote.boxId === cardId), ...(selected ? [{ id: SELECTED, quote: selected, color: null }] : [])],
    [boxes, cardId, selected],
  );
  useLayoutEffect(() => {
    const text = anchor.current?.closest<HTMLElement>('[data-written]');
    const parts = new Map([...(text?.querySelectorAll<HTMLElement>('[data-part]') ?? [])].map((el) => [Number(el.dataset.part), textsIn(el)]));
    const count = Math.max(-1, ...parts.keys()) + 1;
    const shown = Array.from({ length: count }, (_, i) => (parts.get(i) ?? []).map((t) => t.data).join(''));
    const now = marks.flatMap((mark): Painted[] => {
      if (!isWritten(mark.quote)) return [];
      const ranges = findWritten(shown, mark.quote).flatMap((r) => rangeOf(parts.get(r.paragraphIndex) ?? [], r) ?? []);
      return ranges.length ? [{ id: mark.id, name: nameOf(mark), text: mark.quote.text, ranges }] : [];
    });
    const before = drawn.get(cardId);
    if (!now.length && !before) return;
    if (now.length) drawn.set(cardId, now);
    else drawn.delete(cardId);
    paint();
  });
  useLayoutEffect(
    () => () => {
      drawn.delete(cardId);
      paint();
    },
    [cardId],
  );
  return <span ref={anchor} hidden />;
}
