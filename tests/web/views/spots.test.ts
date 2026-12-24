// Where something that is carried along by the pointer goes when it is let go.
import { describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import type { ExtraBox } from '../../../src/shared/types';
import { besidePage, canCarry, landingAt, pageSpotAt, spotForWords } from '../../../src/web/views/spots';
import { drawnOf } from '../../helpers/drawn';
import { cardId, figureId, makePaper, onPage, type Section } from '../../helpers/paper';

const ws = 'ws_paper';
const note = (id: string, more: Partial<Pick<ExtraBox, 'homeId' | 'page'>>) => createBox({ type: 'note', workspaceId: ws, id, ...more });

describe('in the whole file', () => {
  const tree: Section[] = [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }, { title: 'mine', mine: [5, 5] }];
  const paper = makePaper({
    tree, pageCount: 6,
    extras: () => [note('of A', { homeId: cardId('A') }), note('three', { page: { sourceId: 'src', page: 3, y: 0 } }), note('three too', { page: { sourceId: 'src', page: 3, y: 0 } })],
  });
  const drawn = drawnOf(paper, 'read', 'full');
  const at = (id: string) => drawn.layout.items.find((i) => i.id === id)!;
  const page = (n: number) => at(`page:src:${n}`);
  const drop = (id: string, x: number, y: number) => landingAt(drawn, at(id), { x, y });

  it('what the user made can be carried, and a card of the user\'s own; what the paper says stays with its pages', () => {
    const can = (id: string) => canCarry('read', at(id));
    expect(['of A', 'three', cardId('mine')].map(can)).toEqual([true, true, true]);
    expect([cardId('A'), 'page:src:1', drawn.layout.items.find((i) => i.kind === 'heading')!.id].map(can)).toEqual([false, false, false]);
  });

  it('a block goes to the page it is let go beside, at that height', () => {
    const p = page(6);
    expect(drop('of A', p.x + 700, p.y + 120)).toEqual({
      target: { to: 'page', spot: { sourceId: 'src', page: 6, y: 0.25 }, others: {} },
      into: expect.objectContaining({ x: p.x, y: p.y, w: p.w, h: p.h }),
      line: { x: 692, y: p.y + 120, w: 296, h: 0 },
    });
  });

  it('beside the Chinese of the pages: the line is as wide as the column, and never between a card and its Chinese', () => {
    const wide = drawnOf(paper, 'read', 'full', { compare: true });
    const there = (id: string) => wide.layout.items.find((i) => i.id === id)!;
    const [six, one] = [there('page:src:6'), there('page:src:1')];
    expect(landingAt(wide, there('of A'), { x: six.x + 700, y: six.y + 120 })).toMatchObject({ line: { x: 692, w: 480 } });
    const chinese = there(`zh:${cardId('A')}:1`);
    expect(chinese.y).toBe(there('of A').y + 110); // 'of A' is a note under card A
    const line = landingAt(wide, there('three'), { x: one.x + 1250, y: one.y + 60 })!.line!; // beside the column, on nothing
    expect(line.y).toBeGreaterThanOrEqual(chinese.y + chinese.h);
  });

  it('near the top of a page it stands at the top, and above the end of it as far as it needs', () => {
    const p = page(6);
    expect(drop('of A', p.x + 700, p.y + 30)).toMatchObject({ target: { spot: { page: 6 } }, line: { y: p.y } });
    expect(drop('of A', p.x + 700, p.y + 460)).toMatchObject({ target: { spot: { page: 6 } }, line: { y: p.y + 380 } });
  });

  it('above the first page it goes to that one, under the last to the last', () => {
    expect(drop('of A', 700, -300)).toMatchObject({ target: { spot: { page: 1 } } });
    expect(drop('of A', 700, page(6).y + 900)).toMatchObject({ target: { spot: { page: 6, y: 1 } } });
  });

  it('what reaches past the end of a page is beside it still: between two blocks there it goes between them', () => {
    const tall = makePaper({ tree, pageCount: 6, extras: () => ['p', 'q', 'r', 's', 't', 'u'].map((id) => note(id, { page: { sourceId: 'src', page: 3, y: 0 } })) });
    const d = drawnOf(tall, 'read', 'full', { sizeOf: () => ({ w: 256, h: 120 }) });
    const [three, s, t, u] = ['page:src:3', 's', 't', 'u'].map((id) => d.layout.items.find((i) => i.id === id)!);
    expect(t.y).toBeGreaterThan(three.y + three.h);
    const { target, line } = landingAt(d, u, { x: 700, y: t.y - 8 })!;
    expect(line).toMatchObject({ y: t.y - 10 });
    expect(target).toMatchObject({ to: 'page', spot: { page: 3, y: (t.y - 8 - three.y) / three.h }, others: { s: (s.y - three.y) / three.h, t: (t.y - three.y) / three.h } });
  });

  it('a card takes what was added to it along: nothing comes in between, and before it only what is put to its top', () => {
    const b = at(cardId('B'));
    expect(drop('three', 100, b.y + 20)).toMatchObject({ target: { to: 'page', spot: { page: 4 } }, line: { y: b.y - 10 } });
    const [a, own] = [at(cardId('A')), at('of A')];
    expect(drop('three', 100, a.y + 60)).toMatchObject({ target: { to: 'page', spot: { page: 1 } }, line: { y: own.y + own.h + 10 } });
  });

  it('what stands beside that page keeps its height, so that it comes where it was put among it', () => {
    const p = page(3);
    const [first, second] = [at('three'), at('three too')];
    expect(drop('of A', p.x + 100, second.y - 10)).toMatchObject({
      target: { to: 'page', others: { three: (first.y - p.y) / p.h, 'three too': (second.y - p.y) / p.h } },
    });
    expect(drop('three', p.x + 100, second.y - 10)).toMatchObject({ target: { others: { 'three too': (second.y - p.y) / p.h } } });
  });

  it('let go on a card, or on what stands with it, it goes to that card; on its own nothing changes', () => {
    const [b, a] = [at(cardId('B')), at('of A')];
    expect(drop('three', b.x + 20, b.y + 20)).toEqual({ target: { to: 'card', cardId: cardId('B') }, into: expect.objectContaining({ id: cardId('B') }), line: null });
    expect(drop('three', a.x + 20, a.y + 20)).toMatchObject({ target: { to: 'card', cardId: cardId('A') } });
    const own = at(cardId('A'));
    expect(drop('of A', own.x + 20, own.y + 20)).toBeNull();
  });

  it('a card of the user\'s own goes to another page, wherever beside it', () => {
    const b = at(cardId('B'));
    expect(drop(cardId('mine'), b.x + 20, b.y + 20)).toEqual({ target: { to: 'page', spot: { sourceId: 'src', page: 4, y: 0 }, others: {} }, into: expect.objectContaining({ id: 'page:src:4' }), line: null });
    expect(drop(cardId('mine'), 100, page(5).y + 200)).toBeNull();
  });

  it('a double click beside a page knows the same place; where the file is folded there is none', () => {
    const p = page(6);
    expect(pageSpotAt(drawn.layout, p.y + 240)).toEqual({ spot: { sourceId: 'src', page: 6, y: 0.5 }, others: {} });
    expect(pageSpotAt(drawnOf(paper, 'read', 'topic').layout, 100)).toBeNull();
    const opened = drawnOf(paper, 'read', 'takeaway', { opened: ['node A'] }).layout;
    const [two, b] = ['page:src:2', 'gist:node B'].map((id) => opened.items.find((i) => i.id === id)!);
    expect(pageSpotAt(opened, two.y + 50)).toMatchObject({ spot: { page: 2 } });
    expect(pageSpotAt(opened, b.y + 20)).toBeNull();
  });

  it('beside a file without pages that follows there is no page either', () => {
    const two = makePaper({ tree: [{ title: 'A', pages: [1, 2] }, { title: 'W', text: ['一段'], card: { sourceId: 'doc' } }], pageCount: 2, extras: () => [note('of A', { homeId: cardId('A') })] });
    two.sources.push({ ...two.sources[0], id: 'doc', kind: 'arxiv', pageCount: null });
    const d = drawnOf(two, 'read', 'full');
    const [words, w, own] = [`text:${cardId('W')}`, cardId('W'), 'of A'].map((id) => d.layout.items.find((i) => i.id === id)!);
    expect(pageSpotAt(d.layout, words.y + 20)).toBeNull();
    expect(landingAt(d, own, { x: w.x + w.w + 30, y: w.y + 20 })).toMatchObject({ target: { to: 'card', cardId: cardId('W') } });
  });

  it('what is made for a page goes to its top, or to the height one is looking at, as far as that is beside this page', () => {
    const three = page(3);
    const others = { three: 0, 'three too': (at('three too').y - three.y) / three.h };
    expect(besidePage(drawn.layout, 'src', 3)).toEqual({ spot: { sourceId: 'src', page: 3, y: 0 }, others });
    expect(besidePage(drawn.layout, 'src', 3, three.y + 300)).toEqual({ spot: { sourceId: 'src', page: 3, y: 300 / three.h }, others });
    expect(besidePage(drawn.layout, 'src', 3, page(2).y)).toEqual({ spot: { sourceId: 'src', page: 3, y: 0 }, others });
    expect(besidePage(drawn.layout, 'src', 3, page(5).y)!.spot).toMatchObject({ page: 3, y: expect.closeTo(1, 1) });
    expect(besidePage(drawn.layout, 'src', 6)).toEqual({ spot: { sourceId: 'src', page: 6, y: 0 }, others: {} });
    expect(besidePage(drawn.layout, 'src', 99)).toBeNull();
  });
});

describe('what is written about words on a page', () => {
  const line = (y: number, x = 0.1) => ({ x, y, w: 0.3, h: 0.02 });
  const about = (id: string, words: ReturnType<typeof line>, y = words.y) =>
    createBox({ type: 'note', workspaceId: ws, id, page: { sourceId: 'src', page: 3, y }, payload: { markdownContent: id, quote: onPage(3, id, words) } });
  const spot = (extras: ReturnType<typeof note>[], words: ReturnType<typeof line>, page = 3) =>
    spotForWords(drawnOf(makePaper({ tree: [{ title: 'A', pages: [1, 2] }], pageCount: 6, extras: () => extras }), 'read', 'full').layout, onPage(page, 'these', words))?.spot;

  it('stands as high as they do', () => {
    expect(spot([], line(0.4))).toEqual({ sourceId: 'src', page: 3, y: expect.closeTo(0.4) });
  });

  it('and among what was written about others on this page in the order of the words', () => {
    // six notes, each of them further down than its words
    const notes = [0.1, 0.12, 0.14, 0.16, 0.18, 0.2].map((y) => about(`at ${y}`, line(y)));
    const at = (y: number) => drawnOf(makePaper({ tree: [{ title: 'A', pages: [1, 2] }], pageCount: 6, extras: () => notes }), 'read', 'full').layout.items.find((i) => i.id === `at ${y}`)!;
    const page = drawnOf(makePaper({ tree: [{ title: 'A', pages: [1, 2] }], pageCount: 6, extras: () => notes }), 'read', 'full').layout.items.find((i) => i.id === 'page:src:3')!;
    const { y } = spot(notes, line(0.15))!;
    expect(y).toBeGreaterThanOrEqual((at(0.14).y - page.y) / page.h);
    expect(y).toBeLessThan((at(0.16).y - page.y) / page.h);
    expect(spot(notes, line(0.5))!.y).toBeGreaterThanOrEqual((at(0.2).y - page.y) / page.h);
    expect(spot(notes, line(0.02))!.y).toBeLessThan((at(0.1).y - page.y) / page.h);
  });

  it('what is about no words, or about words of another page, says nothing about the order', () => {
    const other = createBox({ type: 'note', workspaceId: ws, id: 'other', page: { sourceId: 'src', page: 3, y: 0.6 }, payload: { markdownContent: '', quote: onPage(2, 'x', line(0.1)) } });
    expect(spot([note('free', { page: { sourceId: 'src', page: 3, y: 0.7 } }), other], line(0.3))!.y).toBeCloseTo(0.3);
  });

  it('is nowhere where the page is not there, or nobody knows yet where they are on it', () => {
    expect(spot([], line(0.3), 99)).toBeUndefined();
    const { layout } = drawnOf(makePaper({ tree: [{ title: 'A', pages: [1, 2] }], pageCount: 6 }), 'read', 'full');
    expect(spotForWords(layout, { ...onPage(3, 'these'), rects: [] })).toBeNull();
  });
});

describe('beside the pages of a paper, its figures', () => {
  const paper = makePaper({
    tree: [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }], pageCount: 6,
    figures: [{ label: 'Fig. 1', page: 3, home: 'A' }, { label: 'Fig. 2', page: null, home: 'B' }],
    extras: () => [
      note('mine', { page: { sourceId: 'src', page: 6, y: 0 } }),
      note('of Fig. 1', { homeId: figureId('Fig. 1') }),
      createBox({ type: 'citation', workspaceId: ws, id: 'cited', homeId: cardId('B') }),
      createBox({ type: 'qa', workspaceId: ws, id: 'why', homeId: 'cited' }),
    ],
  });
  const drawn = drawnOf(paper, 'read', 'full');
  const at = (id: string) => drawn.layout.items.find((i) => i.id === id)!;
  const on = (id: string, target: string) => landingAt(drawn, at(id), { x: at(target).x + 20, y: at(target).y + 20 });
  const [one, two] = [figureId('Fig. 1'), figureId('Fig. 2')];

  it('stay where the paper has them', () => {
    expect([one, two, 'cited', 'why', 'of Fig. 1'].map((id) => canCarry('read', at(id)))).toEqual([false, false, true, true, true]);
  });

  it('take notes and questions, and so does a cited paper; let go on what stands with one, it goes to the same', () => {
    const to = (target: string) => on('mine', target);
    expect([to(one), to('of Fig. 1'), to(two), to('cited'), to('why')].map((l) => l?.target)).toEqual([one, one, two, 'cited', 'cited'].map((cardId) => ({ to: 'card', cardId })));
    expect(to('why')!.into).toBe(at('cited'));
  });

  it('a cited paper goes to a card or a figure, not to itself with its question', () => {
    expect(on('cited', one)).toMatchObject({ target: { to: 'card', cardId: one } });
    expect(on('cited', 'why')).toMatchObject({ target: { to: 'page', spot: { page: 4 } } });
    expect(on('cited', cardId('B'))).toBeNull();
  });

  it('from a figure or a cited paper something can go to the card that has it', () => {
    expect(on('why', cardId('B'))).toMatchObject({ target: { to: 'card', cardId: cardId('B') } });
    expect(on('why', 'cited')).toBeNull();
    expect(on('of Fig. 1', one)).toBeNull();
  });

  it('what is put beside a page with a figure comes before it only at the top, and after what was asked about it', () => {
    const [p, figure, asked] = [at('page:src:3'), at(one), at('of Fig. 1')];
    expect(landingAt(drawn, at('mine'), { x: 100, y: p.y + 20 })).toMatchObject({ target: { to: 'page', spot: { page: 3 }, others: {} }, line: { y: figure.y - 10 } });
    expect(landingAt(drawn, at('mine'), { x: 100, y: p.y + 70 })).toMatchObject({ target: { to: 'page', spot: { page: 3 } }, line: { y: asked.y + asked.h + 10 } });
  });
});

describe('among the boxes', () => {
  const paper = makePaper({
    tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [3, 4] }] }, { title: 'B', pages: [5, 6] }],
    extras: () => [note('of a', { homeId: cardId('a') }), note('of b', { homeId: cardId('b') }), note('five', { page: { sourceId: 'src', page: 5, y: 0 } })],
  });
  const drawn = drawnOf(paper, 'nested', 'takeaway');
  const at = (id: string) => drawn.layout.items.find((i) => i.id === id)!;
  const drop = (id: string, x: number, y: number) => landingAt(drawn, at(id), { x, y });

  it('what the user added can be carried', () => {
    expect([canCarry('nested', at('of a')), canCarry('nested', at('five'))]).toEqual([true, true]);
  });

  it('a block goes to the card it is let go on, or close to; far from all of them it stays', () => {
    const [b, under] = [at(cardId('b')), at('of b')];
    for (const p of [[b.x + 20, b.y + 20], [under.x + 20, under.y + 20], [under.x + 20, under.y + under.h + 60]]) {
      expect(drop('of a', p[0], p[1])).toEqual({ target: { to: 'card', cardId: cardId('b') }, into: b, line: null });
    }
    expect(drop('of a', b.x, b.y + 3000)).toBeNull();
  });

  it('on the card it stands with already nothing changes, also when it is there for its page', () => {
    const B = at(cardId('B'));
    expect(drop('five', B.x + 20, B.y + 20)).toBeNull();
  });

  it('a figure goes to another card, never to a cited paper; a note also to the figure', () => {
    const s = makePaper({
      tree: [{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [2, 2] }],
      figures: [{ label: 'Fig. 1', page: 1, home: 'A' }],
      extras: () => [createBox({ type: 'citation', workspaceId: ws, id: 'cited', homeId: cardId('B') }), note('note', { homeId: cardId('B') })],
    });
    const d = drawnOf(s, 'nested', 'full');
    const piece = (id: string) => d.layout.items.find((i) => i.id === id)!;
    const on = (id: string, target: string) => landingAt(d, piece(id), { x: piece(target).x + 20, y: piece(target).y + 20 })?.target;
    const figure = figureId('Fig. 1');
    expect(canCarry('nested', piece(figure))).toBe(true);
    expect([on(figure, cardId('B')), on(figure, 'cited')]).toEqual(Array(2).fill({ to: 'card', cardId: cardId('B') }));
    expect(on(figure, cardId('A'))).toBeUndefined();
    expect(on('note', figure)).toEqual({ to: 'card', cardId: figure });
  });

  it('with less text the figure is on its card: what was asked about it goes nowhere when it is let go there', () => {
    const s = makePaper({ tree: [{ title: 'A', pages: [1, 1] }], figures: [{ label: 'Fig. 1', page: 1, home: 'A' }], extras: () => [note('note', { homeId: figureId('Fig. 1') })] });
    const d = drawnOf(s, 'nested', 'takeaway');
    const [a, n] = [cardId('A'), 'note'].map((id) => d.layout.items.find((i) => i.id === id)!);
    expect(landingAt(d, n, { x: a.x + 20, y: a.y + 20 })).toBeNull();
  });
});
