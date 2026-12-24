import { describe, expect, it } from 'vitest';
import { outlineOf } from '../../../src/shared/outline';
import { createBox, createWorkspace, emptySnapshot } from '../../../src/shared/factories';
import { LABEL } from '../../../src/web/views/links';
import { arrangementOf, CARD_MAX, CARD_MIN, LEAF_WIDTH, NESTED_WIDTH, nestedLayout } from '../../../src/web/views/nestedLayout';
import type { Item, Rect, ViewLayout } from '../../../src/web/views/layout';
import type { TextLevel } from '../../../src/shared/types';
import { cardId, emptyStage, figureId, makePaper, nodeId, type Section } from '../../helpers/paper';

const inside = (a: Rect, b: Rect) => a.x >= b.x - 0.01 && a.y >= b.y - 0.01 && a.x + a.w <= b.x + b.w + 0.01 && a.y + a.h <= b.y + b.h + 0.01;
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

/** The stages that nothing was ever put into are left out here, but for where the test is about them. */
function draw(tree: Section[], o: { heights?: Record<string, number>; links?: Array<[string, string]>; level?: TextLevel; before?: ViewLayout; all?: boolean; resizing?: { id: string; w: number } } & Pick<Parameters<typeof makePaper>[0], 'extras' | 'figures'> = {}) {
  const whole = outlineOf(makePaper({ tree, extras: o.extras, figures: o.figures }));
  const outline = o.all ? whole : { ...whole, chapters: whole.chapters.filter((c) => c.id.startsWith('node ')) };
  const layout = nestedLayout(outline, {
    sizeOf: (id) => ({ w: 0, h: o.heights?.[id] ?? 100 }),
    level: o.level ?? 'full',
    linked: (a, b) => ((o.links ?? []).some(([p, q]) => cardId(p) === a && cardId(q) === b) ? LABEL.w : 0),
    // as it is kept with the document
    before: o.before && JSON.parse(JSON.stringify(arrangementOf(o.before, 'order'))),
    resizing: o.resizing,
  });
  const at = new Map(layout.items.map((i) => [i.id, i]));
  return { ...layout, at: (id: string) => at.get(id)!, frame: (title: string) => at.get(`frame:${nodeId(title)}`)!, card: (title: string) => at.get(cardId(title))! };
}

const leaves = (...titles: string[]): Section[] => titles.map((title, i) => ({ title, pages: [i + 1, i + 1] }));

describe('boxes in boxes', () => {
  it('a section with others in it is a box around them, at any depth; a section without is a card; a stage is always a box', () => {
    const v = draw([{ title: 'A', kids: [{ title: 'B', kids: [{ title: 'C', kids: [{ title: 'D', kids: leaves('e', 'f') }] }] }] }, { title: 'G', pages: [9, 9] }]);
    expect(v.items.map((i) => [i.kind, i.id])).toEqual([
      ['frame', `frame:${nodeId('A')}`], ['frame', `frame:${nodeId('B')}`], ['frame', `frame:${nodeId('C')}`], ['frame', `frame:${nodeId('D')}`],
      ['card', cardId('e')], ['card', cardId('f')], ['frame', `frame:${nodeId('G')}`], ['card', cardId('G')],
    ]);
    for (const [inner, outer] of [['B', 'A'], ['C', 'B'], ['D', 'C']]) expect(inside(v.frame(inner), v.frame(outer))).toBe(true);
    expect(inside(v.card('f'), v.frame('D'))).toBe(true);
    expect(v.card('G').w).toBe(256);
  });

  it('starts at the top left and is as large as what it holds', () => {
    const v = draw([{ title: 'A', kids: leaves('a', 'b') }, { title: 'B', kids: leaves('c') }]);
    expect([Math.min(...v.items.map((i) => i.x)), Math.min(...v.items.map((i) => i.y))]).toEqual([0, 0]);
    expect([v.bounds.x, v.bounds.y]).toEqual([0, 0]);
    expect(v.bounds.w).toBe(Math.max(...v.items.map((i) => i.x + i.w)));
    expect(v.bounds.h).toBe(Math.max(...v.items.map((i) => i.y + i.h)));
  });

  it('cards with a line between them stand as far apart as any others: a line moves no card', () => {
    const tree = [{ title: 'A', kids: leaves('a', 'b', 'c') }, { title: 'Z' }];
    const v = draw(tree, { links: [['a', 'b']] });
    expect([v.card('b').x - v.card('a').x - 256, v.card('c').x - v.card('b').x - 256]).toEqual([20, 20]);
  });

  it('what the user added stands under its card, and the next card below both', () => {
    const v = draw([{ title: 'A', kids: leaves('a', 'b', 'c', 'd', 'e') }, { title: 'Z' }], {
      heights: { note: 60 },
      extras: () => [createBox({ type: 'note', workspaceId: 'ws_paper', id: 'note', homeId: cardId('a') })],
    });
    const note = v.at('note');
    expect(note.kind).toBe('extra');
    expect([note.x, note.y, note.w]).toEqual([v.card('a').x + 16, v.card('a').y + 100 + 10, 240]);
    expect(v.card('e').y).toBe(note.y + 60 + 34);
  });

  it('the figures a card speaks of stand under it with all the text, and are on the card itself with less', () => {
    const tree = [{ title: 'A', kids: leaves('a', 'b') }];
    const more = { figures: [{ label: 'Fig. 1', page: 1, home: 'a' }], extras: (ws: string) => [createBox({ type: 'qa', workspaceId: ws, id: 'q', homeId: figureId('Fig. 1') })] };
    const full = draw(tree, more);
    expect([full.at(figureId('Fig. 1')).parent, full.at('q').parent]).toEqual([cardId('a'), cardId('a')]);
    for (const level of ['takeaway', 'topic'] as const) {
      const v = draw(tree, { ...more, level });
      expect(v.at(figureId('Fig. 1'))).toBeUndefined();
      expect(v.at('q').y).toBe(v.card('a').y + 110);
    }
  });

  it('a section that has a card and sections of its own shows the card first', () => {
    const v = draw([{ title: 'A', pages: [1, 1], kids: leaves('b') }, { title: 'Z' }]);
    expect(v.card('A').x).toBeLessThan(v.card('b').x);
    expect(inside(v.card('A'), v.frame('A'))).toBe(true);
  });

  it('a section with nothing in it keeps its name', () => {
    const v = draw([{ title: 'A', kids: [{ title: 'empty' }, ...leaves('b')] }, { title: 'Z' }]);
    expect(v.at(`label:${nodeId('empty')}`)).toMatchObject({ kind: 'label', w: 256 });
  });

  it('cards outside the framework, and notes that belong to none, come last', () => {
    const s = makePaper({ tree: [{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [2, 2] }], extras: () => [createBox({ type: 'note', workspaceId: 'ws_paper', id: 'note' })] });
    s.treeNodes = s.treeNodes.filter((n) => n.title === 'A');
    s.edges = [];
    const items = nestedLayout(outlineOf(s), { level: 'full', sizeOf: () => ({ w: 0, h: 50 }), linked: () => 0 }).items;
    expect(items.slice(-3).map((i) => i.id)).toEqual([`label:${emptyStage('limitations')}`, cardId('B'), 'note']);
  });

  it('a stage nothing is in is there by its name, to put something into', () => {
    const v = draw([{ title: 'A', kids: leaves('a') }, { title: 'B' }], { all: true });
    const empty = [`label:${nodeId('B')}`, ...(['method', 'evidence', 'limitations'] as const).map((s) => `label:${emptyStage(s)}`)];
    expect(v.items.filter((i) => i.kind === 'label').map((i) => [i.id, i.w, i.parent])).toEqual(empty.map((id) => [id, 256, undefined]));
  });

  it('is empty for an empty document', () => {
    const empty = outlineOf(emptySnapshot(createWorkspace('论文')));
    expect(nestedLayout(empty, { level: 'full', sizeOf: () => ({ w: 0, h: 50 }), linked: () => 0 })).toMatchObject({ items: [], bounds: { x: 0, y: 0, w: 0, h: 0 } });
  });
});

const nameOf = (i: Item) => (i.kind === 'card' ? i.card.box.payload.title : i.kind === 'frame' || i.kind === 'label' ? i.node.title : i.id);
/** Which ones stand side by side in a box, or outside all boxes. */
function rowsIn({ items }: ViewLayout, box?: string): string {
  const rows = new Map<number, string[]>();
  for (const i of items) if (i.parent === (box && `frame:${nodeId(box)}`)) rows.set(i.y, [...(rows.get(i.y) ?? []), nameOf(i)]);
  return [...rows.values()].map((r) => r.join(' ')).join(' | ');
}

describe('how much room each box gets', () => {
  const harris: Section = { title: 'Harris', pages: [9, 9], kids: [{ title: 'M', kids: leaves('m1', 'm2', 'm3', 'm4') }, ...leaves('h1', 'h2')] };
  const sift: Section = { title: 'SIFT', pages: [20, 20], kids: [{ title: 'DoG', kids: leaves('d1', 'd2') }, ...leaves('s1', 's2')] };

  it('a short chapter does not become a long empty strip beside a long one', () => {
    const h = { i1: 420, i2: 180, Detection: 150, Harris: 180, m1: 290, m2: 380, m3: 430, m4: 220, h1: 190, h2: 210, SIFT: 170, d1: 270, d2: 200, s1: 210, s2: 290 };
    const heights = Object.fromEntries(Object.entries(h).map(([title, height]) => [cardId(title), height]));
    const v = draw([{ title: 'Intro', kids: leaves('i1', 'i2') }, { title: 'Detection', pages: [8, 8], kids: [harris, sift] }], { heights });
    expect([rowsIn(v), rowsIn(v, 'Intro')]).toEqual(['Intro | Detection', 'i1 i2']);
  });

  it('two that stand side by side are as wide as lets their cards stand side by side too, also in a box inside one of them', () => {
    const v = draw([{ title: 'Detection', kids: [harris, sift] }]);
    expect(['Detection', 'Harris', 'M', 'SIFT', 'DoG'].map((box) => rowsIn(v, box))).toEqual(['Harris SIFT', 'Harris | M | h1 h2', 'm1 m2 | m3 m4', 'SIFT | DoG | s1 s2', 'd1 | d2']);
  });

  it('little paper stays empty in boxes because one beside them is longer', () => {
    const chapter = (title: string, n: number): Section => ({ title, kids: leaves(...Array.from({ length: n }, (_, i) => `${title}${i + 1}`)) });
    for (const counts of [[2, 9], [1, 12, 1], [8, 1, 1, 8], [3, 3, 10], [2, 2, 2, 11]]) {
      const tree = counts.map((n, i) => chapter('ABCD'[i], n));
      const v = draw(tree);
      const empty = tree.reduce((sum, { title }) => {
        const frame = v.frame(title);
        const last = Math.max(...v.items.filter((i) => i.parent === frame.id).map((i) => i.y + i.h));
        return sum + frame.w * (frame.y + frame.h - 16 - last);
      }, 0);
      expect([counts, empty / (v.bounds.w * v.bounds.h) < 0.12]).toEqual([counts, true]);
    }
  });
});

describe('drawn again after a change', () => {
  it('a stage with one card is known again beside it, and so is the card', () => {
    const tree = (...more: string[]): Section[] => [{ title: 'A', pages: [1, 1] }, { title: 'B', kids: leaves('b1', 'b2') }, { title: 'C', kids: leaves('c1', 'c2', ...more) }];
    const was = draw(tree());
    expect(rowsIn(was)).toBe('A B C');
    expect(rowsIn(draw(tree('new'), { before: was }))).toBe('A B C');
  });

  const paper = (...inC: string[]): Section[] => [{ title: 'A', kids: leaves('a') }, { title: 'B', kids: leaves('b1', 'b2') }, { title: 'C', kids: leaves(...inC) }];
  const C = ['c1', 'c2', 'c3', 'c4'];

  it('a new card leaves all the others beside or under what they were', () => {
    const was = draw(paper(...C));
    const all = (v: ViewLayout) => [rowsIn(v), rowsIn(v, 'B'), rowsIn(v, 'C')];
    expect(all(was)).toEqual(['A B C', 'b1 | b2', 'c1 c2 | c3 c4']);
    expect(all(draw(paper(...C, 'new')))).toEqual(['A B | C', 'b1 b2', 'c1 c2 c3 c4 | new']); // if it was drawn for the first time
    const now = draw(paper(...C, 'new'), { before: was });
    expect(all(now)).toEqual(['A B C', 'b1 | b2', 'c1 c2 | c3 c4 | new']);
    expect(['A', 'B', 'C'].map((t) => now.frame(t).w)).toEqual(['A', 'B', 'C'].map((t) => was.frame(t).w));
  });

  it('a card that was carried stands where it was let go, among the others', () => {
    const was = draw(paper(...C));
    expect(rowsIn(draw(paper('c1', 'c3', 'c2', 'c4'), { before: was }), 'C')).toMatch(/^c1 \| (c3 c2 \| c4|c3 \| c2 c4)$/);
    const carried = draw([{ title: 'A', kids: leaves('a', 'c1') }, { title: 'B', kids: leaves('b1', 'b2') }, { title: 'C', kids: leaves('c2', 'c3', 'c4') }], { before: was });
    expect([rowsIn(carried), rowsIn(carried, 'A'), rowsIn(carried, 'C')]).toEqual(['A B C', 'a | c1', 'c2 | c3 c4']);
  });

  it('a card that comes between two in a full row parts them, not the boxes outside', () => {
    const tree = (...inB: string[]): Section[] => [{ title: 'A', kids: leaves('a1', 'a2') }, { title: 'B', kids: leaves(...inB) }];
    const was = draw(tree('b1', 'b2', 'b3', 'b4', 'b5', 'b6'));
    expect([rowsIn(was), rowsIn(was, 'B')]).toEqual(['A B', 'b1 b2 b3 | b4 b5 b6']);
    const now = draw(tree('b1', 'new', 'b2', 'b3', 'b4', 'b5', 'b6'), { before: was });
    expect(rowsIn(now)).toBe('A B');
    expect(rowsIn(now, 'B')).toMatch(/ \| b4 b5 b6$/);
  });

  it('a new box gets its room from the ones it comes between, or a row of its own', () => {
    const was = draw(paper(...C));
    const tree = paper(...C);
    tree.splice(1, 0, { title: 'N', kids: leaves('n') });
    const now = draw(tree, { before: was });
    expect(rowsIn(now).replace(/ \| | /g, '')).toBe('ANBC');
    expect(now.bounds.w).toBeLessThanOrEqual(NESTED_WIDTH);
    expect(rowsIn(now, 'C')).toBe('c1 c2 | c3 c4');
  });

  it('is arranged anew when that saves much room', () => {
    const was = draw([{ title: 'A', kids: leaves('a1', 'a2') }, { title: 'B', kids: leaves('b1', 'b2') }]);
    expect(rowsIn(was)).toBe('A B');
    const many = Array.from({ length: 40 }, (_, i) => `b${i + 1}`);
    expect(rowsIn(draw([{ title: 'A', kids: leaves('a1', 'a2') }, { title: 'B', kids: leaves(...many) }], { before: was }))).toBe('A | B');
  });

  it('but not a short one, which is in sight as a whole anyway', () => {
    const tree = (...kids: string[]): Section[] => [{ title: 'A', kids: leaves('a') }, { title: 'B', kids: leaves(...kids) }];
    const was = draw(tree('b1', 'b2', 'b3'));
    expect([rowsIn(was), rowsIn(was, 'B')]).toEqual(['A B', 'b1 b2 b3']);
    const now = draw(tree('b1', 'new', 'b2', 'b3'), { before: was });
    expect([rowsIn(now), rowsIn(now, 'B')]).toEqual(['A B', expect.stringMatching(/ \| /)]);
  });
});

describe('a card made wider or narrower', () => {
  const sized = (title: string, width?: number): Section => ({ title, pages: [1, 1], ...(width ? { card: { width } } : {}) });
  const noOverlap = (rects: Rect[]) => rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)));

  it('is drawn as wide as the user made it; the others stay as wide as cards are, and make room', () => {
    const plain = draw([{ title: 'A', kids: ['a', 'b', 'c', 'd'].map((t) => sized(t)) }]);
    const v = draw([{ title: 'A', kids: [sized('a'), sized('b', 500), sized('c'), sized('d')] }]);
    expect(v.card('b').w).toBe(500);
    expect(['a', 'c', 'd'].map((t) => v.card(t).w)).toEqual([LEAF_WIDTH, LEAF_WIDTH, LEAF_WIDTH]);
    noOverlap(['a', 'b', 'c', 'd'].map((t) => v.card(t)));
    for (const t of ['a', 'b', 'c', 'd']) expect(inside(v.card(t), v.frame('A'))).toBe(true);
    // four plain cards stand in one row; with one of them twice as wide the last goes to the next row
    expect(new Set(['a', 'b', 'c', 'd'].map((t) => plain.card(t).y)).size).toBe(1);
    expect(v.card('d').y).toBeGreaterThan(v.card('a').y);
  });

  it('what the user added to it is as wide as it', () => {
    const v = draw([{ title: 'A', kids: [sized('a', 420), sized('b')] }], {
      extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('a') })],
    });
    expect(v.at('note').w).toBe(420 - 16);
    expect(v.at('note').x).toBe(v.card('a').x + 16);
  });

  it('the box around it grows when it is wider than the box was', () => {
    const before = draw([{ title: 'A', kids: [{ title: 'B', kids: [sized('a'), sized('b')] }, sized('c')] }]);
    const v = draw([{ title: 'A', kids: [{ title: 'B', kids: [sized('a', 760), sized('b')] }, sized('c')] }]);
    expect(v.frame('B').w).toBeGreaterThanOrEqual(760 + 32);
    expect(v.frame('B').w).toBeGreaterThan(before.frame('B').w);
    expect(inside(v.card('a'), v.frame('B'))).toBe(true);
    expect(inside(v.frame('B'), v.frame('A'))).toBe(true);
    noOverlap([v.frame('B'), v.card('c')]);
  });

  it('drawn again after it was made wider and back, its box grows with it and then is as it was', () => {
    const tree = (w?: number): Section[] => [{ title: 'A', kids: [{ title: 'B', kids: [sized('a', w), sized('b')] }, { title: 'C', kids: [sized('c'), sized('d')] }] }];
    const plain = draw(tree());
    const wide = draw(tree(700), { before: plain });
    expect(wide.frame('B').w).toBeGreaterThanOrEqual(700 + 32);
    expect(wide.frame('B').w).toBeGreaterThan(plain.frame('B').w);
    expect(inside(wide.card('b'), wide.frame('B'))).toBe(true);
    const back = draw(tree(), { before: wide });
    expect(back.frame('B').w).toBe(plain.frame('B').w);
    expect(back.card('b').y).toBe(back.card('a').y);
  });

  it('it is never narrower or wider than so much, in whole pixels', () => {
    const v = draw([{ title: 'A', kids: [sized('a', 10), sized('b', 5000), sized('c', 300.6)] }]);
    expect([v.card('a').w, v.card('b').w, v.card('c').w]).toEqual([CARD_MIN, CARD_MAX, 301]);
    expect(CARD_MIN).toBe(Math.round(LEAF_WIDTH * 0.6));
    expect(CARD_MAX).toBe(LEAF_WIDTH * 3);
  });

  it('while its corner is dragged it is drawn at the width it is dragged to', () => {
    const tree = [{ title: 'A', kids: [sized('a', 400), sized('b')] }];
    const v = draw(tree, { resizing: { id: cardId('a'), w: 333 } });
    expect(v.card('a').w).toBe(333);
    expect(draw(tree, { resizing: { id: cardId('b'), w: 600 } }).card('a').w).toBe(400);
  });

  it('with any widths nothing covers anything else and every box holds what is in it', () => {
    let seed = 11;
    const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    let n = 0;
    const grow = (depth: number): Section => {
      const title = `w${n++}`;
      if (depth === 0 || random() < 0.4) return sized(title, random() < 0.5 ? Math.round(CARD_MIN + random() * (CARD_MAX - CARD_MIN)) : undefined);
      return { title, kids: Array.from({ length: 1 + Math.floor(random() * 5) }, () => grow(depth - 1)) };
    };
    for (let k = 0; k < 30; k++) {
      const tree = Array.from({ length: 1 + (k % 5) }, () => grow(k % 4));
      const v = draw(tree);
      const check = (parent: Item | null, sections: Section[]) => {
        const mine = sections.map((s) => (s.kids ? v.frame(s.title) : v.card(s.title)));
        for (const a of mine) if (parent) expect(inside(a, { ...parent, x: parent.x + 16, w: parent.w - 32, y: parent.y + 38, h: parent.h - 54 })).toBe(true);
        noOverlap(mine);
        sections.forEach((s, i) => s.kids && check(mine[i], s.kids));
      };
      check(null, tree);
    }
  });
});


describe('any argument', () => {
  /** At the top, where `parent` is null, all are stages. */
  const piece = (v: ReturnType<typeof draw>, s: Section, parent: Item | null) => (s.kids || !parent ? v.frame(s.title) : v.card(s.title));
  let seed = 7;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const heights: Record<string, number> = {};
  let n = 0;
  const grow = (depth: number): Section => {
    const title = `s${n++}`;
    heights[cardId(title)] = 60 + Math.round(random() * 400);
    if (depth === 0 || random() < 0.35) return { title, pages: [n, n] };
    return { title, kids: Array.from({ length: 1 + Math.floor(random() * 5) }, () => grow(depth - 1)) };
  };
  const trees = Array.from({ length: 60 }, (_, i) => Array.from({ length: 1 + (i % 5) }, () => grow(i % 6)));

  it('fits the width, nothing covers anything else, and every box holds what is in it', () => {
    for (const tree of trees) {
      const v = draw(tree, { heights, links: [[`s${Math.floor(random() * n)}`, `s${Math.floor(random() * n)}`]] });
      expect(v.bounds.w).toBeLessThanOrEqual(NESTED_WIDTH);
      const check = (parent: Item | null, sections: Section[]) => {
        const mine = sections.map((s) => piece(v, s, parent));
        for (const [i, a] of mine.entries()) {
          if (parent) expect(inside(a, { ...parent, x: parent.x + 16, w: parent.w - 32, y: parent.y + 38, h: parent.h - 54 })).toBe(true);
          for (const b of mine.slice(i + 1)) expect(overlap(a, b)).toBe(false);
        }
        sections.forEach((s, i) => s.kids && check(mine[i], s.kids));
      };
      check(null, tree);
    }
  });

  it('keeps the order of the paper: each next one is to the right or below', () => {
    for (const tree of trees.slice(0, 20)) {
      const v = draw(tree, { heights });
      const walk = (parent: Item | null, sections: Section[]) => {
        const mine = sections.map((s) => piece(v, s, parent));
        for (let i = 1; i < mine.length; i++) expect(mine[i].x > mine[i - 1].x || mine[i].y > mine[i - 1].y).toBe(true);
        sections.forEach((s, i) => s.kids && walk(mine[i], s.kids));
      };
      walk(null, tree);
    }
  });

  it('keeps its arrangement when one card grows or goes; for one that comes in, the two beside it part, or rows in a box that makes room for it', () => {
    const boxesOf = (sections: Section[]): Section[] => sections.flatMap((s) => (s.kids ? [s, ...boxesOf(s.kids)] : []));
    const pick = <T,>(list: T[]): T => list[Math.floor(random() * list.length)];
    let kept = 0;
    for (const tree of trees) {
      const was = draw(tree, { heights });
      for (const what of ['comes', 'grows', 'goes', 'is carried'] as const) {
        const next = structuredClone(tree);
        const now = { ...heights };
        const from = pick(boxesOf(next).filter((s) => s.kids!.length > 1 && s.kids!.some((k) => !k.kids)));
        const to = pick(boxesOf(next));
        if (!from || !to) continue;
        const one = pick(from.kids!.filter((k) => !k.kids));
        if (what === 'grows') now[cardId(one.title)] += 300;
        if (what === 'goes' || what === 'is carried') from.kids!.splice(from.kids!.indexOf(one), 1);
        const comes = what === 'comes' ? { title: 'new', pages: [1, 1] as [number, number] } : one;
        if (what === 'comes' || what === 'is carried') to.kids!.splice(Math.floor(random() * (to.kids!.length + 1)), 0, comes);
        const v = draw(next, { heights: now, before: was });
        if (draw(next, { heights: now }).bounds.h < v.bounds.h * 0.7) continue; // much was to be gained
        kept += 1;
        const together = (layout: ViewLayout) =>
          [undefined, ...boxesOf(next).map((s) => s.title)].flatMap((box) => {
            const inIt = layout.items.filter((i) => i.parent === (box && `frame:${nodeId(box)}`) && nameOf(i) !== comes.title);
            return inIt.slice(1).map((i, n) => `${nameOf(inIt[n])} ${i.y === inIt[n].y ? 'and' : 'over'} ${nameOf(i)}`);
          });
        const before = new Set(together(was));
        expect(together(v).filter((x) => !before.has(x)).length).toBeLessThanOrEqual(what === 'comes' || what === 'is carried' ? 2 : 0);
      }
    }
    expect(kept).toBeGreaterThan(100);
  }, 30_000); // hundreds of arguments drawn several times each: about a second alone, more while other tests run (speed is the next test)

  it('is worked out fast enough to follow typing, for a paper of 300 points', () => {
    const big = Array.from({ length: 5 }, (_, c) => ({ title: `c${c}`, kids: Array.from({ length: 12 }, (_, s) => ({ title: `c${c}.${s}`, kids: leaves(...Array.from({ length: 5 }, (_, l) => `c${c}.${s}.${l}`)) })) }));
    const before = draw(big);
    const start = performance.now();
    draw(big, { before });
    expect(performance.now() - start).toBeLessThan(400);
  });
});
