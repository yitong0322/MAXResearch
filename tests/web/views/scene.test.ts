import { describe, expect, it } from 'vitest';
import { outlineOf } from '../../../src/shared/outline';
import type { PaperView, TextLevel } from '../../../src/shared/types';
import { sceneOf } from '../../../src/web/views/scene';
import { cardId, figureId, makePaper, nodeId, type Figure, type Section } from '../../helpers/paper';

const tree: Section[] = [
  { title: 'A', kids: [{ title: 'a', pages: [1, 1] }, { title: 'b', pages: [2, 2] }] },
  { title: 'B', kids: [{ title: 'c', pages: [3, 3] }] },
];

function draw(view: PaperView, level: TextLevel, opened: string[] = [], figures?: Figure[]) {
  const s = makePaper({ tree, pageCount: 4, links: [['a', 'b', 'custom', '同一件事'], ['c', 'a', 'custom']], figures });
  return sceneOf({
    outline: outlineOf(s), edges: s.edges, sources: s.sources, view, level,
    opened: new Set(opened), onlyCited: false, sizeOf: () => ({ w: 100, h: 100 }), ratioOf: () => 0.75,
  });
}
const lines = (s: ReturnType<typeof draw>) => s.lines.map((l) => l.id);

describe('a view of the paper', () => {
  it('has the pieces of its layout, and for links too far for a line a tag on both cards', () => {
    const read = draw('read', 'full');
    expect(read.layout.items.some((i) => i.kind === 'page')).toBe(true);
    expect(read.links.map((l) => [l.id, l.far])).toEqual([['edge 0', false], ['edge 1', true]]);
    expect(read.tags.get(cardId('a'))).toEqual([{ kind: 'custom', label: '连线', way: 'from', cards: true, ends: [{ linkId: 'edge 1', boxId: cardId('c'), title: 'c' }] }]);
    expect(draw('nested', 'takeaway').layout.items.some((i) => i.kind === 'frame')).toBe(true);
    expect(draw('tree', 'topic').layout.trunk?.length).toBe(5 + 3);
  });

  it('the tree is as wide as its lines with their names, which go round its right side', () => {
    const { layout, lines } = draw('tree', 'topic');
    const right = Math.max(...lines.map((l) => l.label.x + 42));
    expect(right).toBeGreaterThan(Math.max(...layout.items.map((i) => i.x + i.w)));
    expect(layout.bounds.x + layout.bounds.w).toBe(right);
  });

  it('moves no card for the name of a line: two cards with one between them stand as far apart as any others', () => {
    const at = (s: ReturnType<typeof draw>, t: string) => s.layout.items.find((i) => i.id === cardId(t))!;
    const forward = draw('nested', 'takeaway');
    expect(at(forward, 'b').x - at(forward, 'a').x - 256).toBe(20);
  });

  it('the folded file has lines only inside a section that is open; two that are open each tag the other', () => {
    expect(lines(draw('read', 'topic'))).toEqual([]);
    expect(lines(draw('read', 'topic', [nodeId('A')]))).toEqual(['edge 0']);
    const apart = draw('read', 'takeaway', [nodeId('a'), nodeId('b')]);
    expect(lines(apart)).toEqual([]);
    expect(apart.tags.get(cardId('b'))).toEqual([expect.objectContaining({ way: 'from', ends: [expect.objectContaining({ title: 'a' })] })]);
  });

  it('a figure in an open section has its line there, and not to a section that is folded', () => {
    const figures: Figure[] = [{ label: 'Fig. 1', page: 1, home: 'a', proves: [['b', 'supports_claim']] }];
    expect(lines(draw('read', 'topic', [nodeId('A')], figures))).toEqual(['Fig. 1 → b']);
    const one = draw('read', 'takeaway', [nodeId('a')], figures);
    expect(lines(one)).toEqual([]);
    expect(one.tags.get(figureId('Fig. 1'))![0].ends[0].title).toBe('b');
  });

  it('a section that is open shows its pages among the folded ones', () => {
    expect(draw('read', 'takeaway', [nodeId('b')]).layout.items.filter((i) => i.kind === 'page').map((i) => i.kind === 'page' && i.page)).toEqual([2]);
  });
});
