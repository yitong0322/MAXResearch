// A piece of a view as a node of the canvas: what it shows, and how much of it.
import type { Node, NodeProps } from '@xyflow/react';
import { isOnPage, rangesIn } from '../../../shared/cardText';
import type { PaperView, TextLevel } from '../../../shared/types';
import { pageId, textId, type Item, type Piece } from '../../views/layout';
import { tagsAt, type Tag } from '../../views/links';
import { canCarry } from '../../views/spots';
import { sizeKey, type Drawn } from './useDrawn';

export type PieceKind = Piece['kind'];

interface Shows {
  view: PaperView;
  level: TextLevel;
  /** The key its size is kept under (see sizes.ts). */
  sizeKey: string;
  /** Shown in full among what is folded. */
  opened: boolean;
  /** One sees right beside it what it is about: a figure on its page, the words of a note or a question. */
  seen: boolean;
  /** Links of a card or a figure that are not drawn as a line. */
  tags: Tag[];
}

export type PieceData<K extends PieceKind = PieceKind> = Extract<Piece, { kind: K }> & Shows & Record<string, unknown>;
export type PieceNode<K extends PieceKind = PieceKind> = Node<PieceData<K>, K>;
export type PieceProps<K extends PieceKind> = NodeProps<PieceNode<K>>;

const NONE: Tag[] = [];
// between the lines and the pieces comes the box whose plus is open (paper.css)
const LAYER = { frame: 0, line: 1, piece: 3 } as const;
export const LINE_LAYER = LAYER.line;
/** What is picked lies over the rest, so that its ring is whole. */
const PICKED = 3;

const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
};

function isSeen(item: Item, at: ReadonlyMap<string, Item>): boolean {
  if (item.kind !== 'extra') return false;
  const { box, card } = item;
  if (box.type === 'figure_table') {
    const { sourceId, pageNumber } = box.payload;
    return sourceId !== null && pageNumber !== null && at.has(pageId(sourceId, pageNumber));
  }
  const quote = box.type === 'note' || box.type === 'qa' ? box.payload.quote : undefined;
  const page = quote && isOnPage(quote) && at.get(pageId(quote.sourceId, quote.page));
  if (page) return item.y < page.y + page.h && item.y + item.h > page.y;
  return !!quote && !!card && at.has(textId(card)) && rangesIn(card.box, quote).length > 0;
}

function nodeOf(item: Item, { view, level, opened, scene, compare }: Drawn, at: ReadonlyMap<string, Item>, selected: boolean, carried: boolean): PieceNode {
  const { id, x, y, w, h, parent: _parent, ...piece } = item;
  const isOpen = 'node' in piece && piece.kind !== 'card' && piece.node ? opened.has(piece.node.id) : opened.has(id);
  const box = piece.kind === 'card' || piece.kind === 'extra';
  // `nopan`: pressed there the canvas does not move along, since the piece itself can be carried (useCarrying.ts)
  const names = [...(canCarry(view, item) ? ['nopan'] : []), ...(carried ? ['mx-carried'] : [])];
  return {
    id,
    type: piece.kind,
    position: { x, y },
    width: w,
    height: h,
    zIndex: (piece.kind === 'frame' ? LAYER.frame : LAYER.piece) + (selected ? PICKED : 0),
    ...(names.length ? { className: names.join(' ') } : {}),
    selected,
    selectable: box,
    deletable: box,
    // of a box only its name catches the pointer; what is in it, and the canvas behind it, stay within reach
    style: { pointerEvents: piece.kind === 'frame' ? 'none' : 'all' },
    data: { ...piece, view, level, sizeKey: sizeKey(view, level, id, opened, compare), opened: isOpen, seen: isSeen(item, at), tags: tagsAt(view, item, scene.tags) ?? NONE },
  } as PieceNode;
}

/** The nodes of a drawing. One that shows the same at the same place stays the very same object, so it is not drawn again. */
export function nodesOf(drawn: Drawn, selected: ReadonlySet<string>, before: ReadonlyMap<string, PieceNode>, carried: ReadonlySet<string> = new Set()): PieceNode[] {
  const at = new Map(drawn.layout.items.map((i) => [i.id, i]));
  /** With a piece goes all that stands in it or under it. */
  const goes = (item: Item | undefined): boolean => !!item && (carried.has(item.id) || (item.parent !== undefined && goes(at.get(item.parent))));
  return drawn.layout.items.map((item) => {
    const next = nodeOf(item, drawn, at, selected.has(item.id), carried.size > 0 && goes(item));
    const old = before.get(item.id);
    if (!old || old.type !== next.type) return next;
    const data = same(old.data, next.data) ? old.data : next.data;
    return same({ ...old, data: null }, { ...next, data: null }) && data === old.data ? old : ({ ...next, data } as PieceNode);
  });
}
