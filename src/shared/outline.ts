// The paper as its argument orders it: the five stages, the sections in them (to any depth), the cards of each, and with
// every card the figures it speaks of, what the user added to it, and what they highlighted in its words. All three
// views, the sidebar and the export are drawn from this; nothing of it is stored.
import { isOnPage, saidIn, semanticOf } from './cardText';
import { STAGE_COLORS } from './text';
import { ARGUMENT_STAGE_LABELS, ARGUMENT_STAGES } from './types';
import type {
  ArgumentStage, ArgumentTreeNode, CanvasBox, CanvasEdge, ColorFamily, ExtraBox, FoldBox, HighlightBox, PageQuote, PageRange, PageSpot, Quote, SourceDocument,
} from './types';

export type { PageRange };

export interface OutlineCard {
  box: FoldBox;
  /** The pages it speaks about; null where no PDF was stored. */
  pages: PageRange | null;
  /** The figures it speaks of, then what the user added. What was asked about one of them stands right after it. */
  extras: ExtraBox[];
  /** Words of it, or of its pages, in the order they stand there. */
  highlights: HighlightBox[];
  /** A figure shows that something in it is only assumed. */
  unproven: boolean;
}

export interface OutlineNode {
  id: string;
  title: string;
  takeaway: string | null;
  /** 0 for a chapter, which is a stage of the argument. */
  depth: number;
  /** Which chapter it is in, counted from 0. */
  chapter: number;
  color: ColorFamily;
  pages: PageRange | null;
  /** Its own cards; they come before the sections in it. */
  cards: OutlineCard[];
  kids: OutlineNode[];
}

export interface Outline {
  title: string;
  /** All five as soon as there is a paper. */
  chapters: OutlineNode[];
  /** What has no place in the argument. */
  loose: { cards: OutlineCard[]; extras: ExtraBox[]; highlights: HighlightBox[] };
}

/** Whether it stands somewhere as a block of its own. */
export const isExtra = (box: CanvasBox): box is ExtraBox => box.type !== 'fold' && box.type !== 'highlight';

const span = (ranges: Array<PageRange | null>): PageRange | null => {
  const known = ranges.filter((r): r is PageRange => r !== null);
  return known.length ? [Math.min(...known.map((r) => r[0])), Math.max(...known.map((r) => r[1]))] : null;
};

function pagesOf(box: FoldBox): PageRange | null {
  const pages = box.payload.paragraphs.flatMap((p) => p.pageNumber ?? []);
  return pages.length ? [Math.min(...pages), Math.max(...pages)] : (box.payload.pages ?? null);
}

/** The order of the paper: by page, and on one page by paragraph. */
const inOrder = (a: OutlineCard, b: OutlineCard): number => {
  const at = (c: OutlineCard) => [c.pages?.[0] ?? Infinity, c.box.payload.paragraphs[0]?.sourceParagraphIndex ?? Infinity];
  const [pageA, indexA] = at(a);
  const [pageB, indexB] = at(b);
  return pageA === pageB ? (indexA === indexB ? 0 : indexA - indexB) : pageA - pageB;
};

/** The page something is on: a card where it begins, a figure where the paper has it, what the user made where they put it. */
function spotOf(box: FoldBox | ExtraBox): PageSpot | null {
  if (box.type !== 'fold' && box.type !== 'figure_table') return box.page;
  const page = box.type === 'fold' ? pagesOf(box)?.[0] : box.payload.pageNumber;
  return box.payload.sourceId && page ? { sourceId: box.payload.sourceId, page, y: 0 } : null;
}

/** Where what stood with a box goes once that is gone: to what it stood with itself, or else beside the page it was on. */
export function placeLeftBy(box: FoldBox | ExtraBox): Pick<ExtraBox, 'homeId' | 'page'> {
  const homeId = box.type === 'fold' ? null : box.homeId;
  return { homeId, page: homeId ? null : spotOf(box) };
}

/** Compares by the first number that is not the same. */
const inTurn = (a: ReadonlyArray<number | undefined>, b: ReadonlyArray<number | undefined>): number => a.map((v, i) => (v ?? 0) - (b[i] ?? 0)).find((d) => d !== 0) ?? 0;

/** Where words stand among others of the same file, or of the same card; what the card says, which is read first, before
 * its original. */
export function inWords(a: Quote, b: Quote): number {
  const placeOf = (q: Quote) => [isOnPage(q) || !q.written ? 1 : 0, ...(isOnPage(q) ? [q.page, q.rects[0]?.y, q.rects[0]?.x] : [q.ranges[0]?.paragraphIndex, q.ranges[0]?.start])];
  return inTurn(placeOf(a), placeOf(b));
}

/** Whether two things were put to the same card or page. */
export const standTogether = (a: ExtraBox, b: ExtraBox): boolean => a.homeId === b.homeId && a.page?.sourceId === b.page?.sourceId && a.page?.page === b.page?.page;

/** What stands with a card: the figures in the order of their pages, then what is only with it, then what was made for its
 * pages, from the first one down; each with what was asked or noted about it. */
export function threads(extras: readonly ExtraBox[]): ExtraBox[][] {
  const placeOf = (e: ExtraBox) => (e.type === 'figure_table' ? [0, e.payload.pageNumber ?? Number.MAX_SAFE_INTEGER, 0] : [1, e.page?.page ?? 0, e.page?.y ?? 0]);
  const sorted = [...extras].sort((a, b) => inTurn(placeOf(a), placeOf(b)));
  const byId = new Map(extras.map((e) => [e.id, e]));
  const parentOf = (e: ExtraBox): string | null => {
    const asked = e.type === 'qa' ? byId.get(e.payload.parentQABoxId ?? '') : undefined;
    return (asked && standTogether(asked, e) ? asked : byId.get(e.homeId ?? ''))?.id ?? null;
  };
  const seen = new Set<ExtraBox>();
  const thread = (e: ExtraBox): ExtraBox[] => (seen.has(e) ? [] : (seen.add(e), [e, ...sorted.filter((o) => parentOf(o) === e.id).flatMap(thread)]));
  return [...sorted.filter((e) => parentOf(e) === null), ...sorted].map(thread).filter((t) => t.length);
}

export const stageId = (workspaceId: string, stage: ArgumentStage): string => `tn_${workspaceId}_${stage}`;

/** The stages of a paper, as they are stored, or as they are before anything was put into them. */
export const stagesOf = ({ treeNodes, workspace }: { treeNodes: ArgumentTreeNode[]; workspace: { id: string } }): ArgumentTreeNode[] =>
  ARGUMENT_STAGES.map((stage, order) =>
    treeNodes.find((n) => n.parentId === null && n.stage === stage) ??
    { id: stageId(workspace.id, stage), workspaceId: workspace.id, parentId: null, stage, title: ARGUMENT_STAGE_LABELS[stage], order });

export function outlineOf(snapshot: {
  boxes: CanvasBox[]; treeNodes: ArgumentTreeNode[]; edges: CanvasEdge[]; sources: SourceDocument[]; workspace: { id: string; title: string };
}): Outline {
  const { boxes, treeNodes, edges, sources } = snapshot;
  // what one card says another does not really test is only assumed; the card that does not test it is not
  const assumed = new Set(edges.flatMap((e) => (e.relationType === 'unverified_assumption' ? [e.targetBoxId] : [])));
  const cards = new Map<string, OutlineCard>();
  for (const b of boxes) if (b.type === 'fold') cards.set(b.id, { box: b, pages: pagesOf(b), extras: [], highlights: [], unproven: assumed.has(b.id) });

  const kidsOf = new Map<string | null, ArgumentTreeNode[]>();
  for (const n of [...treeNodes].sort((a, b) => a.order - b.order)) kidsOf.set(n.parentId, [...(kidsOf.get(n.parentId) ?? []), n]);
  const ownCards = new Map<string | null, OutlineCard[]>();
  for (const c of cards.values()) ownCards.set(c.box.treeNodeId, [...(ownCards.get(c.box.treeNodeId) ?? []), c]);
  for (const list of ownCards.values()) list.sort(inOrder);

  const placed = new Set<OutlineCard>();
  const build = (n: ArgumentTreeNode, depth: number, chapter: number, color: ColorFamily): OutlineNode => {
    const own = ownCards.get(n.id) ?? [];
    own.forEach((c) => placed.add(c));
    const kids = (kidsOf.get(n.id) ?? []).map((k) => build(k, depth + 1, chapter, color));
    return { id: n.id, title: n.title || (n.stage ? ARGUMENT_STAGE_LABELS[n.stage] : ''), takeaway: n.takeaway ?? null, depth, chapter, color, pages: span([...own.map((c) => c.pages), ...kids.map((k) => k.pages)]), cards: own, kids };
  };
  const isThere = sources.length + boxes.length + treeNodes.length > 0;
  const chapters = isThere ? stagesOf(snapshot).map((n, i) => build(n, 0, i, STAGE_COLORS[ARGUMENT_STAGES[i]])) : [];

  const outline: Outline = {
    title: snapshot.workspace.title,
    chapters,
    loose: { cards: [...cards.values()].filter((c) => !placed.has(c)).sort(inOrder), extras: [], highlights: [] },
  };

  const all = cardsOf(outline);
  const added = new Map(boxes.filter(isExtra).map((b) => [b.id, b]));
  /** The card something stands with: the one it was put to, that of the figure it is about, or the one about its page. */
  const cardWith = (id: string | null, seen = 0): OutlineCard | null => {
    const box = added.get(id ?? '');
    if (!box || seen > added.size) return cards.get(id ?? '') ?? null;
    const spot = spotOf(box);
    const quote = box.type === 'note' || box.type === 'qa' ? box.payload.quote : undefined;
    const isBeside = quote && isOnPage(quote) && quote.sourceId === spot?.sourceId && quote.page === spot.page;
    return cardWith(box.homeId, seen + 1) ?? (isBeside ? cardOfWords(outline, quote) : spot && cardOnPage(all, spot.sourceId, spot.page));
  };
  const put = (b: ExtraBox) => (cardWith(b.id) ?? outline.loose).extras.push(b);
  for (const b of boxes) if (b.type === 'figure_table') put(b);
  // words may be those of a caption, and then go with the card of its figure
  for (const b of boxes) {
    if (isExtra(b) && b.type !== 'figure_table') put(b);
    if (b.type !== 'highlight') continue;
    const { quote } = b.payload;
    ((isOnPage(quote) ? cardOfWords(outline, quote) : cardWith(quote.boxId)) ?? outline.loose).highlights.push(b);
  }
  for (const place of [...cards.values(), outline.loose]) {
    place.extras = threads(place.extras).flat();
    place.highlights.sort((a, b) => inWords(a.payload.quote, b.payload.quote));
  }
  return outline;
}

/** Every section, from the top down. */
export function sectionsOf(outline: Outline): OutlineNode[] {
  const walk = (n: OutlineNode): OutlineNode[] => [n, ...n.kids.flatMap(walk)];
  return outline.chapters.flatMap(walk);
}

/** The cards of a section and of all that are in it. */
export const cardsUnder = (n: OutlineNode): OutlineCard[] => [...n.cards, ...n.kids.flatMap(cardsUnder)];

/** Every card, in the order of the argument. */
export const cardsOf = (outline: Outline): OutlineCard[] => [...sectionsOf(outline).flatMap((n) => n.cards), ...outline.loose.cards];

/** The card that speaks about a page: the one with the fewest others, or else the last one before it. */
export function cardOnPage(all: readonly OutlineCard[], sourceId: string, page: number): OutlineCard | null {
  const cards = all.filter((c) => c.pages && c.box.payload.sourceId === sourceId);
  const length = (c: OutlineCard) => c.pages![1] - c.pages![0];
  const on = cards.filter((c) => c.pages![0] <= page && page <= c.pages![1]).sort((a, b) => length(a) - length(b));
  const before = cards.filter((c) => c.pages![0] < page).sort((a, b) => b.pages![0] - a.pages![0]);
  return on[0] ?? before[0] ?? cards[0] ?? null;
}

/** The card of words on a page: the one that has them in its original or with its figure, or the one about the page. */
export function cardOfWords(outline: Outline, quote: PageQuote): OutlineCard | null {
  const all = cardsOf(outline);
  const box = saidIn(all.flatMap((c) => [c.box, ...c.extras]), quote);
  return (box && all.find((c) => [c.box, ...c.extras].includes(box))) ?? cardOnPage(all, quote.sourceId, quote.page);
}

/** What a card can have, for the filter. `highlight` is one that says nothing but its colour. */
export const MARKS = ['claim', 'method', 'evidence', 'critique', 'highlight', 'underline', 'annotation', 'note', 'qa', 'interactive', 'citation', 'figure', 'unproven'] as const;
export type Mark = (typeof MARKS)[number];

const meaningOf = (color: ColorFamily): Mark => semanticOf(color) ?? 'highlight';
/** What a block is among them. A note on words is an annotation, and has them highlighted. */
const kindsOf = (b: ExtraBox | HighlightBox): Mark[] => {
  // a line under words is one of its own, and means what its colour means
  if (b.type === 'highlight') return b.payload.style === 'underline' ? ['underline', ...(semanticOf(b.payload.color) ? [semanticOf(b.payload.color)!] : [])] : [meaningOf(b.payload.color)];
  if (b.type === 'note' && b.payload.quote) return ['annotation', meaningOf(b.payload.colorTheme)];
  return [b.type === 'figure_table' ? 'figure' : b.type];
};

/** What is in its words, beside it, and with its figures. */
export const marksOf = (card: Pick<OutlineCard, 'extras' | 'highlights' | 'unproven'>): Set<Mark> =>
  new Set([...card.highlights, ...card.extras].flatMap(kindsOf).concat(card.unproven ? ['unproven'] : []));

/** The same paper with only some of its cards, and the sections those are in. What belongs to no card goes. */
export function keepCards(outline: Outline, keep: (card: OutlineCard) => boolean): Outline {
  const prune = (n: OutlineNode): OutlineNode[] => {
    const cards = n.cards.filter(keep);
    const kids = n.kids.flatMap(prune);
    return cards.length || kids.length ? [{ ...n, cards, kids, pages: span([...cards.map((c) => c.pages), ...kids.map((k) => k.pages)]) }] : [];
  };
  return { ...outline, chapters: outline.chapters.flatMap(prune), loose: { cards: outline.loose.cards.filter(keep), extras: [], highlights: [] } };
}

/** One section with all that is in it, and the names of those it is in itself; everything when it is not there. */
export function branchOf(outline: Outline, sectionId: string): Outline {
  const cut = (n: OutlineNode): OutlineNode[] =>
    n.id === sectionId ? [n] : n.kids.flatMap(cut).map((kid) => ({ ...n, takeaway: null, pages: kid.pages, cards: [], kids: [kid] }));
  const chapters = outline.chapters.flatMap(cut);
  return chapters.length ? { ...outline, chapters, loose: { cards: [], extras: [], highlights: [] } } : outline;
}

/** What the filter can hide: each kind of mark and each meaning of a colour, and the cards that have none of them. */
export const FILTER_KINDS = [...MARKS, 'unmarked'] as const;
export type FilterKind = (typeof FILTER_KINDS)[number];

const isMark = (k: string): k is Mark => (MARKS as readonly string[]).includes(k);
/** What a box of the user's is, as the filter sees it: its kind and what its colour means; none for the paper's own. */
export const markKindsOf = (box: CanvasBox): Mark[] => (box.type === 'fold' ? [] : kindsOf(box).filter(isMark));

/** Whether a box is left: it goes when its kind or what its colour means is hidden; one that is no kind of mark goes
 * with 「没有标记的」 only where it stands alone. */
const shows = (hidden: readonly FilterKind[], alone = false) => (box: CanvasBox) => {
  const kinds = markKindsOf(box);
  return kinds.length === 0 ? !(alone && hidden.includes('unmarked')) : !kinds.some((k) => hidden.includes(k));
};

/** The boxes without those of a kind that is hidden, the very same list when nothing is; the marks on words are
 * painted from these. */
export function shownBoxes<B extends CanvasBox>(boxes: B[], hidden: readonly FilterKind[]): B[] {
  if (!hidden.some((k) => k !== 'unmarked' && k !== 'unproven')) return boxes;
  return boxes.filter(shows(hidden));
}

/** The paper without what is `hidden`: a kind that is off goes from every card, and a card goes when nothing of the
 * user's is left on it, or when it had nothing and 「没有标记的」 is off. Everything when nothing is hidden. */
export function filterOutline(outline: Outline, hidden: readonly FilterKind[]): Outline {
  if (!hidden.length) return outline;
  const strip = (c: OutlineCard): OutlineCard => ({ ...c, extras: c.extras.filter(shows(hidden)), highlights: c.highlights.filter(shows(hidden)) });
  const left = (c: OutlineCard) => [...marksOf(c)].filter((k) => !hidden.includes(k)).length;
  const keep = (c: OutlineCard) => left(strip(c)) > 0 || (marksOf(c).size === 0 && !hidden.includes('unmarked'));
  const stripAll = (n: OutlineNode): OutlineNode => ({ ...n, cards: n.cards.map(strip), kids: n.kids.map(stripAll) });
  const kept = keepCards(outline, keep);
  const { extras, highlights } = outline.loose;
  return {
    ...kept,
    chapters: kept.chapters.map(stripAll),
    loose: { cards: kept.loose.cards.map(strip), extras: extras.filter(shows(hidden, true)), highlights: highlights.filter(shows(hidden, true)) },
  };
}
