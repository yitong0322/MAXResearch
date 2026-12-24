// What a view of the paper is made of, and where each piece stands. The three layouts are pure: the outline and the
// measured sizes go in, rectangles come out. They are worked out again whenever one of those changes and never stored.
import type { OutlineCard, OutlineNode } from '../../shared/outline';
import type { ExtraBox, Size, XY } from '../../shared/types';

export interface Rect { x: number; y: number; w: number; h: number }

export type Piece =
  /** One page of the original. */
  | { kind: 'page'; sourceId: string; page: number }
  /** The original words of a card, in a paper whose PDF was not stored. */
  | { kind: 'text'; card: OutlineCard }
  /** 双语对照: the Chinese of what a card says on one page of the file; null where the file has no pages. */
  | { kind: 'zh'; card: OutlineCard; page: number | null }
  /** The name of a chapter, which is a stage of the argument, above its first page. */
  | { kind: 'heading'; node: OutlineNode }
  /** A section drawn as a dashed box around what is in it. */
  | { kind: 'frame'; node: OutlineNode }
  /** A card, and the section whose own card it is. `chapter`: the one it is in, where it does not stand under its name. */
  | { kind: 'card'; card: OutlineCard; node: OutlineNode | null; chapter?: OutlineNode }
  /** A figure, or what the user added to a card (or to none). */
  | { kind: 'extra'; box: ExtraBox; card: OutlineCard | null }
  /** A section in a sentence, its own or those of the cards in it, with what the user marked and wrote there. */
  | { kind: 'gist'; node: OutlineNode; cards: OutlineCard[] }
  /** A section by its name alone. */
  | { kind: 'label'; node: OutlineNode }
  /** The paper itself, where the tree starts. */
  | { kind: 'root'; title: string };

/** `parent`: what it moves along with, the box it is in, the name it hangs on in the tree, or the card it was added to. */
export type Item = Rect & { id: string; parent?: string } & Piece;

/** What the document calls it: the id of its box or of its section, ROOT_ID for the paper itself; null for a page. */
export function idOf(item: Item): string | null {
  switch (item.kind) {
    case 'page':
      return null;
    case 'root':
      return ROOT_ID;
    case 'extra':
      return item.box.id;
    case 'card':
    case 'text':
    case 'zh':
      return item.card.box.id;
    default:
      return item.node.id;
  }
}

/** These pieces with all that is in them or under them. */
export function withAllIn(items: readonly Item[], ids: ReadonlySet<string>): Set<string> {
  const all = new Set<string>();
  for (const i of items) if (ids.has(i.id) || (i.parent !== undefined && all.has(i.parent))) all.add(i.id);
  return all;
}

/** Beside the pages a card speaks about runs a bar, the first one at `x`; cards about the same pages share it, others that
 * have a page in common have theirs side by side. */
export interface Cite { cardId: string; lane: number; x: number; top: number; bottom: number }

export interface ViewLayout {
  /** In the order they are drawn: what contains comes before what is in it. */
  items: Item[];
  bounds: Rect;
  cites?: Cite[];
  /** The lines of the tree itself. */
  trunk?: string[];
  /** In 通读: how wide the file is read, whatever amount of text it shows; the window is made as wide as that. */
  fit?: number;
}

export interface LayoutInput {
  /** The size of a piece as it is drawn now, or a guess until it has been drawn. Its width only matters in the tree. */
  sizeOf(id: string): Size;
  /** How wide the name of the line from one card to the next one is, which needs room between them; 0 where there is none. */
  linked(fromCardId: string, toCardId: string): number;
}

export const frameId = (node: OutlineNode) => `frame:${node.id}`;
export const labelId = (node: OutlineNode) => `label:${node.id}`;
export const gistId = (node: OutlineNode) => `gist:${node.id}`;
export const headingId = (node: OutlineNode) => `heading:${node.id}`;
export const textId = (card: OutlineCard) => `text:${card.box.id}`;
export const zhId = (card: OutlineCard, page: number | null) => `zh:${card.box.id}:${page ?? ''}`;
export const pageId = (sourceId: string, page: number) => `page:${sourceId}:${page}`;
export const ROOT_ID = 'root';

/** A card outside the argument, as if it were a section of its own. */
export const asSection = (card: OutlineCard): OutlineNode => ({
  id: card.box.id, title: card.box.payload.title, takeaway: null, depth: 0, chapter: -1, color: 'gray', pages: card.pages, cards: [card], kids: [],
});

/** One of the five stages: they stay where they are, and nothing stands beside them. */
export const isStage = (node: OutlineNode): boolean => node.depth === 0 && node.chapter >= 0;

/** How far a point is from a piece; 0 on it. */
export const awayFrom = (r: Rect, { x, y }: XY): number => Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.h));

export function boundsOf(rects: readonly Rect[]): Rect {
  if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}
