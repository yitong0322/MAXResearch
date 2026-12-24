// Words of the paper where the browser has drawn them: which ones are selected, and where others stand on their page.
import type { CropRect, PageQuote, TextRange, XY } from '../../../shared/types';
import { findLetters, joinLines, lettersOf } from '../../../shared/words';
import type { Selected } from '../../store/selected';
import { isDark, lineAround, linesOf, textOf, withoutBullets, type Part } from '../../utils/pageWords';
import { sourceOffsetOf, trimRange } from '../../utils/selection';
import { boundsOf, type Item, type Rect } from '../../views/layout';
import { PAGE_WIDTH } from '../../views/readLayout';

/** What holds the words at a place of the document: a page, or the original of a card; null elsewhere. */
export const holderOf = (at: Node | null | undefined): HTMLElement | null =>
  (at instanceof Element ? at : at?.parentElement)?.closest<HTMLElement>('[data-words]') ?? null;

/** What a card says, at a place of the document: its sentence and its points (`data-part` 0, 1, …). */
export const writtenAt = (at: Node | null | undefined): HTMLElement | null =>
  (at instanceof Element ? at : at?.parentElement)?.closest<HTMLElement>('[data-written]') ?? null;

/** Its texts as one sees them: KaTeX writes every formula a second time, unseen, for those who have it read to them. */
export function textsIn(words: HTMLElement): Text[] {
  const texts: Text[] = [];
  const walk = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (!walk.currentNode.parentElement!.closest('.katex-mathml')) texts.push(walk.currentNode as Text);
  return texts;
}

/** A piece as it is in the window. */
export interface Seen { left: number; top: number; w: number; h: number; zoom: number }
export function pieceOf(words: HTMLElement): Seen {
  const el = words.closest<HTMLElement>('.mx-piece')!;
  const { left, top, width, height } = el.getBoundingClientRect();
  const zoom = width / (el.offsetWidth || PAGE_WIDTH) || 1;
  return { left, top, w: width / zoom, h: height / zoom, zoom };
}

/** Some letters of a text, and where they stand on the piece: a rectangle for each line they go over. */
function partOf(text: Text, from: number, to: number, { left, top, zoom }: Seen): Part {
  const range = document.createRange();
  range.setStart(text, from);
  range.setEnd(text, to);
  const rects = [...range.getClientRects()].map((r) => ({ x: (r.left - left) / zoom, y: (r.top - top) / zoom, w: r.width / zoom, h: r.height / zoom }));
  return { text: text.data.slice(from, to), rects };
}

const short = (n: number) => Math.round(n * 10_000) / 10_000;
export type OnPage = Pick<PageQuote, 'rects' | 'onDark'>;
const onPage = (words: HTMLElement, lines: Rect[], piece: Seen): OnPage => ({
  rects: lines.map((r): CropRect => ({ x: short(r.x / piece.w), y: short(r.y / piece.h), w: short(r.w / piece.w), h: short(r.h / piece.h) })),
  ...(isOnDark(words, lines[0], piece) ? { onDark: true } : {}),
});

const SAMPLE = { w: 24, h: 8 };
/** The line looked at last: while one selects it stays the same for most of the way. */
let looked: { words: HTMLElement; y: number; dark: boolean } | null = null;

/** Whether a line of words stands on a dark ground, in the picture of the page. */
function isOnDark(words: HTMLElement, { x, y, w, h }: Rect, { w: wide, h: high }: Seen): boolean {
  if (looked?.words === words && Math.abs(looked.y - y) < 1) return looked.dark;
  const picture = words.closest('.mx-piece')!.querySelector('canvas')!;
  const sample = Object.assign(document.createElement('canvas'), { width: SAMPLE.w, height: SAMPLE.h });
  const context = sample.getContext('2d', { willReadFrequently: true });
  const [across, down] = [picture.width / wide, picture.height / high];
  context?.drawImage(picture, x * across, y * down, w * across, h * down, 0, 0, SAMPLE.w, SAMPLE.h);
  const dark = !!context && isDark(context.getImageData(0, 0, SAMPLE.w, SAMPLE.h).data);
  looked = { words, y, dark };
  return dark;
}

/** The first and the last text of the line of a page on which some of its words stand. A file often has a line in pieces. */
export function lineOf(words: HTMLElement, at: Text): [first: Text, last: Text] {
  const [texts, piece] = [textsIn(words), pieceOf(words)];
  const rects = texts.map((t) => partOf(t, 0, t.length, piece).rects[0] ?? { x: 0, y: 0, w: 0, h: 0 });
  const [first, last] = lineAround(rects, texts.indexOf(at));
  return [texts[first], texts[last]];
}

/** The place between two letters of some words that is nearest to a place in the window: beside a line an end of it, far
 * above or below the nearest one its beginning or its end. Null where there are no words. */
export function letterAt(words: HTMLElement, at: XY): [text: Text, offset: number] | null {
  const piece = pieceOf(words);
  let [x, y] = [(at.x - piece.left) / piece.zoom, (at.y - piece.top) / piece.zoom];
  const lines = textsIn(words).flatMap((text) => partOf(text, 0, text.length, piece).rects.map((r) => ({ ...r, text })));
  if (!lines.length) return null;
  const off = (v: number, from: number, size: number) => Math.max(from - v, v - from - size, 0);
  const isNearer = (a: Rect, b: Rect) => off(y, a.y, a.h) - off(y, b.y, b.h) || off(x, a.x, a.w) - off(x, b.x, b.w);
  let i = lines.reduce((nearest, r, n) => (isNearer(r, lines[nearest]) < 0 ? n : nearest), 0);
  if (off(y, lines[i].y, lines[i].h) > lines[i].h / 2) {
    const isAbove = y < lines[i].y;
    i = lineAround(lines, i)[isAbove ? 0 : 1];
    x = isAbove ? -Infinity : Infinity;
  }
  const { text } = lines[i];
  y = lines[i].y + lines[i].h / 2;
  /** Whether a letter comes before that place; what has no place itself goes with the next that has. */
  const isBefore = (letter: number): boolean => {
    for (let n = letter; n < text.length; n++) {
      const [r] = partOf(text, n, n + 1, piece).rects;
      if (r) return r.y + r.h < y || (r.y < y && r.x + r.w / 2 < x);
    }
    return false;
  };
  let [from, to] = [0, text.length];
  while (from < to) {
    const middle = (from + to) >> 1;
    if (isBefore(middle)) from = middle + 1;
    else to = middle;
  }
  return [text, from];
}

/** The letters of a text that are in a range. */
function cut(text: Text, range: Range): [from: number, to: number] | null {
  if (!range.intersectsNode(text)) return null;
  const from = text === range.startContainer ? range.startOffset : 0;
  const to = text === range.endContainer ? range.endOffset : text.length;
  return from < to ? [from, to] : null;
}

/** So many letters of what stands around words are kept with them. */
const AROUND = 40;
/** Whether a word goes on from one letter to the next. */
const isOneWord = (a = ' ', b = ' ') => !/\s/.test(a) && !/\s/.test(b);

/** What stands on the page before words and after them, from a letter of the text they begin in to one of that they end in. */
function aroundOf(texts: Text[], [first, from]: [Text, number], [last, to]: [Text, number], piece: Seen): Required<Pick<PageQuote, 'before' | 'after'>> {
  const read = (from: number, step: 1 | -1): Part[] => {
    const parts: Part[] = [];
    for (let [i, n] = [from, 0]; texts[i] && n < AROUND; i += step) {
      parts.push(partOf(texts[i], 0, texts[i].length, piece));
      n += texts[i].length;
    }
    return step > 0 ? parts : parts.reverse();
  };
  const before = textOf([...read(texts.indexOf(first) - 1, -1), ...(from ? [partOf(first, 0, from, piece)] : [])]).slice(-AROUND);
  const after = textOf([...(to < last.length ? [partOf(last, to, last.length, piece)] : []), ...read(texts.indexOf(last) + 1, 1)]).slice(0, AROUND);
  return {
    before: before + (before && !isOneWord(first.data[from - 1], first.data[from]) ? ' ' : ''),
    after: (after && !isOneWord(last.data[to - 1], last.data[to]) ? ' ' : '') + after,
  };
}

/** What is selected of the words of a paragraph, without the spaces around it; a formula is taken whole. */
function rangeIn(paragraph: HTMLElement, text: string, { startContainer, startOffset, endContainer, endOffset }: Range): TextRange | null {
  const start = paragraph.contains(startContainer) ? sourceOffsetOf(paragraph, startContainer, startOffset, 'start') : 0;
  const end = paragraph.contains(endContainer) ? sourceOffsetOf(paragraph, endContainer, endOffset, 'end') : text.length;
  const chosen = start === null || end === null ? null : trimRange(text, start, end);
  return chosen && { paragraphIndex: Number(paragraph.dataset.paragraphIndex), ...chosen };
}

/** What is selected of a part of what a card says, counted in its letters as they are shown, without the spaces around it. */
function shownRangeIn(part: HTMLElement, range: Range, index: number): (TextRange & { text: string }) | null {
  let [at, start, end] = [0, Infinity, 0];
  const texts = textsIn(part);
  for (const text of texts) {
    const piece = cut(text, range);
    if (piece) [start, end] = [Math.min(start, at + piece[0]), at + piece[1]];
    at += text.length;
  }
  if (start >= end) return null;
  const text = texts.map((t) => t.data).join('').slice(start, end);
  start += text.length - text.trimStart().length;
  end -= text.length - text.trimEnd().length;
  return start < end ? { paragraphIndex: index, start, end, text: text.trim() } : null;
}

/** The words that are selected, when they are words of the paper or what a card says; those of the piece on which that
 * began. */
export function selectedWords(items: readonly Item[]): Omit<Selected, 'done'> | null {
  const selection = window.getSelection();
  const words = selection?.rangeCount && !selection.isCollapsed ? (holderOf(selection.anchorNode) ?? writtenAt(selection.anchorNode)) : null;
  const item = words && items.find((i) => i.id === words.closest<HTMLElement>('.react-flow__node')?.dataset.id);
  if (!words || !item) return null;
  const range = selection!.getRangeAt(0);
  const piece = pieceOf(words);
  const texts = textsIn(words);
  const chosen = texts.flatMap((text) => {
    const part = cut(text, range);
    return part ? [{ ...partOf(text, ...part, piece), node: text, from: part[0], to: part[1] }] : [];
  });
  const parts = withoutBullets(chosen) as typeof chosen;
  const lines = linesOf(parts.flatMap((p) => (p.text.trim() ? p.rects : [])));

  if (item.kind === 'page') {
    const text = textOf(parts);
    if (!text || !lines.length) return null;
    const [first, last] = [parts[0], parts.at(-1)!];
    const around = aroundOf(texts, [first.node, first.from], [last.node, last.to], piece);
    return { piece: item.id, at: boundsOf(lines), copy: textOf(parts, '\n'), quote: { text, sourceId: item.sourceId, page: item.page, ...onPage(words, lines, piece), ...around } };
  }
  if (item.kind === 'card') {
    const ranges = [...words.querySelectorAll<HTMLElement>('[data-part]')].flatMap((p) => shownRangeIn(p, range, Number(p.dataset.part)) ?? []);
    if (!ranges.length) return null;
    return {
      piece: item.id,
      // where the browser has drawn no letters, the row stands beside the card
      at: lines.length ? boundsOf(lines) : { x: 0, y: 0, w: item.w, h: item.h },
      copy: ranges.map((r) => r.text).join('\n'),
      quote: { text: ranges.map((r) => r.text).reduce(joinLines), boxId: item.card.box.id, ranges: ranges.map(({ text: _text, ...r }) => r), written: true },
    };
  }
  if (item.kind !== 'text') return null;
  const { box } = item.card;
  const ranges = [...words.querySelectorAll<HTMLElement>('[data-paragraph-index]')].flatMap((p) =>
    range.intersectsNode(p) ? (rangeIn(p, box.payload.paragraphs[Number(p.dataset.paragraphIndex)]?.text ?? '', range) ?? []) : [],
  );
  if (!ranges.length) return null;
  const said = ranges.map((r) => box.payload.paragraphs[r.paragraphIndex].text.slice(r.start, r.end));
  return {
    piece: item.id,
    at: lines.length ? boundsOf(lines) : { x: 0, y: 0, w: 0, h: 0 },
    copy: said.join('\n'),
    quote: { text: said.reduce(joinLines), boxId: box.id, ranges },
  };
}

/** Where words of the original stand on a page, and whether it is them; null when they are not there. */
export function findOnPage(words: HTMLElement, quote: PageQuote): { at: OnPage; isSure: boolean } | null {
  const texts = textsIn(words);
  const found = findLetters(texts.map((t) => lettersOf(t.data)), quote.text, quote);
  if (!found) return null;
  const piece = pieceOf(words);
  const lines = linesOf(found.ranges.flatMap(({ paragraphIndex: i, start, end }) => partOf(texts[i], start, end, piece).rects));
  return lines.length ? { at: onPage(words, lines, piece), isSure: found.isSure } : null;
}

/** Where each of these stands on the page, of those that surely do there. The letters of the page are read once for all. */
export function findAllOnPage<K>(words: HTMLElement, quotes: ReadonlyMap<K, PageQuote>): Map<K, OnPage> {
  const texts = textsIn(words);
  const letters = texts.map((t) => lettersOf(t.data));
  const piece = pieceOf(words);
  const found = new Map<K, OnPage>();
  for (const [key, quote] of quotes) {
    const there = findLetters(letters, quote.text, quote);
    const lines = there?.isSure ? linesOf(there.ranges.flatMap(({ paragraphIndex: i, start, end }) => partOf(texts[i], start, end, piece).rects)) : [];
    if (lines.length) found.set(key, onPage(words, lines, piece));
  }
  return found;
}

/** The words of a page in a frame, whose letters are in it at least by half. */
export function wordsWithin(words: HTMLElement, frame: Rect): string {
  const piece = pieceOf(words);
  const isIn = ({ x, y, w, h }: Rect) => x + w / 2 >= frame.x && x + w / 2 <= frame.x + frame.w && y + h / 2 >= frame.y && y + h / 2 <= frame.y + frame.h;
  return textOf(
    textsIn(words).flatMap((text) => {
      const [line] = partOf(text, 0, text.length, piece).rects;
      if (!line || !isIn({ ...line, x: Math.max(line.x, Math.min(frame.x, line.x + line.w)), w: 0 })) return [];
      const inside = Array.from({ length: text.length }, (_, i) => i).filter((i) => partOf(text, i, i + 1, piece).rects.some(isIn));
      return inside.length ? [partOf(text, inside[0], inside.at(-1)! + 1, piece)] : [];
    }),
  );
}
