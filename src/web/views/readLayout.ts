// 通读: the whole paper from its first page to its last.
//   Full      the pages at the left, one under the other, and beside them the cards that speak about them, the figures
//             that are on them, and what the user made for each page
//   Takeaway  one column: each chapter by name, then every section directly in it in a sentence
//   Topic     the same as a table of contents, to any depth
// The last two are the file folded, not another text about it: any section opens back to its pages where it stands,
// while the rest stays folded.
import { isOnPage, markedIn } from '../../shared/cardText';
import { countOf } from '../../shared/figureHome';
import { cardsOf, cardsUnder, sectionsOf, threads, type Outline, type OutlineCard, type OutlineNode, type PageRange } from '../../shared/outline';
import type { ExtraBox, FigureTableBox, SourceDocument, TextLevel } from '../../shared/types';
import { asSection, boundsOf, gistId, headingId, labelId, pageId, textId, zhId, type Cite, type Item, type LayoutInput, type Piece, type ViewLayout } from './layout';

/** Wide enough to read the two columns of a paper. */
export const PAGE_WIDTH = 640;
/** Between the pages and the cards: the bars of the pages cited, and the lines from them. */
export const GUTTER = 52;
export const CARD_WIDTH = 296;
/** Beside the Chinese of the pages the cards are wider: even so it is longer than the pages it is about. */
export const COMPARE_WIDTH = 480;
export const COLUMN_WIDTH = 640;
const PAGE_GAP = 14;
export const CARD_GAP = 20;
const LINKED_GAP = 52;
const EXTRA_INDENT = 24;
const EXTRA_GAP = 10;
const HEADING = 32;
const ABOVE_HEADING = 16;
const BELOW_HEADING = 12;
const ROW_GAP = 12;
const LABEL_HEIGHT = 36;
/** A card starts at the latest this far above the end of the page it speaks about. */
const BESIDE = 120;
/** What is put this near to the top of a page, or of a card, stands at the top, before that card. */
const AT_TOP = 40;
/** How far down its page a block stands while nothing is in its way: not over the end of it when there is room on it. */
export function downThePage(asked: number, block: number, page: number): number {
  const down = Math.max(0, Math.min(asked, page - block));
  return down <= AT_TOP ? 0 : down;
}
/** Whether a card or figure that begins at `top` comes after a block that was put at `asked`. */
export const isAfter = (top: number, asked: number): boolean => asked <= top + AT_TOP;
const LANES = 3;
const BARS_X = PAGE_WIDTH + 12;
/** How wide the file is read, with whatever amount of text: pages and cards together. */
export const readWidth = (compare: boolean): number => PAGE_WIDTH + GUTTER + (compare ? COMPARE_WIDTH : CARD_WIDTH);

export interface ReadInput extends LayoutInput {
  level: TextLevel;
  sources: SourceDocument[];
  /** Height of a page as a fraction of its width. */
  ratioOf(sourceId: string, page: number): number;
  /** Leave out the pages that nothing is about (while the filter is on). */
  onlyCited: boolean;
  /** The sections that are opened back to their pages, where the rest is folded. */
  opened: ReadonlySet<string>;
  /** 双语对照: the cards write the Chinese of what they say. */
  compare?: boolean;
}

/** What stands beside the pages: a card, or a figure by itself. */
export interface ReadingEntry {
  id: string;
  /** The card, or the one that speaks of the figure. */
  card: OutlineCard;
  figure: FigureTableBox | null;
  under: ExtraBox[];
  node: OutlineNode;
  chapter: OutlineNode;
  /** The file it is read with, and the pages of it that it speaks about. */
  file: string | null;
  pages: PageRange | null;
  /** The page it starts beside, and where on it: by the words of a card, by the number of a figure. */
  from: number;
  at: number;
}

/** A figure whose page is known stands there, with what was asked about it; the rest stays under the card. */
function standing(card: OutlineCard): { under: ExtraBox[]; figures: Array<{ figure: FigureTableBox; under: ExtraBox[]; page: number }> } {
  const under: ExtraBox[] = [];
  const figures: ReturnType<typeof standing>['figures'] = [];
  for (const [first, ...about] of threads(card.extras)) {
    if (first.type === 'figure_table' && first.payload.pageNumber !== null) figures.push({ figure: first, under: about, page: first.payload.pageNumber });
    else under.push(first, ...about);
  }
  return { under, figures };
}

/** The first words of the paper in a card. One of the user's own comes first on its page: there it was made, and there one
 * sees the page with it. Null where nothing says where it is. */
const wordOf = ({ pages, box }: OutlineCard): number | null => box.payload.paragraphs[0]?.sourceParagraphIndex ?? (pages ? -1 : null);

/** By page; on one page the cards in the order of its words, then the figures by their numbers. */
const inPaper = (a: ReadingEntry, b: ReadingEntry): number => a.from - b.from || Number(!!a.figure) - Number(!!b.figure) || a.at - b.at;

/** The cards and figures of the argument in the order of the paper. A card without pages, such as the user's own, stays
 * with the card before it in its chapter, or else with the one after. */
export function readingOrder(outline: Outline): ReadingEntry[] {
  const files = new Map<string | null, ReadingEntry[]>();
  const add = (entry: ReadingEntry) => files.set(entry.file, [...(files.get(entry.file) ?? []), entry]);
  for (const chapter of outline.chapters) {
    const inIt = (node: OutlineNode): Array<{ card: OutlineCard; node: OutlineNode }> => [...node.cards.map((card) => ({ card, node })), ...node.kids.flatMap(inIt)];
    const cards = inIt(chapter);
    const first = cards.find((c) => c.card.pages)?.card ?? cards.find((c) => c.card.box.payload.sourceId)?.card;
    let [file, from, at] = [first?.box.payload.sourceId ?? null, first?.pages?.[0] ?? null, (first && wordOf(first)) ?? 0];
    for (const { card, node } of cards) {
      file = card.box.payload.sourceId ?? file;
      from = card.pages?.[0] ?? from;
      at = wordOf(card) ?? at;
      const before = files.get(file)?.findLast((e) => !e.figure);
      const { under, figures } = standing(card);
      add({ id: card.box.id, card, figure: null, under, node, chapter, file, pages: card.pages, from: from ?? before?.from ?? 1, at });
      for (const { figure, under: about, page } of figures) {
        add({ id: figure.id, card, figure, under: about, node, chapter, file: figure.payload.sourceId ?? file, pages: [page, page], from: page, at: countOf(figure.payload.label) });
      }
    }
  }
  return [...files.values()].flatMap((list) => list.sort(inPaper));
}

/** Where the name of each chapter goes: where most of it begins, and for the one the paper begins with, at its beginning.
 * A card that does not stand under the name of its chapter says itself what it is in. */
export function beginnings(entries: ReadingEntry[]): Set<ReadingEntry> {
  const runs = new Map<OutlineNode, Array<{ start: ReadingEntry; cards: number }>>();
  const inOrder = entries.filter((e) => !e.figure);
  inOrder.forEach((e, i, cards) => {
    const own = runs.get(e.chapter) ?? [];
    if (i > 0 && cards[i - 1].chapter === e.chapter) own[own.length - 1].cards++;
    else runs.set(e.chapter, [...own, { start: e, cards: 1 }]);
  });
  return new Set([...runs.values()].map((own) => own.find((r) => r.start === inOrder[0] || r.cards * 2 > Math.max(...own.map((o) => o.cards)))!.start));
}

interface Made { box: ExtraBox; y: number; under: ExtraBox[]; card: OutlineCard | null }

/** What the user made for the pages of these files, with what was asked about it, from the top of each page down;
 * page → blocks. */
function madeForPages(outline: Outline, sources: SourceDocument[]): Map<string, Made[]> {
  const made = new Map<string, Made[]>();
  for (const card of [...cardsOf(outline), null]) {
    for (const thread of threads((card ?? outline.loose).extras)) {
      let last: Made | null = null;
      for (const box of thread) {
        const { page } = box;
        if (page && page.page <= (sources.find((s) => s.id === page.sourceId)?.pageCount ?? 0)) {
          const id = pageId(page.sourceId, page.page);
          made.set(id, [...(made.get(id) ?? []), (last = { box, y: page.y, under: [], card })]);
        } else last?.under.push(box);
      }
    }
  }
  for (const list of made.values()) list.sort((a, b) => a.y - b.y);
  return made;
}

/** In the folded file a card or figure shows only in a section that is open: its id → that section. */
export function openedCards(outline: Outline, level: TextLevel, opened: ReadonlySet<string>): Map<string, string> {
  const shown = new Map<string, string>();
  const show = (cards: OutlineCard[], id: string) => opened.has(id) && cards.forEach((c) => [c.box, ...c.extras].forEach((b) => shown.set(b.id, id)));
  const rowsOf = (n: OutlineNode): void => void (opened.has(n.id) ? show(cardsUnder(n), n.id) : n.kids.forEach(rowsOf));
  for (const chapter of outline.chapters) {
    if (level === 'topic') rowsOf(chapter);
    else {
      show(chapter.cards, chapter.id);
      chapter.kids.forEach((kid) => show(cardsUnder(kid), kid.id));
    }
  }
  return shown;
}

/** What is opened in the folded file to see a card: the line of its section, or the sentence that is about it. */
export function rowOf(outline: Outline, level: TextLevel, cardId: string): string | null {
  const has = (cards: OutlineCard[]) => cards.some((c) => c.box.id === cardId);
  const rows = level === 'takeaway' ? outline.chapters.flatMap((c) => [{ id: c.id, cards: c.cards }, ...c.kids.map((k) => ({ id: k.id, cards: cardsUnder(k) }))]) : sectionsOf(outline);
  return rows.find((r) => has(r.cards))?.id ?? (has(outline.loose.cards) ? cardId : null);
}

export const readLayout = (outline: Outline, input: ReadInput): ViewLayout => ({
  ...(input.level === 'full' ? besidePages(outline, input) : input.level === 'takeaway' ? sentences(outline, input) : contents(outline, input)),
  fit: readWidth(!!input.compare),
});

/** The pages of a file with words on them that the user marked, or wrote or asked something about. */
function markedPages(outline: Outline, sourceId: string): Set<number> {
  const boxes = [...cardsOf(outline), outline.loose].flatMap((c) => [...c.highlights, ...c.extras]);
  return new Set(markedIn(boxes).flatMap(({ quote }) => (isOnPage(quote) && quote.sourceId === sourceId ? [quote.page] : [])));
}

const pagesIn = ({ pages }: ReadingEntry): number[] => (pages ? Array.from({ length: pages[1] - pages[0] + 1 }, (_, i) => pages[0] + i) : []);

/** 双语对照: the pages on which a card has sentences, in order; null for those of no page, which come first. */
const zhPagesOf = (card: OutlineCard): Array<number | null> =>
  [...new Set(card.box.payload.paragraphs.filter((p) => p.kind === 'text').map((p) => p.pageNumber))].sort((a, b) => (a ?? -Infinity) - (b ?? -Infinity));

function besidePages(outline: Outline, { sources, ratioOf, onlyCited, sizeOf, linked, compare }: ReadInput, named = new Set<OutlineNode>()): ViewLayout {
  const items: Item[] = [];
  const cites: Cite[] = [];
  const cardX = PAGE_WIDTH + GUTTER;
  const cardWidth = compare ? COMPARE_WIDTH : CARD_WIDTH;
  /** 双语对照: the pages whose Chinese is still to stand beside them, of each card in the column. */
  const zhLeft = new Map<OutlineCard, Array<number | null>>();
  let y = 0;
  let cardBottom = -Infinity;
  let previous: string | null = null;
  /** The chapters whose names were written last. */
  let under = [...named];
  const made = madeForPages(outline, sources);
  const atPages = new Set([...made.values()].flat().flatMap((m) => [m.box, ...m.under]));

  /** A piece of the column at the right, and under it what was added to it. */
  const stand = (id: string, piece: Piece, added: ExtraBox[], card: OutlineCard | null, at: number) => {
    const { h } = sizeOf(id);
    items.push({ ...piece, id, x: cardX, y: at, w: cardWidth, h });
    cardBottom = at + h;
    for (const box of added) {
      const size = sizeOf(box.id);
      items.push({ id: box.id, parent: id, kind: 'extra', box, card, x: cardX + EXTRA_INDENT, y: cardBottom + EXTRA_GAP, w: cardWidth - EXTRA_INDENT, h: size.h });
      cardBottom += EXTRA_GAP + size.h;
    }
  };
  /** The Chinese of a card's pages up to `upTo`, under what stands in the column last, not above `top`. */
  const addZh = (card: OutlineCard, upTo: number, top: number) => {
    const left = zhLeft.get(card) ?? [];
    while (left.length && (left[0] ?? -Infinity) <= upTo) {
      const page = left.shift()!;
      const id = zhId(card, page);
      const { h } = sizeOf(id);
      const at = Math.max(top, cardBottom + EXTRA_GAP);
      items.push({ id, kind: 'zh', card, page, x: cardX, y: at, w: cardWidth, h });
      cardBottom = at + h;
    }
  };
  type Standing = Pick<ReadingEntry, 'id' | 'card' | 'figure' | 'under'> & { node: OutlineNode | null; chapter?: OutlineNode };
  const nextCardAt = ({ id }: Standing) => cardBottom + (previous && linked(previous, id) ? LINKED_GAP : CARD_GAP);
  /** A card, what was added to it, and the Chinese of its pages up to `upTo`. */
  const addCard = ({ id, card, figure, node, chapter, ...e }: Standing, at: number, upTo = Infinity) => {
    const away = chapter && !under.includes(chapter);
    const piece: Piece = figure ? { kind: 'extra', box: figure, card } : { kind: 'card', card, node, ...(away ? { chapter } : {}) };
    stand(id, piece, e.under.filter((b) => !atPages.has(b)), card, at);
    previous = id;
    if (!compare || figure) return;
    zhLeft.set(card, zhPagesOf(card));
    addZh(card, upTo, at);
  };
  /** Names of chapters, one under the other; returns where what they stand above begins. */
  const addHeadings = (nodes: OutlineNode[], from: number) => {
    if (nodes.length) under = nodes;
    return nodes.reduce((at, node) => {
      const top = at > 0 ? at + ABOVE_HEADING : at;
      items.push({ id: headingId(node), kind: 'heading', node, x: 0, y: top, w: PAGE_WIDTH, h: HEADING });
      return top + HEADING + BELOW_HEADING;
    }, from);
  };

  const entries = readingOrder(outline);
  const homeless = new Set(entries);
  const begins = beginnings(entries);
  /** The chapters whose name goes above these. */
  const namesAt = (here: ReadingEntry[]) => {
    const fresh = here.filter((e) => begins.has(e) && !named.has(e.chapter)).map((e) => e.chapter);
    fresh.forEach((c) => named.add(c));
    return fresh;
  };

  for (const source of sources) {
    const mine = entries.filter((e) => e.file === source.id);
    if (!source.pageCount) {
      for (const e of mine) {
        y = addHeadings(namesAt([e]), Math.max(y, cardBottom > 0 ? cardBottom + CARD_GAP : 0));
        const words = !e.figure && e.card.box.payload.paragraphs.length ? sizeOf(textId(e.card)).h : 0;
        if (words) items.push({ id: textId(e.card), kind: 'text', card: e.card, x: 0, y, w: PAGE_WIDTH, h: words });
        addCard(e, y);
        homeless.delete(e);
        y += words + PAGE_GAP;
      }
      continue;
    }
    const cited = new Set(mine.flatMap(pagesIn));
    const madeFor = (p: number) => made.get(pageId(source.id, p)) ?? [];
    const marked = onlyCited ? markedPages(outline, source.id) : null;
    const pages = Array.from({ length: source.pageCount }, (_, i) => i + 1).filter((p) => !marked || cited.has(p) || marked.has(p) || madeFor(p).length);
    const tops = new Map<number, number>();
    const bottoms = new Map<number, number>();
    const placed = new Set<ReadingEntry>();
    pages.forEach((p, i) => {
      const last = i === pages.length - 1;
      const here = mine.filter((e) => !placed.has(e) && (e.from <= p || last));
      const fresh = namesAt(here);
      const own = [...madeFor(p)];
      const height = PAGE_WIDTH * ratioOf(source.id, p);
      const namesHeight = fresh.reduce((h, _, k) => h + (y > 0 || k > 0 ? ABOVE_HEADING : 0) + HEADING + BELOW_HEADING, 0);
      /** Cards whose Chinese goes on beside this page. */
      const going = [...zhLeft].flatMap(([card, left]) => (left.length && (left[0] ?? -Infinity) <= p ? [card] : []));
      // The page waits for the cards before it, so that what is first beside it still stands beside it; with the Chinese
      // of the pages, so that nothing beside it begins above it.
      const first = going.length ? cardBottom + EXTRA_GAP : here.length ? nextCardAt(here[0]) : own.length ? cardBottom + CARD_GAP : -Infinity;
      y = addHeadings(fresh, y + Math.max(0, first - (compare ? 0 : height - BESIDE) - (y + namesHeight)));
      items.push({ id: pageId(source.id, p), kind: 'page', sourceId: source.id, page: p, x: 0, y, w: PAGE_WIDTH, h: height });
      const top = y;
      tops.set(p, top);
      bottoms.set(p, top + height);
      y += height + PAGE_GAP;
      const addOwn = () => {
        const { box, card, ...block } = own.shift()!;
        const down = downThePage(block.y * height, sizeOf(box.id).h, height);
        stand(box.id, { kind: 'extra', box, card }, block.under, card, Math.max(top + down, cardBottom + CARD_GAP));
        y = Math.max(y, cardBottom + PAGE_GAP); // a page and what was made for it stay together
      };
      for (const card of going) addZh(card, p, top);
      for (const e of here) {
        while (own.length && isAfter(Math.max(top, nextCardAt(e)), top + own[0].y * height)) addOwn();
        addCard(e, Math.max(top, nextCardAt(e)), p);
        placed.add(e);
        homeless.delete(e);
      }
      while (own.length) addOwn();
    });
    // what is said to be on a page the file does not have
    for (const card of zhLeft.keys()) addZh(card, Infinity, -Infinity);
    for (const { id, pages: about, figure } of placed) {
      // a figure says itself which page it is on
      const top = figure || !about ? undefined : tops.get(about[0]);
      const bottom = about ? bottoms.get(about[1]) : undefined;
      if (top === undefined || bottom === undefined) continue;
      const same = cites.find((c) => c.top === top && c.bottom === bottom);
      const taken = new Set(cites.filter((c) => c.top < bottom && top < c.bottom).map((c) => c.lane));
      const free = Array.from({ length: LANES }, (_, l) => l).find((l) => !taken.has(l));
      cites.push({ cardId: id, lane: same?.lane ?? free ?? LANES - 1, x: BARS_X, top, bottom });
    }
  }

  // What belongs to no file: the user's own cards, then blocks without a card.
  const end = () => Math.max(y > 0 ? y - PAGE_GAP + CARD_GAP : 0, cardBottom > 0 ? cardBottom + CARD_GAP : 0);
  for (const e of homeless) addCard(e, addHeadings(namesAt([e]), end()));
  for (const card of outline.loose.cards) addCard({ id: card.box.id, card, figure: null, under: card.extras, node: null }, end());
  for (const box of outline.loose.extras) if (!atPages.has(box)) stand(box.id, { kind: 'extra', box, card: null }, [], null, end());
  return { items, bounds: boundsOf(items), cites };
}

/** Adds the pages and cards of a section at `top`; returns where they end. */
function openAt(into: Required<Pick<ViewLayout, 'items' | 'cites'>>, section: OutlineNode, top: number, outline: Outline, input: ReadInput): number {
  const only: Outline = { ...outline, chapters: [section], loose: { cards: [], extras: [], highlights: [] } };
  const { items, bounds, cites = [] } = besidePages(only, { ...input, onlyCited: true }, new Set([section]));
  const taken = new Set(into.items.map((i) => i.id));
  // pages and cards are wider than the column: they keep its middle
  const left = (COLUMN_WIDTH - readWidth(!!input.compare)) / 2;
  // two sections that are open can share a page
  into.items.push(...items.map((i) => ({ ...i, id: taken.has(i.id) ? `${i.id}@${section.id}` : i.id, x: i.x + left, y: i.y + top })));
  into.cites.push(...cites.map((c) => ({ ...c, x: c.x + left, top: c.top + top, bottom: c.bottom + top })));
  return top + bounds.h;
}

/** The chapters that have a name in the folded file. */
const written = ({ chapters }: Outline): OutlineNode[] => chapters.filter((c) => c.cards.length || c.kids.length);

function sentences(outline: Outline, input: ReadInput): ViewLayout {
  const { sizeOf, opened } = input;
  const items: Item[] = [];
  const cites: Cite[] = [];
  let y = 0;
  const row = (node: OutlineNode, cards: OutlineCard[], section = node) => {
    const id = gistId(node);
    const { h } = sizeOf(id);
    items.push({ id, kind: 'gist', node, cards, x: 0, y, w: COLUMN_WIDTH, h });
    y += h + ROW_GAP;
    if (opened.has(node.id)) y = openAt({ items, cites }, section, y, outline, input) + ROW_GAP;
  };
  for (const chapter of written(outline)) {
    if (y > 0) y += ABOVE_HEADING;
    items.push({ id: headingId(chapter), kind: 'heading', node: chapter, x: 0, y, w: COLUMN_WIDTH, h: HEADING });
    y += HEADING + BELOW_HEADING;
    if (chapter.cards.length) row(chapter, chapter.cards, { ...chapter, kids: [] });
    for (const kid of chapter.kids) row(kid, cardsUnder(kid));
  }
  if (outline.loose.cards.length && y > 0) y += ABOVE_HEADING;
  for (const c of outline.loose.cards) row(asSection(c), [c]);
  for (const box of outline.loose.extras) {
    const { h } = sizeOf(box.id);
    items.push({ id: box.id, kind: 'extra', box, card: null, x: 0, y, w: COLUMN_WIDTH, h });
    y += h + ROW_GAP;
  }
  return { items, bounds: boundsOf(items), cites };
}

function contents(outline: Outline, input: ReadInput): ViewLayout {
  const items: Item[] = [];
  const cites: Cite[] = [];
  let y = 0;
  const under = (node: OutlineNode) => {
    if (input.opened.has(node.id)) y = openAt({ items, cites }, node, y + BELOW_HEADING, outline, input) + ROW_GAP;
    else node.kids.forEach(line);
  };
  const line = (node: OutlineNode) => {
    const x = node.depth * EXTRA_INDENT;
    items.push({ id: labelId(node), kind: 'label', node, x, y, w: COLUMN_WIDTH - x, h: LABEL_HEIGHT });
    y += LABEL_HEIGHT;
    under(node);
  };
  for (const chapter of written(outline)) {
    if (y > 0) y += ABOVE_HEADING;
    items.push({ id: headingId(chapter), kind: 'heading', node: chapter, x: 0, y, w: COLUMN_WIDTH, h: HEADING });
    y += HEADING;
    under(chapter);
  }
  if (outline.loose.cards.length && y > 0) y += ABOVE_HEADING;
  outline.loose.cards.map(asSection).forEach(line);
  return { items, bounds: boundsOf(items), cites };
}
