// 整理: the order of the sections in each box that puts the cards with a line between them nearest to each other in this
// view. Sections change places only among those in the same box, never into another one, and the chapters keep their
// order, as the first section in each box stays the first: it is what one reads first. Every change of the order costs a
// little, so that what gains little stays as it is, and where two orders are as good, the later sections move rather
// than the earlier ones. Two cards one right after the other in a box are as near as they can be, also from the end of
// one row to the start of the next: that is where one reads on anyway. Each order that is tried is measured
// on the whole view arranged anew, as it will be after 整理; how many are tried is what the press of a button can wait for.
// What the figures show has no line until something is picked, and counts for nothing here.
import type { Outline, OutlineNode } from '../../shared/outline';
import type { CanvasEdge, Size, TextLevel } from '../../shared/types';
import type { Item, ViewLayout } from './layout';
import { linksOf, piecesOf } from './links';
import { LEAF_WIDTH, nestedLayout } from './nestedLayout';
import { treeLayout } from './treeLayout';

type View = 'nested' | 'tree';
type Order = Map<string, string[]>;

/** What a section that has passed another costs, and two lines that cross: in shares of how far apart two neighbours are. */
const MOVED = 0.35;
const CROSSED = 1;
/** How long it may take, in milliseconds. */
const BUDGET = 600;
/** Between two cards side by side among the boxes (nestedLayout), and below a name in the tree (treeLayout). */
const NEIGHBOURS = { nested: LEAF_WIDTH + 20, tree: 5 };

interface Point { x: number; y: number }
const middle = (i: Item): Point => ({ x: i.x + i.w / 2, y: i.y + i.h / 2 });
const side = (a: Point, b: Point, c: Point) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
/** Whether two straight lines cross; not where they only meet at an end. */
const cross = ([a, b]: [Point, Point], [c, d]: [Point, Point]) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;

/** The card a figure stands under, or the piece itself. */
const cardAt = (i: Item): string => (i.kind === 'extra' ? (i.parent ?? i.id) : i.id);

/** For each card among the boxes, the card that comes right after it in its box, if a card does. */
function followers({ items }: ViewLayout): Map<string, string> {
  const last = new Map<string | undefined, Item>();
  const after = new Map<string, string>();
  for (const i of items.filter((i) => i.kind === 'card' || i.kind === 'frame')) {
    const before = last.get(i.parent);
    if (before?.kind === 'card' && i.kind === 'card') after.set(before.id, i.id);
    last.set(i.parent, i);
  }
  return after;
}

/** How often one stands before another that it stood after. */
function passed(was: readonly string[], now: readonly string[]): number {
  const at = new Map(was.map((id, i) => [id, i]));
  let n = 0;
  now.forEach((a, i) => now.slice(i + 1).forEach((b) => (n += at.get(a)! > at.get(b)! ? 1 : 0)));
  return n;
}

/** For each box whose sections are better in another order, that order; null when nothing would be better. */
export function tidied(outline: Outline, edges: readonly CanvasEdge[], view: View, level: TextLevel, sizeOf: (id: string) => Size, budget = BUDGET): Order | null {
  const until = performance.now() + budget;
  const links = linksOf(outline, edges, view).filter((l) => !l.far);
  const ends = new Set(links.flatMap((l) => [l.from, l.to]));
  const hasEnd = (n: OutlineNode): boolean => n.cards.some((c) => [c.box, ...c.extras].some((b) => ends.has(b.id))) || n.kids.some(hasEnd);
  const all = (n: OutlineNode): OutlineNode[] => [n, ...n.kids.flatMap(all)];
  const nodes = outline.chapters.flatMap(all);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const was: Order = new Map(nodes.filter((n) => n.kids.length > 1 && n.kids.some(hasEnd)).map((n) => [n.id, n.kids.map((k) => k.id)]));
  if (!links.length || !was.size) return null;

  const rebuilt = (order: Order): Outline => {
    const again = (n: OutlineNode): OutlineNode => (hasEnd(n) ? { ...n, kids: (order.get(n.id)?.map((id) => byId.get(id)!) ?? n.kids).map(again) } : n);
    return { ...outline, chapters: outline.chapters.map(again) };
  };
  const layoutOf = (o: Outline): ViewLayout => (view === 'nested' ? nestedLayout(o, { sizeOf, level, linked: () => 0 }) : treeLayout(o, { sizeOf, linked: () => 0 }));
  const named = layoutOf(outline).items.filter((i) => i.kind === 'label');
  const step = view === 'nested' ? NEIGHBOURS.nested : named.reduce((h, i) => h + i.h, 0) / Math.max(1, named.length) + NEIGHBOURS.tree;

  const costOf = (order: Order): number => {
    const layout = layoutOf(rebuilt(order));
    const at = piecesOf(layout);
    const next = view === 'nested' ? followers(layout) : new Map<string, string>();
    let cost = 0;
    const lines = links.flatMap((l) => {
      const [a, b] = [at.get(l.from), at.get(l.to)];
      if (!a || !b || a === b) return [];
      const [p, q] = [middle(a), middle(b)];
      const far = Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
      cost += next.get(cardAt(a)) === cardAt(b) || next.get(cardAt(b)) === cardAt(a) ? 0 : far;
      return [[p, q] as [Point, Point]];
    });
    lines.forEach((l, i) => lines.slice(i + 1).forEach((m) => (cost += cross(l, m) ? CROSSED * step : 0)));
    for (const [id, ids] of order) cost += passed(was.get(id)!, ids) * MOVED * step;
    return cost;
  };

  let order = was;
  let cost = costOf(order);
  for (let better = true; better && performance.now() < until; ) {
    better = false;
    let best: { order: Order; cost: number } | null = null;
    for (const [id, ids] of order) {
      for (let i = ids.length - 1; i > 0; i--) {
        if (!hasEnd(byId.get(ids[i])!)) continue; // what has no line moves for none
        for (let j = 1; j < ids.length; j++) {
          if (i === j || performance.now() > until) continue;
          const moved = [...ids];
          moved.splice(j, 0, ...moved.splice(i, 1));
          const next = new Map(order).set(id, moved);
          const c = costOf(next);
          if (c < (best?.cost ?? cost) - 0.5) best = { order: next, cost: c };
        }
      }
    }
    if (best) [order, cost, better] = [best.order, best.cost, true];
  }
  const changed = new Map([...order].filter(([id, ids]) => ids.join() !== was.get(id)!.join()));
  return changed.size ? changed : null;
}
