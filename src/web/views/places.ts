// Places of the paper and where a view shows them: the same card is itself in one view, a row or a name in another.
// And the other way round: which place a window is on.
import { isOnPage } from '../../shared/cardText';
import { cardOfWords, cardOnPage, cardsOf, cardsUnder, sectionsOf, type Outline } from '../../shared/outline';
import type { PaperView, Quote } from '../../shared/types';
import type { Place } from '../store/workspaceStore';
import { boundsOf, frameId, gistId, headingId, idOf, labelId, pageId, textId, type Item, type Rect, type ViewLayout } from './layout';
import type { WindowRect } from './stage';

/** The piece that shows a place; null when the view has none (it is gone, or filtered out). */
export function placeIn(layout: ViewLayout, outline: Outline, place: Place): Item | null {
  const at = (id: string) => layout.items.find((i) => i.id === id);
  const ofCard = (id: string): Item | null =>
    at(id) ??
    layout.items.find((i) => i.kind === 'gist' && i.cards.some((c) => c.box.id === id)) ??
    layout.items.find((i) => (i.kind === 'label' || i.kind === 'heading') && i.node.cards.some((c) => c.box.id === id)) ??
    null;
  const ofBox = (id: string): Item | null => {
    const all = cardsOf(outline);
    const marked = [...all, outline.loose].flatMap((c) => c.highlights).find((h) => h.id === id);
    if (marked) return ofWords(marked.payload.quote);
    const home = all.find((c) => c.extras.some((e) => e.id === id));
    return ofCard(id) ?? (home ? ofCard(home.box.id) : null);
  };
  const ofWords = (quote: Quote): Item | null => {
    const card = isOnPage(quote) ? cardOfWords(outline, quote) : cardsOf(outline).find((c) => c.box.id === quote.boxId);
    const page = isOnPage(quote) ? at(pageId(quote.sourceId, quote.page)) : undefined;
    // what a card says is in the card, not in its original
    const original = card && !(!isOnPage(quote) && quote.written) ? at(textId(card)) : null;
    return page ?? original ?? (isOnPage(quote) ? (card && ofCard(card.box.id)) ?? null : ofBox(quote.boxId));
  };
  if (place.kind === 'page') {
    const card = cardOnPage(cardsOf(outline), place.sourceId, place.page);
    return at(pageId(place.sourceId, place.page)) ?? (card && ofCard(card.box.id));
  }
  if (place.kind === 'box') return ofBox(place.id);
  if (place.kind === 'words') return ofWords(place.quote);
  const node = sectionsOf(outline).find((n) => n.id === place.id);
  if (!node) return null;
  const first = cardsUnder(node)[0];
  return [headingId, frameId, gistId, labelId].map((id) => at(id(node))).find(Boolean) ?? (first ? ofCard(first.box.id) : null);
}

/** Where words are on the canvas: on their page, when it is there and they were found on it. */
export function wordsOn(layout: ViewLayout, quote: Quote): Rect | null {
  const page = isOnPage(quote) && quote.rects.length && layout.items.find((i) => i.id === pageId(quote.sourceId, quote.page));
  if (!page) return null;
  const { x, y, w, h } = boundsOf(quote.rects);
  return { x: page.x + x * page.w, y: page.y + y * page.h, w: w * page.w, h: h * page.h };
}

/** The box around a section, or its name; with ROOT_ID the name of the paper. */
export const sectionPiece = (layout: ViewLayout, id: string): Item | null =>
  layout.items.find((i) => (i.kind === 'frame' || i.kind === 'label' || i.kind === 'root') && idOf(i) === id) ?? null;

/** The first page a card is about, or the one a figure is on. */
function pageBeside(item: Item): string | null {
  if (item.kind === 'card') return item.card.pages && item.card.box.payload.sourceId && pageId(item.card.box.payload.sourceId, item.card.pages[0]);
  const figure = item.kind === 'extra' && !item.parent && item.box.type === 'figure_table' ? item.box.payload : null;
  return figure?.sourceId && figure.pageNumber ? pageId(figure.sourceId, figure.pageNumber) : null;
}

/** Where one starts to read a piece: a card or a figure at the top of its page, as long as `room` then still has the
 * beginning of it in it; what begins a chapter, from the name of the chapter. */
export function readingStart(layout: ViewLayout, item: Item, room: number): Rect {
  const beside = pageBeside(item);
  const page = beside && layout.items.find((i) => i.id === beside);
  const start = page && page.y < item.y && item.y + Math.min(item.h, CARD_START) - page.y <= room ? page : item;
  const name = layout.items.find((i) => i.kind === 'heading' && i.y < start.y && start.y - i.y - i.h <= UNDER_NAME);
  return name ? { ...start, y: name.y, h: start.y + start.h - name.y } : start;
}
/** The title of a card and its first lines. */
const CARD_START = 120;
/** What stands closer than this under the name of a chapter begins it. */
const UNDER_NAME = 13;

/** The section a piece shows, or is in. */
export function sectionOf(item: Item): string | null {
  switch (item.kind) {
    case 'card':
      return item.node?.id ?? null;
    case 'extra':
    case 'text':
    case 'zh':
      return item.card?.box.treeNodeId ?? null;
    case 'page':
    case 'root':
      return null;
    default:
      return item.node.id;
  }
}

/** Whether some of a piece is in the window, under the buttons. */
export const isBeforeEyes = (r: Rect, win: WindowRect): boolean => r.y + r.h > win.line && r.y < win.y + win.h && r.x + r.w > win.x && r.x < win.x + win.w;

export interface Sight {
  page: { sourceId: string; page: number } | null;
  /** Null where no one section is what the window is on. */
  sectionId: string | null;
}

/** How far down the window the eye rests on a page, with what is said about it beside it. */
const EYE = 0.3;

/** What a window is on. Rows are read from the one at the top. */
export function sightOf(view: PaperView, layout: ViewLayout, win: WindowRect): Sight {
  const eye = { x: win.x + win.w / 3, y: win.y + win.h * EYE };
  if (view === 'tree') return { page: null, sectionId: null };
  if (view === 'nested') {
    const under = layout.items.filter((i) => i.x <= eye.x && eye.x <= i.x + i.w && i.y <= eye.y && eye.y <= i.y + i.h);
    return { page: null, sectionId: under.length ? sectionOf(under[under.length - 1]) : null };
  }
  let page: Sight['page'] = null;
  let most = 0;
  let reading: Item | null = null;
  let first: Item | null = null;
  for (const i of layout.items) {
    const seen = Math.min(i.y + i.h, win.y + win.h) - Math.max(i.y, win.y);
    if (i.kind === 'page' && seen > most + 1) {
      most = seen;
      page = { sourceId: i.sourceId, page: i.page };
    }
    const row = i.kind === 'gist' || i.kind === 'label';
    if (!row && i.kind !== 'card') continue;
    first ??= i;
    if (i.y <= (row ? win.line + 1 : eye.y) && (!reading || i.y >= reading.y)) reading = i;
  }
  reading ??= first;
  return { page, sectionId: reading && sectionOf(reading) };
}

/** The piece at the top of the window, `line` being where the content starts under the buttons: it keeps its place when
 * pieces above it grow. A page rather than the card beside it. */
export function topPiece(layout: ViewLayout, line: number): Item | null {
  const below = layout.items.filter((i) => i.kind !== 'frame' && i.y + i.h > line);
  const rank = (i: Item) => Math.max(i.y, line) + (i.kind === 'page' || i.kind === 'text' ? 0 : 0.5);
  return below.reduce<Item | null>((best, i) => (!best || rank(i) < rank(best) ? i : best), null);
}
