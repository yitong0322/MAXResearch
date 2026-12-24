// 整理: the sections in a box change places, so that cards with a line between them come near each other. A card stays in
// its section and the chapters stay in their order.
import { describe, expect, it } from 'vitest';
import { outlineOf } from '../../../src/shared/outline';
import type { RelationType, WorkspaceSnapshot } from '../../../src/shared/types';
import type { Item } from '../../../src/web/views/layout';
import { nestedLayout } from '../../../src/web/views/nestedLayout';
import { tidied } from '../../../src/web/views/tidy';
import { treeLayout } from '../../../src/web/views/treeLayout';
import { cardId, figureId, makePaper, nodeId, type Section } from '../../helpers/paper';

type Links = Array<[string, string, RelationType]>;
const leaves = (...titles: string[]): Section[] => titles.map((title, i) => ({ title, pages: [i + 1, i + 1] }));
const sizeOf = (id: string) => (id.startsWith('label:') || id === 'root' ? { w: 120, h: 30 } : { w: 256, h: 160 });

/** The paper with the order 整理 found for it, and where its cards stand before and after. */
function tidy(tree: Section[], links: Links, view: 'nested' | 'tree' = 'nested') {
  const paper = makePaper({ tree, links });
  const order = tidied(outlineOf(paper), paper.edges, view, 'full', sizeOf);
  const after: WorkspaceSnapshot = order ? { ...paper, treeNodes: paper.treeNodes.map((n) => ({ ...n, order: order.get(n.parentId ?? '')?.indexOf(n.id) ?? n.order })) } : paper;
  const where = (s: WorkspaceSnapshot) => {
    const outline = outlineOf(s);
    const layout = view === 'nested' ? nestedLayout(outline, { sizeOf, level: 'full', linked: () => 0 }) : treeLayout(outline, { sizeOf, linked: () => 0 });
    const at = new Map(layout.items.map((i) => [i.id, i]));
    return (t: string) => at.get(view === 'nested' ? cardId(t) : `label:${nodeId(t)}`)!;
  };
  const kidsOf = (title: string) => after.treeNodes.filter((n) => n.parentId === nodeId(title)).sort((a, b) => a.order - b.order).map((n) => n.title);
  return { order, before: where(paper), after: where(after), kidsOf };
}
const apart = (a: Item, b: Item) => Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) + Math.abs(a.y + a.h / 2 - (b.y + b.h / 2));

describe('整理', () => {
  it('brings two cards of one box with a line between them next to each other; the others keep their order', () => {
    const t = tidy([{ title: 'A', kids: leaves('s1', 's2', 's3', 's4', 's5', 's6', 's7') }], [['s1', 's7', 'supports_claim']]);
    expect(apart(t.before('s1'), t.before('s7'))).toBeGreaterThan(400);
    expect(apart(t.after('s1'), t.after('s7'))).toBeLessThanOrEqual(276);
    expect(t.kidsOf('A').filter((s) => s !== 's1' && s !== 's7')).toEqual(['s2', 's3', 's4', 's5', 's6']);
    expect(t.kidsOf('A')[0]).toBe('s1'); // what is read first in the box stays first, where it costs nothing
  });

  it('changes nothing where there is nothing to gain', () => {
    expect(tidy([{ title: 'A', kids: leaves('s1', 's2', 's3') }], []).order).toBeNull();
    expect(tidy([{ title: 'A', kids: leaves('s1', 's2', 's3') }], [['s1', 's2', 'ablation_proof']]).order).toBeNull();
  });

  it('leaves a chain of cards in reading order: from the end of a row to the start of the next is where one reads on', () => {
    const titles = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];
    const tree: Section[] = [{ title: 'A', kids: [{ title: 'x', pages: [1, 1] }, { title: 'M', kids: leaves(...titles) }] }]; // three in a row
    expect(tidy(tree, titles.slice(1).map((t, i) => [titles[i], t, 'ablation_proof'])).order).toBeNull(); // not m1 m2 m3 / m6 m5 m4
  });

  it('keeps the first section of each box first: it is what one reads first', () => {
    const page = (title: string, n: number): Section => ({ title, pages: [n, n] });
    const tree: Section[] = [
      { title: 'a', kids: [
        { title: 'a0', kids: [page('a00', 1), { title: 'a01', kids: [page('a010', 2), page('a011', 3)] }] },
        page('a1', 4),
        page('a2', 5),
        { title: 'a3', kids: [page('a30', 6), page('a31', 7), { title: 'a32', kids: [page('a320', 8), page('a321', 9), page('a322', 10)] }, page('a33', 11)] },
      ] },
      { title: 'bx', kids: [page('b', 12)] },
    ];
    const t = tidy(tree, [['a321', 'a30', 'ablation_proof']]); // a31 before a30 would bring them nearer
    const first = new Map(makePaper({ tree }).treeNodes.filter((n) => n.order === 0).map((n) => [n.parentId, n.id]));
    for (const [parent, ids] of t.order ?? []) expect(ids[0]).toBe(first.get(parent));
  });

  it('moves no card out of its section, and no chapter', () => {
    const tree: Section[] = [
      { title: 'A', kids: [{ title: 'P', kids: leaves('p1', 'p2', 'p3', 'p4', 'p5') }, { title: 'Q', kids: leaves('q1', 'q2', 'q3', 'q4', 'q5') }] },
      { title: 'B', kids: leaves('b1', 'b2') },
    ];
    const t = tidy(tree, [['p1', 'q5', 'supports_claim'], ['b1', 'p2', 'citation_ref']]);
    const kids = (parent: string | null) => makePaper({ tree }).treeNodes.filter((n) => n.parentId === parent).map((n) => n.id).sort();
    expect(t.order).not.toBeNull();
    for (const [parent, ids] of t.order!) expect([parent, [...ids].sort()]).toEqual([parent, kids(parent)]);
    expect(t.order!.has('')).toBe(false);
    expect(apart(t.after('p1'), t.after('q5'))).toBeLessThan(apart(t.before('p1'), t.before('q5')));
  });

  it('a line from the last card of one box to the first of the next becomes much shorter', () => {
    const tree: Section[] = [{ title: 'FD', kids: [
      { title: 'x', pages: [1, 1] },
      { title: 'H', kids: [{ title: 'h1', pages: [2, 2] }, { title: 'M', kids: leaves('m1', 'm2', 'm3', 'm4') }, { title: 'h3', pages: [7, 7] }, { title: 'h4', pages: [8, 8] }] },
      { title: 'S', kids: [{ title: 's1', pages: [9, 9] }, { title: 'D', kids: leaves('d1', 'd2') }, { title: 's3', pages: [12, 12] }, { title: 's4', pages: [13, 13] }] },
    ] }];
    const t = tidy(tree, [['h4', 's1', 'supports_claim']]);
    expect(apart(t.after('h4'), t.after('s1'))).toBeLessThan(apart(t.before('h4'), t.before('s1')) / 2);
  });

  it('in the tree the two names come one right under the other', () => {
    const t = tidy([{ title: 'A', kids: leaves('s1', 's2', 's3', 's4', 's5', 's6') }], [['s1', 's6', 'supports_claim']], 'tree');
    const kids = t.kidsOf('A');
    expect(Math.abs(kids.indexOf('s1') - kids.indexOf('s6'))).toBe(1);
  });

  it('a figure that stands under its card goes along with it: a line of the user from it to another card counts, what it shows does not', () => {
    const order = (on: string, to: string, kind: RelationType) => {
      const s = makePaper({ tree: [{ title: 'A', kids: leaves('s1', 's2', 's3', 's4', 's5', 's6', 's7') }], links: [['s1', 's2', kind]], figures: [{ label: 'Fig. 1', page: 1, home: on }] });
      const edges = [{ ...s.edges[0], sourceBoxId: figureId('Fig. 1'), targetBoxId: cardId(to) }];
      return tidied(outlineOf(s), edges, 'nested', 'full', sizeOf)?.get(nodeId('A')) ?? null;
    };
    const found = order('s7', 's1', 'custom')!;
    expect(found.indexOf(nodeId('s7'))).toBeLessThan(6);
    expect(order('s7', 's1', 'supports_claim')).toBeNull();
    expect(order('s4', 's5', 'custom')).toBeNull(); // the end of a row and the start of the next
  });

  it('is done soon, also in a large paper', () => {
    const tree: Section[] = Array.from({ length: 10 }, (_, c) => ({
      title: `c${c}`,
      kids: Array.from({ length: 6 }, (_, s) => ({ title: `c${c}.${s}`, kids: leaves(...Array.from({ length: 5 }, (_, l) => `c${c}.${s}.${l}`)) })),
    }));
    const links: Links = Array.from({ length: 40 }, (_, i) => [`c${i % 10}.${i % 6}.${i % 5}`, `c${i % 10}.${(i + 3) % 6}.${(i + 2) % 5}`, 'ablation_proof']);
    const t0 = performance.now();
    tidy(tree, links);
    expect(performance.now() - t0).toBeLessThan(3000);
  }, 20_000);
});
