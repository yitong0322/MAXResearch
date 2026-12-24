// Where a card or a section comes in, in the argument, when it is let go among the boxes or among the names of the tree:
// at the place it is pointed to, in between what stands there. Nothing stands beside the five stages.
import type { Where } from '../../shared/framework';
import type { XY } from '../../shared/types';
import { awayFrom, idOf, isStage, withAllIn, type Item, type Rect, type ViewLayout } from './layout';
import type { Landing } from './spots';

const toFramework = (where: Where, into: Item | null, line: Rect | null): Landing => ({ target: { to: 'framework', where }, into, line });

const isIn = (r: Rect, { x, y }: XY, rim = 0) => x >= r.x + rim && x <= r.x + r.w - rim && y >= r.y + rim && y <= r.y + r.h - rim;

// ---------------------------------------------------------------------------
// Boxes
// ---------------------------------------------------------------------------

/** So close to its edge one is not in a box but beside it, unless it is a stage. */
const RIM = 8;
/** Between two cards in a row, or beyond the first and the last. */
const BESIDE = 10;
const ABOVE = 8;

interface Row { blocks: Item[]; top: number; bottom: number }

/** `carried` is null for something new. */
export function amongBoxes({ items }: ViewLayout, carried: Item | null, at: XY): Landing | null {
  if (carried && isIn(carried, at)) return null;
  const along = withAllIn(items, new Set(carried ? [carried.id] : []));
  const blocks = items.filter((i) => (i.kind === 'frame' || i.kind === 'card' || i.kind === 'label') && !along.has(i.id));
  const empty = blocks.find((i) => i.kind === 'label' && isIn(i, at));
  if (empty) return toFramework({ side: 'in', id: idOf(empty)! }, empty, null);

  // what contains comes before what is in it, so the last one is the innermost
  const box = blocks.filter((i) => i.kind === 'frame' && isIn(i, at, isStage(i.node) ? 0 : RIM)).pop();
  if (!box) return null;
  const bottomOf = (block: Item) => Math.max(...items.filter((i) => i === block || (i.kind === 'extra' && i.parent === block.id)).map((i) => i.y + i.h));
  const rows: Row[] = [];
  for (const block of blocks.filter((i) => i.parent === box.id)) {
    const row = rows.find((r) => r.top === block.y);
    if (row) [row.blocks, row.bottom] = [[...row.blocks, block], Math.max(row.bottom, bottomOf(block))];
    else rows.push({ blocks: [block], top: block.y, bottom: bottomOf(block) });
  }
  rows.sort((a, b) => a.top - b.top);
  if (!rows.length) return toFramework({ side: 'in', id: idOf(box)! }, box, null);

  const all = rows.flatMap((r) => r.blocks);
  const [left, right] = [Math.min(...all.map((b) => b.x)), Math.max(...all.map((b) => b.x + b.w))];
  /** Between a row and the one before it, or after the last one. */
  const atRow = (n: number): Landing => {
    const [above, under] = [rows[n - 1], rows[n]];
    const y = above && under ? (above.bottom + under.top) / 2 : under ? under.top - ABOVE : above.bottom + ABOVE;
    return toFramework(under ? { side: 'before', id: idOf(under.blocks[0])! } : { side: 'after', id: idOf(above.blocks[above.blocks.length - 1])! }, box, { x: left, y, w: right - left, h: 0 });
  };
  const n = rows.findIndex((r) => at.y <= r.bottom);
  if (n < 0) return atRow(rows.length);
  const { blocks: row, top, bottom } = rows[n];
  if (at.y < top) return atRow(n);
  // a box that has a row to itself has others above and under it
  if (row.length === 1 && row[0].kind === 'frame') return atRow(at.y < (top + bottom) / 2 ? n : n + 1);

  const next = row.find((b) => at.x < b.x + b.w / 2);
  const last = row[(next ? row.indexOf(next) : row.length) - 1];
  const x = next && last ? (last.x + last.w + next.x) / 2 : next ? next.x - BESIDE : last.x + last.w + BESIDE;
  const h = Math.max(...[last, next].flatMap((b) => (b ? [bottomOf(b)] : []))) - top;
  return toFramework(next ? { side: 'before', id: idOf(next)! } : { side: 'after', id: idOf(last)! }, box, { x, y: top, w: 0, h });
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** Farther than this from all names it goes to none. */
const REACH = 80;
/** A quarter of a name at its top and at its foot is beside it, at most so much. */
const EDGE = 10;
/** Half the way to the next name. */
const HALF_GAP = 2.5;

export function amongNames({ items }: ViewLayout, carried: Item, at: XY): Landing | null {
  const near = items
    .filter((i) => i.kind === 'label' || i.kind === 'root')
    .map((i) => ({ i, far: awayFrom(i, at) }))
    .filter(({ far }) => far <= REACH)
    .sort((a, b) => a.far - b.far)[0]?.i;
  // neither the paper itself nor a card outside the argument has sections in it
  if (near?.kind !== 'label' || near.node.chapter < 0 || withAllIn(items, new Set([carried.id])).has(near.id)) return null;
  const { id } = near.node;
  if (isStage(near.node)) return toFramework({ side: 'in', id }, near, null);
  const edge = Math.min(near.h / 4, EDGE);
  const line = (y: number): Rect => ({ x: near.x, y, w: near.w, h: 0 });
  if (at.y < near.y + edge) return toFramework({ side: 'before', id }, null, line(near.y - HALF_GAP));
  if (at.y > near.y + near.h - edge) return toFramework({ side: 'after', id }, null, line(near.y + near.h + HALF_GAP));
  return toFramework({ side: 'in', id }, near, null);
}
