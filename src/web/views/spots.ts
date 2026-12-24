// Where something that is carried along by the pointer goes when it is let go, and how that shows meanwhile. Carrying
// something elsewhere changes what it belongs to (a page, a card, a place in the argument); where it then stands is up
// to the view, as for everything else.
import { isOnPage, markedIn } from '../../shared/cardText';
import type { Where } from '../../shared/framework';
import { inWords } from '../../shared/outline';
import type { BoxType, PageSpot, PaperView, Quote, XY } from '../../shared/types';
import { amongBoxes, amongNames } from './arrange';
import type { Shown } from './follow';
import { awayFrom, isStage, pageId, type Item, type Rect, type ViewLayout } from './layout';
import { wordsOn } from './places';
import { CARD_GAP, downThePage, GUTTER, isAfter, PAGE_WIDTH, readWidth } from './readLayout';

/** A place beside a page. `others`: how far down the page the rest of what was made for it stands now, so that all of it
 * keeps its order. */
export interface BesidePage { spot: PageSpot; others: Record<string, number> }

/** `cardId`: a card, or a figure or cited paper that something is put to. */
export type Target = ({ to: 'page' } & BesidePage) | { to: 'card'; cardId: string } | { to: 'framework'; where: Where };

export interface Landing {
  target: Target;
  /** What it goes to is ringed, and where it comes in between a line is drawn. */
  into: Item | null;
  line: Rect | null;
}

/** A card the user made: it has no words of the original. */
const isOwn = (item: Item) => item.kind === 'card' && !item.card.box.payload.paragraphs.length;

/** Beside its pages what the paper says stays where it is, its figures too; elsewhere all but the stages can be moved. */
export function canCarry(view: PaperView, item: Item): boolean {
  switch (item.kind) {
    case 'extra':
      return view !== 'read' || item.box.type !== 'figure_table';
    case 'card':
      return view !== 'read' || isOwn(item);
    case 'frame':
      return !isStage(item.node);
    case 'label':
      return view !== 'read' && !isStage(item.node);
    default:
      return false;
  }
}

/** What takes something else with it, each one whatever comes before it here: notes, questions and demos go to any of
 * them, a cited paper to a figure or a card, a figure to a card. */
const TAKING: readonly BoxType[] = ['citation', 'figure_table', 'fold'];
const takes = (by: BoxType, carried: BoxType | null): boolean => TAKING.indexOf(by) > (carried ? TAKING.indexOf(carried) : -1);

interface Block { id: string | null; type: BoxType | null; h: number; home: Item | null }
/** Something that is not on the canvas yet. */
const NEW: Block = { id: null, type: null, h: 0, home: null };

/** What a piece stands with: what it was put to, where the view shows that, or else its card. */
function homeOf(layout: ViewLayout, piece: Item): Item | null {
  const at = (id: string | null | undefined) => layout.items.find((i) => i.id === id);
  return piece.kind === 'extra' ? (at(piece.box.homeId) ?? at(piece.parent) ?? null) : null;
}

/** Null where letting go changes nothing. `item` is null for what comes from outside. */
export function landingAt({ view, layout }: Shown, item: Item | null, at: XY): Landing | null {
  if (item && item.kind !== 'extra') return view === 'tree' ? amongNames(layout, item, at) : view === 'nested' ? amongBoxes(layout, item, at) : item.kind === 'card' ? cardToPage(layout, item, at) : null;
  const block: Block = item ? { id: item.id, type: item.box.type, h: item.h, home: homeOf(layout, item) } : NEW;
  const on = takerNear(layout, block, at, 0);
  const beside = on ? null : blockToPage(layout, block, at);
  if (beside) return beside;
  const to = on ?? takerNear(layout, block, at, REACH);
  return !to || to === block.home ? null : { target: { to: 'card', cardId: to.id }, into: to, line: null };
}

/** Where there are no pages, what is let go this close to a card goes to it. */
const REACH = 80;

/** What something let go on a piece goes to: that card, figure or cited paper, or else what the piece stands with. */
function takerOf(layout: ViewLayout, piece: Item | null, carried: Block): Item | null {
  if (!piece || piece.id === carried.id || (piece.kind !== 'card' && piece.kind !== 'extra')) return null;
  return takes(piece.kind === 'card' ? 'fold' : piece.box.type, carried.type) ? piece : takerOf(layout, homeOf(layout, piece), carried);
}

/** The one at a point, or the nearest at most so far from it. */
function takerNear(layout: ViewLayout, carried: Block, at: XY, reach: number): Item | null {
  const near = layout.items
    .map((i) => ({ i, far: awayFrom(i, at) }))
    .filter(({ far }) => far <= reach)
    .sort((a, b) => a.far - b.far);
  for (const { i } of near) {
    const to = takerOf(layout, i, carried);
    if (to) return to;
  }
  return null;
}

type Page = Extract<Item, { kind: 'page' }>;
/** The space between two pages still belongs to the one below it. */
const ABOVE_PAGE = 14;

const rowsOf = (layout: ViewLayout): Item[] =>
  layout.items.filter((i) => i.kind === 'page' || i.kind === 'text' || i.kind === 'gist' || i.kind === 'label').sort((a, b) => a.y - b.y);
/** What of the file is at a height: up to where the next page begins, since what stands beside one can reach past its end. */
function rowAt(layout: ViewLayout, y: number): Item | null {
  const rows = rowsOf(layout);
  return rows.filter((i) => i.y - ABOVE_PAGE <= y).pop() ?? rows[0] ?? null;
}
function pageAt(layout: ViewLayout, y: number): Page | null {
  const at = rowAt(layout, y);
  return at?.kind === 'page' ? at : null;
}
/** The card whose original words are at a height, in a file without pages. */
export function cardTextAt(layout: ViewLayout, y: number): string | null {
  const at = rowAt(layout, y);
  return at?.kind === 'text' ? at.card.box.id : null;
}

interface Pile { item: Item; top: number; end: number }

/** What stands beside a page, from the top down: a card or a figure with all that was added to it, and with the Chinese
 * of what it says that follows it; a block of the page; the Chinese of what a card above goes on to say here. */
function besideOf(layout: ViewLayout, page: Page, without: string | null = null): Pile[] {
  const next = Math.min(...layout.items.filter((i) => i.kind === 'page' && i.y > page.y).map((i) => i.y));
  const piles = layout.items
    .filter((i) => (i.kind === 'card' || i.kind === 'extra' || i.kind === 'zh') && i.parent === undefined && i.id !== without && i.y >= page.y && i.y < next && i.x > page.x + page.w)
    .map((item) => ({ item, top: item.y, end: Math.max(...layout.items.filter((i) => i.id === item.id || i.parent === item.id).map((i) => i.y + i.h)) }))
    .sort((a, b) => a.top - b.top);
  return piles.reduce<Pile[]>((all, pile) => {
    const last = all.at(-1);
    if (pile.item.kind === 'zh' && last?.item.kind === 'card' && last.item.card.box.id === pile.item.card.box.id) last.end = Math.max(last.end, pile.end);
    else all.push(pile);
    return all;
  }, []);
}

const placeBeside = (page: Page, piles: Pile[], down: number): BesidePage => ({
  spot: { sourceId: page.sourceId, page: page.page, y: down / page.h },
  others: Object.fromEntries(piles.flatMap(({ item }) => (item.kind === 'extra' && item.box.page ? [[item.id, (item.y - page.y) / page.h]] : []))),
});

/** The place beside the page at a height of the canvas; null where the view shows no page there. */
export function pageSpotAt(layout: ViewLayout, y: number, carried: string | null = null): BesidePage | null {
  const page = pageAt(layout, y);
  if (!page) return null;
  const piles = besideOf(layout, page, carried);
  const lowest = Math.max(page.h, ...piles.map((p) => p.end - page.y));
  return placeBeside(page, piles, Math.max(-ABOVE_PAGE, Math.min(y - page.y, lowest)));
}

/** Parts of the height of a page that are too little to be seen. */
const HAIR = 0.001;

/** The place beside the page for what one writes about words on it: as high as they stand, and among what was written
 * about others in the order of the words. */
export function spotForWords(layout: ViewLayout, quote: Quote): BesidePage | null {
  const words = wordsOn(layout, quote);
  const beside = words && pageSpotAt(layout, words.y);
  if (!beside) return null;
  const { spot, others } = beside;
  const there = markedIn(layout.items.flatMap((i) => (i.kind === 'extra' && others[i.id] !== undefined ? [i.box] : [])));
  const about = there.filter((m) => isOnPage(m.quote) && m.quote.sourceId === spot.sourceId && m.quote.page === spot.page);
  const heights = (come: 'before' | 'after') => about.filter((m) => inWords(m.quote, quote) > 0 === (come === 'after')).map((m) => others[m.id]);
  const y = Math.max(Math.min(spot.y, ...heights('after').map((h) => h - HAIR)), ...heights('before'));
  return { spot: { ...spot, y }, others };
}

/** The place beside this page at the height `y` that one is looking at, or at its top; null where the view does not show
 * the page. Not under all that stands there: the cards and figures of a page are often longer than the page, and one
 * would write about a page that is out of sight. */
export function besidePage(layout: ViewLayout, sourceId: string, page: number, y = -Infinity): BesidePage | null {
  const rows = rowsOf(layout);
  const at = rows.find((i) => i.kind === 'page' && pageId(i.sourceId, i.page) === pageId(sourceId, page));
  if (!at) return null;
  const next = rows.find((i) => i.y > at.y)?.y ?? Infinity;
  return pageSpotAt(layout, Math.max(at.y, Math.min(y, next - ABOVE_PAGE - 1)));
}

function blockToPage(layout: ViewLayout, item: Block, at: XY): Landing | null {
  const page = pageAt(layout, at.y);
  const beside = pageSpotAt(layout, at.y, item.id);
  if (!page || !beside) return null;
  const asked = beside.spot.y * page.h;
  const piles = besideOf(layout, page, item.id);
  const ofPage = (i: Item) => i.kind === 'extra' && i.box.page !== null;
  const next = piles.find((p) => (ofPage(p.item) ? page.y + asked < p.top : isAfter(p.top, page.y + asked)));
  const last = piles[(next ? piles.indexOf(next) : piles.length) - 1];
  const free = page.y + downThePage(asked, item.h, page.h);
  const y = Math.min(Math.max(free, last ? last.end + CARD_GAP / 2 : page.y), next ? next.top - CARD_GAP / 2 : Infinity);
  const column = (layout.fit ?? readWidth(false)) - PAGE_WIDTH - GUTTER;
  return { target: { to: 'page', ...beside }, into: page, line: { x: page.x + PAGE_WIDTH + GUTTER, y, w: column, h: 0 } };
}

function cardToPage(layout: ViewLayout, item: Extract<Item, { kind: 'card' }>, at: XY): Landing | null {
  const page = pageAt(layout, at.y);
  const { sourceId } = item.card.box.payload;
  if (!page || (page.sourceId === sourceId && page.page === item.card.pages?.[0])) return null;
  return { target: { to: 'page', spot: { sourceId: page.sourceId, page: page.page, y: 0 }, others: {} }, into: page, line: null };
}
