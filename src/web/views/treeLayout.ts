// 树状图: the paper at the left, its argument opening to the right, one column for each level, to any depth.
import type { Outline, OutlineNode } from '../../shared/outline';
import { asSection, boundsOf, labelId, ROOT_ID, type Item, type LayoutInput, type ViewLayout } from './layout';

const COLUMN_GAP = 36;
const GAP = 5;
/** More air between two chapters. */
const CHAPTER_GAP = 10;
const BEND = 16;
const CORNER = 8;

/** Where an arrow leads from a name: out, in, or along its column; to itself where there is nothing further. Null for
 * any other key. */
export function nameBeside({ items }: ViewLayout, from: Item, key: string): Item | null {
  const inColumn = items.filter((i) => i.x === from.x);
  switch (key) {
    case 'ArrowLeft': return items.find((i) => i.id === from.parent) ?? from;
    case 'ArrowRight': return items.find((i) => i.parent === from.id) ?? from;
    case 'ArrowUp': return inColumn.filter((i) => i.y < from.y).pop() ?? from;
    case 'ArrowDown': return inColumn.find((i) => i.y > from.y) ?? from;
    default: return null;
  }
}

interface Knot { item: Item; depth: number; kids: Knot[] }

export function treeLayout(outline: Outline, { sizeOf }: LayoutInput): ViewLayout {
  const knot = (node: OutlineNode, depth: number, parent: string): Knot => {
    const id = labelId(node);
    return { item: { id, parent, kind: 'label', node, x: 0, y: 0, ...sizeOf(id) }, depth, kids: node.kids.map((k) => knot(k, depth + 1, id)) };
  };
  const root: Knot = {
    item: { id: ROOT_ID, kind: 'root', title: outline.title, x: 0, y: 0, ...sizeOf(ROOT_ID) },
    depth: 0,
    kids: [...outline.chapters, ...outline.loose.cards.map(asSection)].map((n) => knot(n, 1, ROOT_ID)),
  };
  const all = (k: Knot): Knot[] => [k, ...k.kids.flatMap(all)];
  const knots = all(root);

  const widths: number[] = [];
  for (const { item, depth } of knots) widths[depth] = Math.max(widths[depth] ?? 0, item.w);
  const columns = widths.map((_, d) => widths.slice(0, d).reduce((x, w) => x + w + COLUMN_GAP, 0));

  const middle = (k: Knot) => k.item.y + k.item.h / 2;
  /** Puts a section and all in it at `top` or lower; returns where it ends. */
  const place = (k: Knot, top: number): number => {
    k.item.x = columns[k.depth];
    if (!k.kids.length) {
      k.item.y = top;
      return top + k.item.h;
    }
    let y = top;
    k.kids.forEach((kid, i) => (y = place(kid, i ? y + GAP + (k.depth === 0 ? CHAPTER_GAP : 0) : y)));
    k.item.y = (middle(k.kids[0]) + middle(k.kids[k.kids.length - 1])) / 2 - k.item.h / 2;
    if (k.item.y < top) {
      const down = top - k.item.y;
      for (const each of all(k)) each.item.y += down;
      y += down;
    }
    return Math.max(y, k.item.y + k.item.h);
  };
  place(root, 0);

  const trunk = knots.flatMap((k) =>
    k.kids.map((kid) => {
      const [from, to] = [middle(k), middle(kid)];
      const start = `M ${k.item.x + k.item.w} ${from}`;
      if (Math.abs(to - from) < 1) return `${start} H ${kid.item.x}`;
      const bend = kid.item.x - BEND;
      const r = Math.min(CORNER, Math.abs(to - from));
      return `${start} H ${bend} V ${to - Math.sign(to - from) * r} Q ${bend} ${to} ${bend + r} ${to} H ${kid.item.x}`;
    }),
  );
  const items = knots.map((k) => k.item);
  return { items, bounds: boundsOf(items), trunk };
}
