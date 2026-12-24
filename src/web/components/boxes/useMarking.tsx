// Marking words of the paper where they are read large: selecting some of them, or pressing a highlight, brings up what
// can be done with them.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { paragraphsIn, quoteOf, rangesIn, type WordedBox } from '../../../shared/cardText';
import type { NoteBox, Quote } from '../../../shared/types';
import { pickBoxes } from '../../store/picked';
import { findBox, useWorkspaceStore, type AnchorRect } from '../../store/workspaceStore';
import { clearSelection, getSourceSelection, isSelecting, localPoint, rangeRect, toAnchorRect, trimRange } from '../../utils/selection';
import { ACTIONS } from '../../views/stage';
import { pickMark } from '../paper/PageMarks';
import { DELETE, WordTools } from '../paper/WordTools';
import { addAbout } from '../shared/boxActions';
import { GlassSurface } from '../ui/GlassSurface';

/** The words the buttons are for, and where they are: in the window, and from the corner of what holds them. */
interface Picked { quote: Quote; highlightId: string | null; anchor: AnchorRect; x: number; y: number; below: boolean }

/** What is written to the words of a card or a figure, by the paragraph it goes with. */
export function useAnnotations(box: WordedBox): Map<number, NoteBox[]> {
  const boxes = useWorkspaceStore((s) => s.snapshot?.boxes);
  return useMemo(() => {
    const at = new Map<number, NoteBox[]>();
    for (const b of boxes ?? []) {
      const last = b.type === 'note' && b.payload.quote ? rangesIn(box, b.payload.quote).at(-1) : undefined;
      if (last) at.set(last.paragraphIndex, [...(at.get(last.paragraphIndex) ?? []), b as NoteBox]);
    }
    return at;
  }, [box, boxes]);
}

/** `root` and `onMouseUp` go on what holds the paragraphs, which the buttons stand in; `onMark` is for PickMark. */
export function useMarking(box: WordedBox) {
  const root = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const highlight = useWorkspaceStore((s) => (picked?.highlightId ? (findBox(s, picked.highlightId, 'highlight') ?? null) : null));
  const close = useCallback(() => {
    setPicked(null);
    clearSelection();
  }, []);

  useEffect(() => {
    if (!picked) return;
    const onDown = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.('.mx-actions-at')) setPicked(null);
    };
    // before the dialog hears of it: that closes only with the next Escape
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || (e.target as Element | null)?.closest?.('textarea, input, select')) return;
      const annotates = e.key.toLowerCase() === 'n';
      const removes = highlight !== null && DELETE.includes(e.key);
      if (e.key !== 'Escape' && !annotates && !removes) return;
      e.stopPropagation();
      e.preventDefault();
      close();
      if (annotates) addAbout('note', picked.quote, { home: box, stay: true, highlight });
      else if (removes) useWorkspaceStore.getState().removeBoxes([highlight.id]);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [box, close, highlight, picked]);

  const pick = useCallback((quote: Quote, highlightId: string | null, rect: DOMRect | null) => {
    const el = root.current!;
    const { x, y } = localPoint(el, rect);
    const top = el.closest('[role="dialog"]')?.getBoundingClientRect().top ?? 0;
    const below = rect !== null && rect.top - top < ACTIONS.h + 2 * ACTIONS.gap;
    setPicked({ quote, highlightId, x, y: below ? y + rect.height : y, below, anchor: toAnchorRect(rect) });
  }, []);

  const onMouseUp = (e: MouseEvent) => {
    if (!root.current || (e.target as Element).closest('.mx-actions-at, textarea, input')) return;
    const selected = getSourceSelection(root.current);
    const range = selected && trimRange(paragraphsIn(box)[selected.paragraphIndex]?.text ?? '', selected.start, selected.end);
    if (range) pick(quoteOf(box, { paragraphIndex: selected.paragraphIndex, ...range }), null, rangeRect(selected.range));
  };

  /** A highlight is dealt with here, an annotation is right under the words; a question is on the canvas. */
  const onMark = useCallback((id: string, at: Element) => {
    if (isSelecting()) return;
    const mark = findBox(useWorkspaceStore.getState(), id);
    if (mark?.type === 'highlight') pick(mark.payload.quote, id, at.getBoundingClientRect());
    else if (mark?.type === 'note') pickBoxes([id]);
    else pickMark(id);
  }, [pick]);

  const tools = picked && (!picked.highlightId || highlight) ? (
    <AtWords key={`${picked.highlightId} ${picked.x} ${picked.y}`} at={picked} label={highlight ? '这处高亮' : '选中的字'}>
      <WordTools quote={picked.quote} highlight={highlight} about={{ home: box, stay: true }} at={() => picked.anchor} onDone={close} />
    </AtWords>
  ) : null;
  return { root, onMouseUp, onMark, tools };
}

/** Above the words, or under them where there is no room; as far to the side as they are, but not out of what holds it. */
function AtWords({ at: { x, y, below }, label, children }: { at: Picked; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current!;
    const [wide, room] = [el.offsetWidth, (el.offsetParent as HTMLElement | null)?.offsetWidth ?? 0];
    setLeft(Math.round(Math.max(0, Math.min(x - wide / 2, room - wide))));
  }, [children, x]);
  return (
    <div
      ref={ref}
      className="mx-actions-at nodrag"
      // what is selected stays selected while a button is pressed
      onMouseDown={(e) => e.preventDefault()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{ transform: `translate(${left}px, ${Math.round(below ? y + ACTIONS.gap : y - ACTIONS.gap - ACTIONS.h)}px)` }}
    >
      <GlassSurface solid role="toolbar" aria-label={label} radius="input" shadow="pill" className="mx-actions">{children}</GlassSurface>
    </div>
  );
}
