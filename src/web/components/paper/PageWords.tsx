// A page of the file with its words: they can be selected, and what is marked among them is drawn and can be pressed.
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { isOnPage, quoteOf } from '../../../shared/cardText';
import type { CanvasBox, FoldBox, PageQuote, Quote, Size } from '../../../shared/types';
import { findLetters, lettersOf } from '../../../shared/words';
import { api } from '../../api/client';
import { marksOnPage } from '../../store/paper';
import { pickSection } from '../../store/picked';
import { pointAt, say, sentenceKey, useSaidKey, useSelected } from '../../store/selected';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { pathOf, quoteAt } from '../../utils/pageWords';
import { textsOfPage } from '../pdf/pdfLoader';
import { familyVar } from '../shared/colors';
import { SourcePage } from '../shared/SourcePage';
import { Framing } from './Framing';
import { findAllOnPage, findOnPage, type OnPage } from './measure';
import { PageMarks, pickMark, useLedTo } from './PageMarks';

const store = () => useWorkspaceStore.getState();

/** Whether words stand on the page after theirs: a paragraph of the original is said to be on the page it begins on. */
const lookedFor = new WeakMap<PageQuote, Promise<boolean>>();
function areOnNext(quote: PageQuote): Promise<boolean> {
  let looking = lookedFor.get(quote);
  if (!looking) {
    looking = textsOfPage(api.sourceRawUrl(quote.sourceId), quote.page + 1).then(
      (texts) => findLetters(texts.map((t) => lettersOf(t)), quote.text, quote)?.isSure ?? false,
      () => false,
    );
    lookedFor.set(quote, looking);
  }
  return looking;
}

/** What is marked in the original knows its words, but not where they stand on the page. That is nothing to undo. */
function place(marks: ReadonlyMap<string, Partial<PageQuote>>): void {
  if (!marks.size) return;
  const placed = (box: CanvasBox): CanvasBox => {
    const there = marks.get(box.id);
    return there && 'quote' in box.payload ? ({ ...box, payload: { ...box.payload, quote: { ...box.payload.quote, ...there } } } as CanvasBox) : box;
  };
  store().change((s) => ({ ...s, boxes: s.boxes.map(placed) }), { history: false });
}

function placeMarks(words: HTMLElement, sourceId: string, page: number): void {
  const found = new Map<string, Partial<PageQuote>>();
  for (const { id, quote } of marksOnPage(store(), sourceId, page)) {
    if (quote.rects.length || quote.region) continue;
    const here = findOnPage(words, quote);
    if (here?.isSure) found.set(id, here.at);
    else void areOnNext(quote).then((are) => {
      // it may have been changed or taken away meanwhile
      if (are && marksOnPage(store(), sourceId, page).some((m) => m.quote === quote)) place(new Map([[id, { page: page + 1 }]]));
    });
  }
  place(found);
}

/** 双语对照: where the sentences of the cards stand on a page, by sentenceKey. Those of paragraphs said to be on it, and on
 * the page before, since a paragraph goes on onto the next page. Looked for once for the words of a page, and again when
 * those cards change. */
const spoken = new WeakMap<HTMLElement, { boxes: FoldBox[]; at: Map<string, OnPage> }>();
const isAbout = (page: number) => (p: FoldBox['payload']['paragraphs'][number]) => p.kind === 'text' && (p.pageNumber === page || p.pageNumber === page - 1);
function spokenOn(words: HTMLElement, sourceId: string, page: number): Map<string, OnPage> {
  const about = isAbout(page);
  const boxes = (store().snapshot?.boxes ?? []).filter((b): b is FoldBox => b.type === 'fold' && b.payload.sourceId === sourceId && b.payload.paragraphs.some(about));
  const known = spoken.get(words);
  if (known && known.boxes.length === boxes.length && known.boxes.every((b, i) => b === boxes[i])) return known.at;
  const quotes = new Map<string, PageQuote>();
  for (const box of boxes) {
    box.payload.paragraphs.forEach((p, i) => {
      if (!about(p)) return;
      p.sentences.forEach(({ start, end }, j) => {
        const quote = quoteOf(box, { paragraphIndex: i, start, end });
        if (isOnPage(quote)) quotes.set(sentenceKey(box.id, i, j), quote);
      });
    });
  }
  const at = findAllOnPage(words, quotes);
  spoken.set(words, { boxes, at });
  return at;
}

const isComparing = () => store().snapshot?.workspace.bilingualGlobal ?? false;

/** What a click and the pointer mean on a page: the mark that is there; with the Chinese beside the pages, the sentence. */
export function usePageMarks(sourceId: string, page: number) {
  const where = (e: ReactMouseEvent<HTMLElement>) => {
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect();
    return [(e.clientX - left) / width, (e.clientY - top) / height] as const;
  };
  const markAt = (e: ReactMouseEvent<HTMLElement>) => {
    const marks = marksOnPage(store(), sourceId, page).map(({ id, quote }) => ({ id, rects: quote.rects }));
    return quoteAt(marks, ...where(e));
  };
  const sentenceAt = (e: ReactMouseEvent<HTMLElement>): string | null => {
    const words = e.currentTarget.querySelector<HTMLElement>('[data-words]');
    if (!words) return null;
    const sentences = [...spokenOn(words, sourceId, page)].map(([key, { rects }]) => ({ key, rects }));
    return quoteAt(sentences, ...where(e))?.key ?? null;
  };
  return {
    onClick: (e: ReactMouseEvent<HTMLElement>) => {
      if (useSelected.getState().now || (e.target as Element).closest('.mx-plus')) return; // the end of selecting, or of making something
      const mark = markAt(e);
      if (mark) pickMark(mark.id);
      else pickSection(null);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const busy = e.buttons || (e.target as Element).closest('.mx-plus, .mx-framing');
      const mark = busy ? null : markAt(e);
      if (mark) e.currentTarget.dataset.on = 'mark';
      else delete e.currentTarget.dataset.on;
      pointAt(mark?.id ?? null);
      if (isComparing()) say(busy ? null : sentenceAt(e));
    },
    onPointerLeave: (e: ReactPointerEvent<HTMLElement>) => {
      delete e.currentTarget.dataset.on;
      pointAt(null);
      say(null);
    },
  };
}

interface PageWordsProps {
  /** The piece of the canvas the page is. */
  piece: string;
  sourceId: string;
  page: number;
  width: number;
  height: number;
  sharpness: number;
  /** A frame is going to be drawn on it. */
  framing: boolean;
  onFramed: () => void;
  style: CSSProperties;
}

/** Where it is too small to be read, nothing can be selected. */
export function PageWords({ piece, sourceId, page, width, height, sharpness, framing, onFramed, style }: PageWordsProps) {
  const [words, setWords] = useState<HTMLElement | null>(null);
  const marks = useWorkspaceStore((s) => marksOnPage(s, sourceId, page));
  const selected = useSelected(({ now }) => (now?.piece === piece && isOnPage(now.quote) ? now.quote : undefined));
  const size = useMemo(() => ({ w: width, h: height }), [width, height]);
  const led = useLedTo(useCallback((quote: Quote) => isOnPage(quote) && quote.sourceId === sourceId && quote.page === page, [sourceId, page]));
  const rects = led && isOnPage(led.quote) ? led.quote.rects : [];

  useEffect(() => {
    if (words) placeMarks(words, sourceId, page);
  }, [words, marks, sourceId, page]);
  // one is led to words of which only the page is known: they are looked for, and then one is led right to them
  useEffect(() => {
    if (!words || !led || !isOnPage(led.quote) || led.quote.rects.length) return;
    const { quote } = led;
    const here = findOnPage(words, quote);
    if (here?.isSure) return store().goTo({ kind: 'words', quote: { ...quote, ...here.at } });
    let gone = false;
    void areOnNext(quote).then((are) => {
      if (gone) return;
      if (are) store().goTo({ kind: 'words', quote: { ...quote, page: quote.page + 1 } });
      else if (here) store().goTo({ kind: 'words', quote: { ...quote, ...here.at } }); // the same words at least
    });
    return () => {
      gone = true;
    };
  }, [words, led]);

  return (
    <>
      <SourcePage sourceId={sourceId} page={page} width={width} height={height} sharpness={sharpness} onWords={sharpness >= 1 ? setWords : undefined} style={style} />
      <PageMarks sourceId={sourceId} page={page} size={size} selected={selected} flash={led && { nonce: led.nonce, rects }} />
      <Said words={words} sourceId={sourceId} page={page} size={size} />
      {framing ? <Framing {...{ piece, sourceId, page, width, height, words }} onDone={onFramed} /> : null}
    </>
  );
}

/** 双语对照: the sentence one points at, in English or in Chinese, where it stands on this page; lighter than what is
 * selected, and drawn as that is on a dark ground. */
function Said({ words, sourceId, page, size }: { words: HTMLElement | null; sourceId: string; page: number; size: Size }) {
  const key = useSaidKey();
  const comparing = useWorkspaceStore((s) => s.snapshot?.workspace.bilingualGlobal ?? false);
  const at = comparing && key && words ? spokenOn(words, sourceId, page).get(key) : undefined;
  if (!at) return null;
  return (
    <svg className="mx-page-marks" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none" data-over={at.onDark ? 'screen' : 'multiply'} aria-hidden>
      <path className="mx-said" d={pathOf(at.rects, size)} fill={familyVar('blue', at.onDark ? 'on' : 'soft')} />
    </svg>
  );
}
