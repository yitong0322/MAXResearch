// What is marked on a page of the file, drawn over it: highlights and the words of notes in their colours, a dotted line
// under the words one has asked about, a frame round what is no run of words, and in the same shapes what is selected just
// now.
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { isOnPage } from '../../../shared/cardText';
import type { ColorFamily, CropRect, MarkStyle, PageQuote, Quote, Size } from '../../../shared/types';
import { marksOnPage, type PageMark } from '../../store/paper';
import { pickBoxes } from '../../store/picked';
import { useIsLit } from '../../store/selected';
import { uncover } from '../../store/uncover';
import { findBox, useWorkspaceStore, type GoTo } from '../../store/workspaceStore';
import { pathOf, underOf } from '../../utils/pageWords';
import { familyVar, underInk } from '../shared/colors';
import { MARK_SIGNS } from './Marks';

const store = () => useWorkspaceStore.getState();

/** A highlight is picked itself; with the words of a note or a question that is, and it comes into the window. */
export function pickMark(id: string): void {
  pickBoxes([id]);
  if (findBox(store(), id)?.type === 'highlight') return;
  uncover(id);
  store().focusBox(id);
}

const nameOf = ({ id, quote }: { id: string; quote: Quote }) => {
  const box = findBox(store(), id);
  const { label } = MARK_SIGNS[box?.type === 'note' ? 'annotation' : box?.type === 'qa' ? 'qa' : box?.type === 'highlight' && box.payload.style === 'underline' ? 'underline' : 'highlight'];
  return isOnPage(quote) && quote.region ? `${label}：框出的一块` : `${label}「${quote.text}」`;
};

/** A mark by the keyboard. */
export const asButton = (mark: { id: string; quote: Quote }, pick: (id: string, at: Element) => void = pickMark) => ({
  role: 'button',
  tabIndex: 0,
  'aria-label': nameOf(mark),
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    pick(mark.id, e.currentTarget);
  },
});

type ToWords = Extract<GoTo, { kind: 'words' }>;
/** The last words one was led to that have lit up. */
let shown = 0;

/** Words one is led to light up, once: not again when where they stand comes back into the window. */
export function useLedTo(isHere: (quote: Quote) => boolean): ToWords | null {
  const goTo = useWorkspaceStore(({ ui: { goTo: to } }) => (to?.kind === 'words' && isHere(to.quote) ? to : null));
  const [led, setLed] = useState<ToWords | null>(null);
  useEffect(() => {
    if (!goTo || goTo.nonce === shown) return;
    shown = goTo.nonce;
    setLed(goTo);
  }, [goTo]);
  return led;
}

/** A frame, a line under words in its colour (on the paper or on a dark ground), or the dotted line under the words of a
 * question; what is highlighted is drawn with the paper under it. */
function Lines({ color, quote, size, style }: { color: ColorFamily | null; quote: PageQuote; size: Size; style?: MarkStyle }) {
  if (quote.region) return <path className="mx-page-frame" data-asked={!color} d={pathOf(quote.rects, size)} style={{ color: familyVar(color ?? 'pink', 'solid') }} />;
  if (color && style === 'underline') return <path className="mx-under-mark" d={underOf(quote.rects, size)} style={{ stroke: underInk(color, quote.onDark ? 'dark' : 'paper') }} />;
  return color ? null : <path className="mx-asked-line" d={underOf(quote.rects, size)} />;
}

function Mark({ mark, size }: { mark: PageMark; size: Size }) {
  const lit = useIsLit(mark.id);
  return (
    <>
      <Lines color={mark.color} quote={mark.quote} size={size} style={mark.style} />
      <path className="mx-page-mark" data-lit={lit} d={pathOf(mark.quote.rects, size)} style={{ color: familyVar(mark.color ?? 'pink', 'solid') }} {...asButton(mark)} />
    </>
  );
}

interface PageMarksProps {
  sourceId: string;
  page: number;
  /** Of the page, in the units the marks are drawn in. */
  size: Size;
  /** The words that are selected just now. */
  selected?: PageQuote;
  /** Words to light up, once for each `nonce`. */
  flash?: { nonce: number; rects: readonly CropRect[] } | null;
  /** For looking at only. */
  still?: boolean;
}

export function PageMarks({ sourceId, page, size, selected, flash, still }: PageMarksProps) {
  const marks = useWorkspaceStore((s) => marksOnPage(s, sourceId, page));
  const there = useMemo(() => marks.filter((m) => m.quote.rects.length), [marks]);
  if (!there.length && !selected && !flash?.rects.length) return null;
  const colored: Array<{ id: string; color: ColorFamily; quote: PageQuote }> = [
    ...there.flatMap(({ id, color, quote, style }) => (color && style !== 'underline' ? [{ id, color, quote }] : [])),
    ...(selected ? [{ id: 'selected', color: 'blue' as const, quote: selected }] : []),
  ].filter((m) => !m.quote.region);
  const svg = { className: 'mx-page-marks', viewBox: `0 0 ${size.w} ${size.h}`, preserveAspectRatio: 'none' };
  return (
    <>
      {/* as with a highlighter: the paper takes the colour, what is written on it stays as dark as it is. A dark ground is
          lit with the colour instead, and what is written there stays as light as it is. */}
      {([['multiply', 'mid', false], ['screen', 'on', true]] as const).map(([over, step, onDark]) => {
        const here = colored.filter(({ quote }) => !!quote.onDark === onDark);
        return here.length ? (
          <svg key={over} {...svg} data-over={over} aria-hidden>
            {here.map(({ id, color, quote }) => <path key={id} d={pathOf(quote.rects, size)} fill={familyVar(color, step)} />)}
          </svg>
        ) : null;
      })}
      <svg {...svg} aria-hidden={still}>
        {there.map((m) => (still ? <Lines key={m.id} color={m.color} quote={m.quote} size={size} style={m.style} /> : <Mark key={m.id} mark={m} size={size} />))}
        {selected?.region ? <Lines color="blue" quote={selected} size={size} /> : null}
        {flash?.rects.length ? <path key={flash.nonce} className="mx-flash" d={pathOf(flash.rects, size)} /> : null}
      </svg>
    </>
  );
}
