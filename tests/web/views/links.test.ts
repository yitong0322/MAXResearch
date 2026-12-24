import { describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import { outlineOf } from '../../../src/shared/outline';
import { citeLines, drawLinks, LABEL, linkEnd, linksOf, nameWidth, tagsOf, type Line } from '../../../src/web/views/links';
import { nestedLayout } from '../../../src/web/views/nestedLayout';
import { readLayout } from '../../../src/web/views/readLayout';
import { treeLayout } from '../../../src/web/views/treeLayout';
import type { PaperView, RelationType, TextLevel } from '../../../src/shared/types';
import type { Rect } from '../../../src/web/views/layout';
import { cardId, figureId, makePaper, nodeId, type Figure, type Section } from '../../helpers/paper';

const leaf = (title: string, page: number): Section => ({ title, pages: [page, page] });
const tree: Section[] = [
  { title: 'A', kids: [leaf('a', 1), leaf('b', 2), leaf('c', 3), leaf('d', 4), leaf('e', 5)] },
  { title: 'B', kids: [leaf('f', 6)] },
];

interface Options { links?: Array<[string, string, RelationType, string?]>; figures?: Figure[]; extras?: Parameters<typeof makePaper>[0]['extras']; level?: TextLevel; picked?: string[]; link?: string; of?: Section[] }

function draw(view: PaperView, { links = [], figures, extras, level = 'full', picked = [], link, of = tree }: Options) {
  const s = makePaper({ tree: of, links, figures, extras });
  const outline = outlineOf(s);
  const found = linksOf(outline, s.edges, view);
  const input = { level, sizeOf: () => ({ w: 100, h: 100 }), linked: (a: string, b: string) => Math.max(0, ...found.flatMap((l) => (!l.far && l.from === a && l.to === b ? [nameWidth(l.label)] : []))) };
  const layout = view === 'read' ? readLayout(outline, { ...input, sources: s.sources, ratioOf: () => 0.75, onlyCited: false, opened: new Set() }) : view === 'nested' ? nestedLayout(outline, input) : treeLayout(outline, input);
  const at = new Map(layout.items.map((i) => [i.id, i]));
  return { layout, links: found, lines: drawLinks(view, layout, found, new Set(picked), link), tags: tagsOf(found), at: (id: string) => at.get(id)!, card: (t: string) => at.get(view === 'tree' ? `label:${nodeId(t)}` : cardId(t))! };
}
const start = (l: Line) => l.d.match(/^M (-?[\d.]+) (-?[\d.]+)/)!.slice(1).map(Number);
const tip = (l: Line) => l.head.split(' ')[2].split(',').map(Number);
/** Where a line that runs straight down and across turns. */
function corners(l: Line) {
  let [x, y] = [0, 0];
  return [...l.d.matchAll(/([MVHQ]) ([-\d. ]+)/g)].map(([, way, numbers]) => {
    const n = numbers.trim().split(' ').map(Number);
    if (way === 'V') [y] = n;
    else if (way === 'H') [x] = n;
    else [x, y] = n.slice(-2);
    return { x, y };
  });
}
const runsThrough = (l: Line, r: Rect) =>
  corners(l).some((q, i, all) => {
    const p = all[i - 1] ?? q;
    return Math.max(p.x, q.x) > r.x && Math.min(p.x, q.x) < r.x + r.w && Math.max(p.y, q.y) > r.y && Math.min(p.y, q.y) < r.y + r.h;
  });
/** On the border of a piece. */
const touches = (r: Rect, [x, y]: number[]) => ((x === r.x || x === r.x + r.w) && y >= r.y && y <= r.y + r.h) || ((y === r.y || y === r.y + r.h) && x >= r.x && x <= r.x + r.w);
const covers = (r: Rect, p: { x: number; y: number }) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;

describe('lines between cards', () => {
  it('are only those between things that are there, with the name of their kind or the one the user gave', () => {
    const s = makePaper({ tree, links: [['a', 'b', 'citation_ref'], ['a', 'c', 'custom', '同一个矩阵'], ['a', 'gone', 'custom']] });
    expect(linksOf(outlineOf(s), s.edges, 'nested').map((l) => [l.from, l.to, l.label])).toEqual([[cardId('a'), cardId('b'), '引用'], [cardId('a'), cardId('c'), '同一个矩阵']]);
  });

  it('boxes: cards of one chapter have a line, the others a tag on both', () => {
    const v = draw('nested', { links: [['a', 'b', 'custom'], ['b', 'f', 'custom']] });
    expect(v.lines.map((l) => l.id)).toEqual(['edge 0']);
    expect(v.tags.get(cardId('b'))).toEqual([{ kind: 'custom', label: '连线', way: 'to', cards: true, ends: [{ linkId: 'edge 1', boxId: cardId('f'), title: 'f' }] }]);
    expect(v.tags.get(cardId('f'))).toEqual([expect.objectContaining({ way: 'from', ends: [expect.objectContaining({ title: 'b' })] })]);
  });

  it('whole file: a card and the one right after it have a line, the others a tag', () => {
    const v = draw('read', { links: [['a', 'b', 'custom'], ['a', 'c', 'custom']] });
    expect(v.lines.map((l) => l.id)).toEqual(['edge 0']);
    expect([...v.tags.keys()]).toEqual([cardId('a'), cardId('c')]);
  });

  it('boxes and tree: between two cards of one chapter a line, whatever the user says it means', () => {
    for (const view of ['nested', 'tree'] as const) {
      const v = draw(view, { links: [['a', 'b', 'supports_claim'], ['c', 'd', 'unverified_assumption'], ['b', 'f', 'ablation_proof']] });
      expect(v.lines.map((l) => l.id)).toEqual(['edge 0', 'edge 1']);
      expect([...v.tags.keys()]).toEqual([cardId('b'), cardId('f')]);
    }
  });

  it('a link between a card and a figure is one of its kind, apart from those between cards', () => {
    const v = draw('read', { links: [['a', 'f', 'supports_claim']], figures: [{ label: 'Fig. 1', page: 1, home: 'c', proves: [['f', 'supports_claim']] }] });
    expect(v.tags.get(cardId('f'))!.map(({ cards, ends }) => [cards, ends.map((e) => e.title)])).toEqual([[true, ['a']], [false, ['Fig. 1']]]);
  });

  it('a press on a piece means a card, or a figure that stands by itself; in the tree the card of a name; else nothing', () => {
    const s = makePaper({
      tree: [{ title: 'A', kids: [{ title: 'two', pages: [1, 1] }, { title: 'none' }] }],
      figures: [{ label: 'Fig. 1', page: 1, home: 'two' }],
      extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('two') })],
    });
    const sizes = { level: 'full' as const, sizeOf: () => ({ w: 1, h: 1 }), linked: () => 0 };
    const of = (view: PaperView, id: string, level: TextLevel = 'full') => {
      const input = { ...sizes, level };
      const { items } = view === 'tree' ? treeLayout(outlineOf(s), input) : view === 'nested' ? nestedLayout(outlineOf(s), input) : readLayout(outlineOf(s), { ...input, sources: s.sources, ratioOf: () => 0.75, onlyCited: false, opened: new Set() });
      const item = items.find((i) => i.id === id);
      return item ? linkEnd(view, item) : 'not there';
    };
    const fig = figureId('Fig. 1');
    expect([of('nested', cardId('two')), of('nested', fig), of('nested', 'note'), of('nested', `frame:${nodeId('A')}`), of('nested', `label:${nodeId('none')}`)]).toEqual([cardId('two'), fig, null, null, null]);
    expect([of('tree', `label:${nodeId('two')}`), of('tree', `label:${nodeId('A')}`), of('tree', 'root')]).toEqual([cardId('two'), null, null]);
    expect([of('read', cardId('two')), of('read', fig)]).toEqual([cardId('two'), fig]);
    expect(of('read', `label:${nodeId('two')}`, 'topic')).toBeNull(); // a line of the contents opens
  });
});

describe('what was made for a page between two cards', () => {
  const note = (id: string, y = 0.5) => (ws: string) => createBox({ type: 'note', workspaceId: ws, id, page: { sourceId: 'src', page: 1, y } });

  it('whole file: the line comes from the card and goes round it, or it would seem to come from there', () => {
    const v = draw('read', { links: [['a', 'b', 'custom']], extras: (ws) => [note('one')(ws), note('two')(ws)] });
    const [a, b, one, two] = [v.card('a'), v.card('b'), v.at('one'), v.at('two')];
    expect([one.x, two.y > one.y, b.y > two.y]).toEqual([a.x, true, true]); // in the column of the cards, after the first
    const [line] = v.lines;
    expect([start(line), tip(line)]).toEqual([[a.x + 34, a.y + a.h], [b.x + 34, b.y]]);
    expect([one, two].some((r) => runsThrough(line, r))).toBe(false);
    expect(Math.min(...corners(line).map((p) => p.x))).toBe(a.x - 12);
    // its name stands right beside it, under what it goes round, where it has not turned to the card yet
    const { x, y } = line.label;
    expect(y - LABEL.h / 2).toBeGreaterThan(two.y + two.h);
    expect(y + LABEL.h / 2).toBeLessThan(corners(line).at(-2)!.y);
    expect(x - LABEL.w / 2 - corners(line).findLast((p) => p.y < y)!.x).toBe(8);
  });

  it('up as well, and with what stands under the card before it', () => {
    const v = draw('read', { links: [['b', 'a', 'custom']], extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'own', homeId: cardId('a') }), note('one')(ws)] });
    const [a, b, own] = [v.card('a'), v.card('b'), v.at('own')];
    const [x, end] = [a.x + 34, own.y + own.h];
    expect(v.at('one').y).toBeGreaterThan(end);
    expect([start(v.lines[0]), tip(v.lines[0]), corners(v.lines[0]).at(-1)]).toEqual([[x, end + 9], [x, end], { x, y: b.y }]);
    expect([own, v.at('one')].some((r) => runsThrough(v.lines[0], r))).toBe(false);
  });
});

describe('what the figures show', () => {
  const figures: Figure[] = [
    { label: 'Fig. 1', page: 2, home: 'b', proves: [['c', 'supports_claim'], ['f', 'ablation_proof']] },
    { label: 'Table I', page: 5, home: 'b', proves: [['f', 'ablation_proof'], ['a', 'unverified_assumption']] },
  ];
  const [fig, table] = figures.map((f) => figureId(f.label));

  it('whole file: a line to the card right after the figure, a tag for the others, one row for each kind', () => {
    const v = draw('read', { figures });
    expect(v.lines.map((l) => l.id)).toEqual(['Fig. 1 → c', 'Table I → f']);
    expect(start(v.lines[0])).toEqual([v.at(fig).x + 34, v.at(fig).y + 100]);
    expect(tip(v.lines[0])).toEqual([v.card('c').x + 34, v.card('c').y]);
    expect(v.tags.get(fig)).toEqual([{ kind: 'ablation_proof', label: '消融印证', way: 'to', cards: false, ends: [{ linkId: 'Fig. 1 → f', boxId: cardId('f'), title: 'f' }] }]);
    const apart = draw('read', { figures: figures.map((f) => ({ ...f, page: 1 })) });
    expect(apart.lines).toEqual([]);
    expect(apart.tags.get(cardId('f'))).toEqual([
      { kind: 'ablation_proof', label: '消融印证', way: 'from', cards: false, ends: [{ linkId: 'Fig. 1 → f', boxId: fig, title: 'Fig. 1' }, { linkId: 'Table I → f', boxId: table, title: 'Table I' }] },
    ]);
  });

  it('boxes and tree: tags only, until something is picked; then the lines to and from it', () => {
    for (const view of ['nested', 'tree'] as const) {
      const v = draw(view, { figures });
      expect(v.lines).toEqual([]);
      expect(v.links.every((l) => l.far)).toBe(true);
      expect([...v.tags.keys()].sort()).toEqual([cardId('a'), cardId('c'), cardId('f'), fig, table].sort());
    }
    expect(draw('nested', { figures, picked: [cardId('f')] }).lines.map((l) => l.id)).toEqual(['Fig. 1 → f', 'Table I → f']);
    expect(draw('nested', { figures, picked: [fig] }).lines.map((l) => l.id)).toEqual(['Fig. 1 → c', 'Fig. 1 → f']);
  });

  it('a figure that is not drawn itself has its lines at the card that speaks of it, one for each kind', () => {
    const takeaway = draw('nested', { figures, level: 'takeaway', picked: [cardId('f')] });
    expect(takeaway.lines.map((l) => l.id)).toEqual(['Fig. 1 → f']);
    expect(touches(takeaway.card('b'), start(takeaway.lines[0]))).toBe(true);
    // picked itself, the card shows what all its figures are for
    expect(draw('nested', { figures, level: 'takeaway', picked: [cardId('b')] }).lines.map((l) => l.id)).toEqual(['Fig. 1 → c', 'Fig. 1 → f', 'Table I → a']);
    const inTree = draw('tree', { figures, picked: [`label:${nodeId('f')}`] });
    expect(touches(inTree.card('b'), start(inTree.lines[0]))).toBe(true);
    // a click on a name picks the card of that section
    expect(draw('tree', { figures, picked: [cardId('b')] }).lines.map((l) => l.id)).toEqual(['Fig. 1 → c', 'Fig. 1 → f', 'Table I → a']);
  });

  it('for the very card that speaks of it there is no line to draw, only the tags', () => {
    const own: Figure[] = [{ label: 'Fig. 1', page: null, home: 'b', proves: [['b', 'supports_claim']] }];
    for (const view of ['read', 'nested', 'tree'] as const) {
      const v = draw(view, { figures: own, level: 'takeaway', picked: [cardId('b'), fig] });
      expect(v.lines).toEqual([]);
      expect(v.tags.get(cardId('b'))![0]).toMatchObject({ way: 'from', ends: [{ title: 'Fig. 1' }] });
    }
  });

  it('a paper that is cited is called by its title', () => {
    const meta = { title: 'Deep nets', authors: [], year: 2016, venue: null, doi: null, arxivId: null, url: null, abstract: null };
    const s = makePaper({
      tree,
      extras: (ws) => [createBox({ type: 'citation', workspaceId: ws, id: 'cited', homeId: cardId('a'), payload: { paper: { meta, verificationStatus: 'verified', retracted: false, correctionNotice: null, matchedBy: null, citationCount: null, fetchedAt: '' } } })],
    });
    const edge = { id: 'e', workspaceId: s.workspace.id, sourceBoxId: cardId('b'), targetBoxId: 'cited', relationType: 'citation_ref' as const, label: null };
    const links = linksOf(outlineOf(s), [edge], 'read');
    expect(links[0].far).toBe(true); // it stands under the card before, not right before this one
    expect(tagsOf(links).get(cardId('b'))![0].ends[0].title).toBe('Deep nets');
  });

  it('one that stands with the card that cites it says so by standing there', () => {
    const s = makePaper({ tree, extras: (ws) => [createBox({ type: 'citation', workspaceId: ws, id: 'cited', homeId: cardId('a') })] });
    const edge = { id: 'e', workspaceId: s.workspace.id, sourceBoxId: cardId('a'), targetBoxId: 'cited', relationType: 'citation_ref' as const, label: null };
    for (const view of ['read', 'nested', 'tree'] as const) {
      expect(linksOf(outlineOf(s), [edge], view)).toEqual([]);
      expect(linksOf(outlineOf(s), [{ ...edge, relationType: 'custom', label: '同一个方法' }], view)).toHaveLength(1);
    }
  });
});

describe('where the lines run', () => {
  it('from side to side between neighbours, with the name in the gap', () => {
    const v = draw('nested', { links: [['a', 'b', 'custom']] });
    const [line] = v.lines;
    const [a, b] = [v.card('a'), v.card('b')];
    expect(start(line)[0]).toBe(a.x + a.w);
    expect(tip(line)[0]).toBe(b.x);
    expect(line.label.x).toBe((a.x + a.w + b.x) / 2);
  });

  it('out of the bottom and into the top of a card in a lower row, its name on no card', () => {
    const v = draw('nested', { links: [['a', 'e', 'custom'], ['c', 'e', 'custom']] });
    for (const [line, from] of [[v.lines[0], 'a'], [v.lines[1], 'c']] as const) {
      const [a, e] = [v.card(from), v.card('e')];
      expect(start(line)).toEqual([a.x + a.w / 2, a.y + a.h]);
      expect(tip(line)).toEqual([e.x + e.w / 2, e.y]);
      expect(v.layout.items.some((i) => i.kind === 'card' && covers(i, line.label))).toBe(false);
    }
  });

  it('down from under what the user added to the card, not from behind it', () => {
    const v = draw('nested', { links: [['a', 'e', 'custom']], extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('a') })] });
    const note = v.at('note');
    expect(start(v.lines[0])[1]).toBe(note.y + note.h);
  });

  it('back to an earlier card, from side to side', () => {
    const v = draw('nested', { links: [['e', 'c', 'custom']] });
    const [e, c] = [v.card('e'), v.card('c')];
    expect(start(v.lines[0])[0]).toBe(e.x + e.w);
    expect(tip(v.lines[0])[0]).toBe(c.x);
  });

  it('whole file: straight from one card to the next, up as well as down', () => {
    const v = draw('read', { links: [['a', 'b', 'custom'], ['d', 'c', 'custom']] });
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(v.card);
    expect([start(v.lines[0]), tip(v.lines[0])]).toEqual([[a.x + 34, a.y + a.h], [b.x + 34, b.y]]);
    expect(tip(v.lines[1])).toEqual([c.x + 34, c.y + c.h]);
    expect(v.lines[1].d).toContain(`V ${d.y}`);
  });

  it('into a box it goes down beside its name, which stands over the first card', () => {
    const inner = { title: 'T', kids: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => leaf(`t${n}`, n + 2)) };
    const v = draw('nested', { links: [['x', 't1', 'custom'], ['t1', 't5', 'custom']], of: [{ title: 'A', kids: [leaf('x', 1), leaf('y', 2), inner] }] });
    const [x, first, below] = [v.card('x'), v.card('t1'), v.card('t5')];
    expect([first.x - x.x, below.x]).toEqual([16, first.x]);
    expect([start(v.lines[0]), tip(v.lines[0])]).toEqual([[x.x + x.w * 0.75, x.y + x.h], [first.x + first.w * 0.75, first.y]]);
    expect(tip(v.lines[1])[0]).toBe(below.x + below.w / 2);
  });

  it('tree: straight down between two names of one column that others further right keep apart', () => {
    const v = draw('tree', { links: [['p', 'q', 'custom'], ['q', 'r', 'custom']], of: [{ title: 'C', kids: [{ title: 'p', pages: [1, 1], kids: [leaf('k1', 2), leaf('k2', 3), leaf('k3', 4)] }, leaf('q', 5), leaf('r', 6)] }] });
    const [p, q, r] = [v.card('p'), v.card('q'), v.card('r')];
    expect(q.y - p.y - p.h).toBeGreaterThan(40);
    expect([start(v.lines[0]), tip(v.lines[0])]).toEqual([[p.x + 44, p.y + p.h], [q.x + 44, q.y]]);
    expect(v.lines[0].label).toEqual({ x: p.x + 44, y: (p.y + p.h + q.y) / 2 });
    expect(tip(v.lines[1])[0]).toBe(r.x + r.w); // no room there: round the right side
    const up = draw('tree', { links: [['q', 'p', 'custom']], of: [{ title: 'C', kids: [{ title: 'p', pages: [1, 1], kids: [leaf('k1', 2), leaf('k2', 3), leaf('k3', 4)] }, leaf('q', 5)] }] });
    expect([start(up.lines[0]), tip(up.lines[0])]).toEqual([[q.x + 44, q.y], [p.x + 44, p.y + p.h]]);
  });

  it('tree: round the right side of everything between the two', () => {
    const v = draw('tree', { links: [['a', 'd', 'custom']] });
    const d = v.card('d');
    expect(tip(v.lines[0])).toEqual([d.x + d.w, d.y + d.h / 2 - 5]);
    expect(v.lines[0].label.x).toBeGreaterThan(Math.max(...v.layout.items.map((i) => i.x + i.w)));
  });
});

describe('a long name of the user', () => {
  const LONG = '同一个矩阵的两种写法';
  const width = nameWidth(LONG);
  const left = (l: Line) => l.label.x - width / 2;

  it('is as wide as what is in it, up to a limit', () => {
    expect([nameWidth('连线'), nameWidth('实验数据支撑')]).toEqual([LABEL.w, LABEL.w]);
    expect(width).toBe(16 + 10 * 11);
    expect(nameWidth('very long names are cut somewhere on the way to the end of them')).toBe(168);
  });

  it.each([LONG, LONG + LONG])('boxes: the two cards stand as far apart as any others; it stands over the gap between them, above their row or, in the first row of a box, under it: %s', (name) => {
    const eight = [{ title: 'A', kids: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((t, i) => leaf(t, i + 1)) }];
    const v = draw('nested', { links: [['a', 'b', 'custom', name], ['f', 'g', 'custom', name]], of: eight });
    const [a, b, f, g] = ['a', 'b', 'f', 'g'].map(v.card);
    expect([b.x - a.x - a.w, g.x - f.x - f.w]).toEqual([20, 20]);
    expect(v.lines[0]).toMatchObject({ d: `M ${a.x + a.w} ${a.y + 22} H ${b.x - 9}`, label: { x: a.x + a.w + 10, y: a.y + a.h + 17 } });
    expect(v.lines[1].label).toEqual({ x: f.x + f.w + 10, y: f.y - 17 });
  });

  it('whole file: begins right beside the line', () => {
    const v = draw('read', { links: [['a', 'b', 'custom', LONG]] });
    expect(left(v.lines[0])).toBe(v.card('a').x + 34 + 8);
  });

  it('tree: stands on none of the names, beside them or under one', () => {
    const covered = (l: Line, layout: { items: Rect[] }) => {
      const [{ label: { x, y } }, w] = [l, nameWidth(l.link.label)];
      return layout.items.some((i) => i.x < x + w / 2 && i.x + i.w > x - w / 2 && i.y < y + 10 && i.y + i.h > y - 10);
    };
    const v = draw('tree', { links: [['a', 'd', 'custom', LONG]] });
    expect(covered(v.lines[0], v.layout)).toBe(false);
    const kids = { title: 'p', pages: [1, 1] as [number, number], kids: [leaf('k1', 2), leaf('k2', 3), leaf('k3', 4)] };
    const down = (name: string) => {
      const { lines, layout, card } = draw('tree', { links: [['p', 'q', 'custom', name]], of: [{ title: 'C', kids: [kids, leaf('q', 5)] }] });
      expect(covered(lines[0], layout)).toBe(false);
      return [start(lines[0])[0] - card('p').x, lines[0].label.x - nameWidth(name) / 2 - card('p').x];
    };
    expect(down(LONG)).toEqual([44, 2]); // straight down, the name beginning where the name above does
    expect(down(LONG + LONG)[0]).toBe(100); // there it would lie on the names further right: round them
  });
});

describe('a link that is picked', () => {
  it('boxes and tree: has its line however far it goes, besides those that are there anyway', () => {
    for (const view of ['nested', 'tree'] as const) {
      const v = draw(view, { links: [['b', 'f', 'custom'], ['a', 'c', 'custom']] });
      expect(v.lines.map((l) => l.id)).toEqual(['edge 1']);
      const more = draw(view, { links: [['b', 'f', 'custom'], ['a', 'c', 'custom']], link: 'edge 0' });
      // the others first: one that comes and goes moves none of them
      expect(more.lines.map((l) => l.id)).toEqual(['edge 1', 'edge 0']);
      expect(more.lines[0]).toEqual(v.lines[0]);
    }
  });

  it('whole file: is never drawn across what stands between the two', () => {
    expect(draw('read', { links: [['a', 'c', 'custom']], link: 'edge 0' }).lines).toEqual([]);
  });
});

describe('from the pages to the card', () => {
  it('a bar beside the pages it speaks about, and a line from it to the title of the card', () => {
    const v = draw('read', {});
    const [first] = citeLines(v.layout);
    const a = v.card('a');
    expect(first).toMatchObject({ cardId: cardId('a'), bar: { x: 652, w: 4 } });
    expect(first.d).toBe(`M 656 ${a.y + 25} H ${a.x}`);
  });

  it('goes down to a card that stands lower than its pages', () => {
    const v = draw('read', {});
    const a = v.card('a');
    a.y += 2000;
    const [first] = citeLines(v.layout);
    expect(first.d).toBe(`M 656 ${first.bar.y + first.bar.h - 10} H 676 V ${a.y + 25} H ${a.x}`);
  });
});
