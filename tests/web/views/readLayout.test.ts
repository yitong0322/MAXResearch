import { describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import { filterOutline, outlineOf } from '../../../src/shared/outline';
import { citeLines } from '../../../src/web/views/links';
import { readLayout } from '../../../src/web/views/readLayout';
import { allBut, cardId, figureId, highlight, makePaper, nodeId, onPage, type Section } from '../../helpers/paper';

type Options = Partial<Parameters<typeof makePaper>[0]> & { heights?: Record<string, number>; linked?: Array<[string, string]>; level?: 'full' | 'takeaway' | 'topic'; opened?: string[]; only?: Parameters<typeof filterOutline>[1]; compare?: boolean };

function draw(tree: Section[], { heights = {}, linked = [], level = 'full', opened = [], only = [], compare = false, ...more }: Options = {}) {
  const s = makePaper({ tree, pageCount: 6, ...more });
  const layout = readLayout(filterOutline(outlineOf(s), only.length ? allBut(...only) : []), {
    level,
    sources: s.sources,
    onlyCited: only.length > 0,
    opened: new Set(opened),
    compare,
    ratioOf: () => 0.75, // a page is 640 × 480
    sizeOf: (id) => ({ w: 0, h: heights[id] ?? 100 }),
    linked: (a, b) => (linked.some(([p, q]) => cardId(p) === a && cardId(q) === b) ? 84 : 0),
  });
  const at = new Map(layout.items.map((i) => [i.id, i]));
  return { ...layout, ids: layout.items.map((i) => i.id), page: (n: number) => at.get(`page:src:${n}`)!, card: (t: string) => at.get(cardId(t))!, at: (id: string) => at.get(id)! };
}

describe('the whole file, with what it says beside it', () => {
  it('shows every page of the file, one under the other, also those no card speaks about', () => {
    const v = draw([{ title: 'A', pages: [2, 3] }]);
    expect(v.items.filter((i) => i.kind === 'page').map((i) => [i.x, i.w, i.h])).toEqual(Array(6).fill([0, 640, 480]));
    expect(v.page(2).y - v.page(1).y).toBeGreaterThanOrEqual(494);
    expect(v.page(6).y - v.page(5).y).toBe(494);
  });

  it('puts the name of a chapter above its first page', () => {
    const v = draw([{ title: 'A', pages: [1, 2] }, { title: 'B', kids: [{ title: 'b', pages: [3, 4] }] }]);
    const [a, b] = ['A', 'B'].map((t) => v.at(`heading:${nodeId(t)}`));
    expect([a.y, a.h]).toEqual([0, 32]);
    expect(v.page(1).y).toBe(44);
    expect(b.y).toBe(v.page(2).y + 480 + 14 + 16);
    expect(v.page(3).y).toBe(b.y + 44);
  });

  it('two chapters that start on one page are both named above it', () => {
    const v = draw([{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [1, 2] }]);
    expect(v.at(`heading:${nodeId('B')}`).y).toBe(44 + 16);
    expect(v.page(1).y).toBe(44 + 16 + 44);
  });

  it('a card stands beside the first page it speaks about', () => {
    const v = draw([{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }]);
    expect([v.card('A').x, v.card('A').w]).toEqual([692, 296]);
    expect(v.card('A').y).toBe(v.page(1).y);
    expect(v.card('B').y).toBe(v.page(4).y);
  });

  it('cards of the same page follow one another, further apart where a line between them has a name', () => {
    const v = draw([{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [1, 1] }, { title: 'C', pages: [1, 1] }], { linked: [['B', 'C']] });
    expect(v.card('B').y - v.card('A').y).toBe(120);
    expect(v.card('C').y - v.card('B').y).toBe(152);
  });

  it('a page waits where the cards before it are long, so that a card never loses its page', () => {
    const tree = [1, 2, 3, 4, 5].map((p) => ({ title: `S${p}`, pages: [p, p] as [number, number] }));
    const v = draw(tree, { heights: Object.fromEntries(tree.map((s) => [cardId(s.title), 900])) });
    for (const [i, s] of tree.entries()) {
      expect(v.card(s.title).y).toBeGreaterThanOrEqual(v.page(i + 1).y);
      expect(v.card(s.title).y).toBeLessThanOrEqual(v.page(i + 1).y + 360);
    }
  });

  it('on one page, in the order of its words, whatever the argument puts first', () => {
    const words = (title: string, sourceParagraphIndex: number, stage: Section['stage']): Section => ({
      title, stage, pages: [1, 1], card: { paragraphs: [{ sourceParagraphIndex, kind: 'text', text: title, pageNumber: 1, sentences: [] }] },
    });
    const v = draw([words('claim', 9, 'claims'), words('how', 3, 'method')]);
    expect(v.card('claim').y).toBeGreaterThan(v.card('how').y);
  });

  it('cards follow the pages of the file, also where the framework has another order', () => {
    const v = draw([{ title: 'late', pages: [5, 6] }, { title: 'early', pages: [1, 2] }]);
    expect(v.card('early').y).toBe(v.page(1).y);
    expect(v.card('late').y).toBe(v.page(5).y);
  });

  it('what the user added stands under its card, a little to the right', () => {
    const v = draw([{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [1, 1] }], {
      heights: { note: 80 },
      extras: () => [createBox({ type: 'note', workspaceId: 'ws_paper', id: 'note', homeId: cardId('A') })],
    });
    expect(v.at('note')).toMatchObject({ kind: 'extra', x: 716, y: v.card('A').y + 110, w: 272, parent: cardId('A') });
    expect(v.card('B').y).toBe(v.at('note').y + 80 + 20);
  });

  it('with only some cards left, shows only the pages those speak about', () => {
    const v = draw([{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [3, 4] }], { only: ['highlight'], extras: (ws) => [highlight(ws, 'h', onPage(4, 'B'), 'pink')] });
    expect(v.ids).toEqual([`heading:${nodeId('B')}`, 'page:src:3', cardId('B'), 'page:src:4']);
    expect(v.card('B').y).toBe(v.page(3).y);
  });

  it('a document without pages shows the original words of each card beside it', () => {
    const v = draw([{ title: 'A', text: ['一', '二'] }, { title: 'B', text: ['三'] }], { kind: 'arxiv', pageCount: null, heights: { [`text:${cardId('A')}`]: 700, [cardId('B')]: 300 } });
    expect(v.ids).toEqual([`heading:${nodeId('A')}`, `text:${cardId('A')}`, cardId('A'), `heading:${nodeId('B')}`, `text:${cardId('B')}`, cardId('B')]);
    expect(v.at(`text:${cardId('A')}`)).toMatchObject({ x: 0, w: 640, y: v.card('A').y });
    expect(v.at(`heading:${nodeId('B')}`).y).toBe(v.card('A').y + 700 + 14 + 16);
  });

  it('cards and notes that belong to no file come at the end', () => {
    const v = draw([{ title: 'A', pages: [1, 1] }], {
      extras: (ws) => [createBox({ type: 'fold', workspaceId: ws, id: 'mine', payload: { title: '自己写的' } }), createBox({ type: 'note', workspaceId: ws, id: 'note' })],
    });
    expect(v.at('mine').y).toBe(v.page(6).y + 480 + 20);
    expect(v.at('note')).toMatchObject({ x: 692, y: v.at('mine').y + 120 });
  });

  it('knows which pages each card speaks about, in separate lanes where they overlap', () => {
    const v = draw([{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [2, 3] }, { title: 'C', pages: [4, 4] }]);
    expect(v.cites!.map((c) => [c.cardId, c.lane, c.top, c.bottom])).toEqual([
      [cardId('A'), 0, v.page(1).y, v.page(2).y + 480],
      [cardId('B'), 1, v.page(2).y, v.page(3).y + 480],
      [cardId('C'), 0, v.page(4).y, v.page(4).y + 480],
    ]);
  });

  it('cards about the same pages share a lane: a page of a paper has four or five of them', () => {
    const v = draw([{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [2, 2] }, { title: 'C', pages: [2, 2] }, { title: 'D', pages: [2, 3] }, { title: 'E', pages: [2, 2] }]);
    expect(Object.fromEntries(v.cites!.map((c) => [c.cardId, c.lane]))).toEqual({ [cardId('A')]: 0, [cardId('B')]: 1, [cardId('C')]: 1, [cardId('D')]: 2, [cardId('E')]: 1 });
  });
});

describe('with the Chinese of the pages beside them', () => {
  it('the cards are wider, and all else in their column as wide; the pages stay as they are', () => {
    const note = (ws: string) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('A') }), createBox({ type: 'note', workspaceId: ws, id: 'mine', page: { sourceId: 'src', page: 3, y: 0 } })];
    const v = draw([{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [3, 4] }], { compare: true, extras: note });
    expect([v.card('A').x, v.card('A').w, v.card('B').w]).toEqual([692, 480, 480]);
    expect([v.at('note').x, v.at('note').w, v.at('mine').w]).toEqual([716, 456, 480]);
    expect(v.items.filter((i) => i.kind === 'page').map((i) => [i.x, i.w])).toEqual(Array(6).fill([0, 640]));
  });

  it('the window is made as wide as pages and cards together, at every amount of text', () => {
    for (const level of ['full', 'takeaway', 'topic'] as const) {
      expect([draw([{ title: 'A', pages: [1, 2] }], { level }).fit, draw([{ title: 'A', pages: [1, 2] }], { level, compare: true }).fit]).toEqual([988, 1172]);
    }
  });

  const zhOf = (v: ReturnType<typeof draw>, title: string, page: number) => v.at(`zh:${cardId(title)}:${page}`);

  it('beside each page stands the Chinese of what it says: under the card that begins there, or by itself at its top', () => {
    const v = draw([{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [3, 4] }], { compare: true });
    expect(v.ids.filter((id) => !id.startsWith('heading:'))).toEqual([
      'page:src:1', cardId('A'), `zh:${cardId('A')}:1`, 'page:src:2', `zh:${cardId('A')}:2`,
      'page:src:3', cardId('B'), `zh:${cardId('B')}:3`, 'page:src:4', `zh:${cardId('B')}:4`, 'page:src:5', 'page:src:6',
    ]);
    expect(zhOf(v, 'A', 1)).toMatchObject({ kind: 'zh', page: 1, x: 692, y: v.card('A').y + 110, w: 480 });
    expect(zhOf(v, 'A', 2).y).toBe(v.page(2).y);
    expect(zhOf(v, 'B', 3).y).toBe(v.card('B').y + 110);
    expect(draw([{ title: 'A', pages: [1, 2] }]).ids.some((id) => id.startsWith('zh:'))).toBe(false);
  });

  it('a page waits for the Chinese of the one before it, so that its own stands beside it', () => {
    const v = draw([{ title: 'A', pages: [1, 3] }], { compare: true, heights: { [`zh:${cardId('A')}:1`]: 900 } });
    expect(v.page(2).y).toBe(zhOf(v, 'A', 1).y + 900 + 10);
    expect(zhOf(v, 'A', 2).y).toBe(v.page(2).y);
    expect(v.page(3).y - v.page(2).y).toBe(494);
  });

  it('what the user added to a card stands under it, before the Chinese', () => {
    const v = draw([{ title: 'A', pages: [1, 2] }], { compare: true, extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('A') })] });
    expect(v.ids.slice(v.ids.indexOf(cardId('A')), v.ids.indexOf(cardId('A')) + 3)).toEqual([cardId('A'), 'note', `zh:${cardId('A')}:1`]);
    expect(zhOf(v, 'A', 1).y).toBe(v.at('note').y + 110);
  });

  it('only what is said in sentences is translated: a page with only a formula of the card has nothing beside it', () => {
    const paragraphs = [
      { sourceParagraphIndex: 0, kind: 'text' as const, text: 'Words.', pageNumber: 1, sentences: [{ start: 0, end: 6, en: 'Words.', zhAssist: null }] },
      { sourceParagraphIndex: 1, kind: 'equation' as const, text: 'E = mc^2', pageNumber: 2, sentences: [] },
    ];
    const v = draw([{ title: 'A', pages: [1, 2], card: { paragraphs } }], { compare: true });
    expect(v.ids.filter((id) => id.startsWith('zh:'))).toEqual([`zh:${cardId('A')}:1`]);
  });

  it('a file without pages has the Chinese of each card beside its words', () => {
    const v = draw([{ title: 'A', text: ['One.', 'Two.'] }, { title: 'B', text: ['Three.'] }], { compare: true, pageCount: 0 });
    expect(v.ids.filter((id) => !id.startsWith('heading:'))).toEqual([`text:${cardId('A')}`, cardId('A'), `zh:${cardId('A')}:`, `text:${cardId('B')}`, cardId('B'), `zh:${cardId('B')}:`]);
    expect(v.at(`zh:${cardId('A')}:`)).toMatchObject({ kind: 'zh', page: null, y: v.card('A').y + 110 });
  });
});

describe('what the user made for a page', () => {
  const ws = 'ws_paper';
  type Note = { id?: string; page: number; y?: number; sourceId?: string };
  const notes = (...list: Note[]) => () =>
    list.map(({ id, page, y = 0, sourceId = 'src' }) => createBox({ type: 'note', workspaceId: ws, id: id ?? `note ${page}`, page: { sourceId, page, y } }));
  const tree: Section[] = [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }];

  it('stands beside that page, as wide as a card: at the top of it, and the card that begins there comes after it', () => {
    const v = draw(tree, { extras: notes({ page: 1 }, { page: 2 }) });
    expect(v.at('note 1')).toMatchObject({ kind: 'extra', x: 692, w: 296, y: v.page(1).y });
    expect(v.at('note 1').parent).toBeUndefined();
    expect(v.card('A').y).toBe(v.page(1).y + 120);
    expect(v.at('note 2').y).toBe(v.page(2).y);
    expect(v.ids.filter((id) => id.startsWith('note'))).toEqual(['note 1', 'note 2']);
  });

  it('keeps beside its page however much there is of it: the next page waits', () => {
    const v = draw(tree, { extras: notes({ id: 'one', page: 1 }, { id: 'two', page: 1 }), heights: { one: 300, two: 300 } });
    expect(v.page(2).y).toBe(v.at('two').y + 300 + 14);
    const none = draw(tree, { extras: notes({ page: 1 }) });
    expect(none.page(2).y).toBe(none.page(1).y + 494);
  });

  it('a long card before it does not push it off its page either', () => {
    const v = draw(tree, { extras: notes({ page: 2 }), heights: { [cardId('A')]: 1200 } });
    expect(v.at('note 2').y).toBe(v.card('A').y + 1220);
    expect(v.at('note 2').y).toBeLessThanOrEqual(v.page(2).y + 360);
  });

  it('is at the height it was put to', () => {
    const v = draw(tree, { extras: notes({ page: 1, y: 0.5 }, { page: 2, y: 0.25 }) });
    expect([v.at('note 1').y - v.page(1).y, v.at('note 2').y - v.page(2).y]).toEqual([240, 120]);
  });

  it('goes to the next free place where a card is in the way, and above the card when it was put to the top', () => {
    const below = draw(tree, { extras: notes({ page: 1, y: 0.5 }), heights: { [cardId('A')]: 300 } });
    expect(below.at('note 1').y).toBe(below.card('A').y + 320);
    const above = draw(tree, { extras: notes({ page: 1, y: 0.02 }) });
    expect([above.at('note 1').y, above.card('A').y]).toEqual([above.page(1).y, above.page(1).y + 120]);
  });

  it('comes between two cards when it was put there', () => {
    const two: Section[] = [{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [1, 1] }];
    const v = draw(two, { extras: notes({ page: 1, y: 110 / 480 }) });
    const top = v.page(1).y;
    expect([v.card('A').y, v.at('note 1').y, v.card('B').y].map((y) => y - top)).toEqual([0, 120, 240]);
  });

  it('comes between a card and a figure that is on the page in the same way', () => {
    const on = (y: number) => {
      const v = draw(tree, { extras: notes({ page: 1, y }), figures: [{ label: 'Fig. 1', page: 1, home: 'B' }, { label: 'Fig. 2', page: 1, home: 'B' }] });
      return [cardId('A'), figureId('Fig. 1'), figureId('Fig. 2'), 'note 1'].sort((a, b) => v.at(a).y - v.at(b).y);
    };
    expect([on(0), on(110 / 480), on(230 / 480), on(0.9)].map((order) => order.indexOf('note 1'))).toEqual([0, 1, 2, 3]);
  });

  it('put under two cards it stays under both, also when it is too high for what is left of the page', () => {
    const two: Section[] = [{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [1, 1] }];
    const v = draw(two, { extras: notes({ page: 1, y: 0.5 }), heights: { 'note 1': 350 } });
    expect([v.card('A').y, v.card('B').y, v.at('note 1').y].map((y) => y - v.page(1).y)).toEqual([0, 120, 240]);
  });

  it('does not hang over the end of its page as long as there is room on it', () => {
    const v = draw(tree, { extras: notes({ page: 2, y: 0.98 }) });
    expect(v.at('note 2').y).toBe(v.page(2).y + 380);
  });

  it('a question asked about a question stays under it', () => {
    const page = { sourceId: 'src', page: 2, y: 0.1 };
    const qa = (id: string, parentQABoxId: string | null) => createBox({ type: 'qa', workspaceId: ws, id, page, payload: { parentQABoxId } });
    const v = draw(tree, { extras: () => [qa('q1', null), ...notes({ page: 2, y: 0.2 })(), qa('q1.1', 'q1')] });
    expect(['q1', 'q1.1', 'note 2'].map((id) => v.at(id).y - v.page(2).y)).toEqual([48, 168, 288]);
  });

  it('what was asked about a cited paper stands under it there, a little to the right', () => {
    const v = draw(tree, {
      extras: () => [
        createBox({ type: 'citation', workspaceId: ws, id: 'cited', page: { sourceId: 'src', page: 3, y: 0 } }),
        createBox({ type: 'qa', workspaceId: ws, id: 'why', homeId: 'cited' }),
        ...notes({ page: 3, y: 0.1 })(),
      ],
    });
    expect(v.at('why')).toMatchObject({ x: 716, w: 272, y: v.at('cited').y + 110, parent: 'cited' });
    expect(v.at('note 3').y).toBe(v.at('why').y + 120);
  });

  it('shows its page also where only some cards are left and none is about that page', () => {
    const v = draw(tree, { extras: notes({ page: 3 }), only: ['note'] });
    expect(v.ids).toEqual([`heading:${nodeId('A')}`, 'page:src:1', cardId('A'), 'page:src:2', 'page:src:3', 'note 3']);
  });

  it('is there again when its section is opened in the folded file', () => {
    const v = draw(tree, { level: 'takeaway', opened: [nodeId('A')], extras: notes({ page: 2 }) });
    expect(v.at('note 2')).toMatchObject({ x: v.card('A').x, y: v.page(2).y });
  });

  it('is beside its page in a file no card was written for', () => {
    const v = draw([], { extras: notes({ page: 3 }) });
    expect(v.at('note 3')).toMatchObject({ x: 692, y: v.page(3).y });
  });

  it('stands with its card where that page is not there', () => {
    const v = draw(tree, { extras: notes({ page: 99 }) });
    expect(v.at('note 99')).toMatchObject({ parent: cardId('B'), y: v.card('B').y + 110 });
    const gone = draw(tree, { extras: notes({ page: 1, sourceId: 'gone' }) });
    expect(gone.at('note 1').y).toBeGreaterThan(gone.page(6).y);
  });
});

describe('cards of the user\'s own', () => {
  it('for a page stand beside it, after the cards that have its words and before its figures', () => {
    const v = draw([{ title: 'A', pages: [1, 3] }, { title: 'mine', mine: [2, 2] }, { title: 'B', pages: [2, 2] }], { figures: [{ label: 'Fig. 1', page: 2, home: 'A' }] });
    expect([v.card('mine').y, v.card('B').y, v.at(figureId('Fig. 1')).y].map((y) => y - v.page(2).y)).toEqual([0, 120, 240]);
    expect(v.cites!.map((c) => c.cardId)).toEqual([cardId('A'), cardId('mine'), cardId('B')]);
  });

  it('for no page stand with the card before them in their stage, else with the one after', () => {
    const v = draw([{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'mine', mine: [] }, { title: 'b', pages: [3, 4] }] }, { title: 'B', kids: [{ title: 'first', mine: [] }, { title: 'c', pages: [5, 6] }] }]);
    expect(v.card('mine').y).toBe(v.card('a').y + 120);
    expect([v.card('first').y, v.card('c').y]).toEqual([v.page(5).y, v.page(5).y + 120]);
  });

  it('stay with that card also where others of the same page come between in the argument', () => {
    const v = draw([{ title: 'A', kids: [{ title: 'a', pages: [1, 1] }, { title: 'mine', mine: [] }] }, { title: 'B', kids: [{ title: 'b', pages: [1, 1] }] }]);
    expect(['a', 'mine', 'b'].map((t) => v.card(t).y - v.page(1).y)).toEqual([0, 120, 240]);
  });

  it('in a stage without pages come at the end of the file, under the name of the stage', () => {
    const v = draw([{ title: 'A', pages: [1, 6] }, { title: '小结', mine: [] }]);
    const name = v.at(`heading:${nodeId('小结')}`);
    expect(name.y).toBe(v.page(6).y + 480 + 20 + 16);
    expect(v.card('小结').y).toBe(name.y + 44);
  });
});

describe('a stage of the argument that comes back later in the paper', () => {
  const tree: Section[] = [
    { title: 'how', stage: 'method', kids: [{ title: 'tiling', pages: [1, 1] }, { title: 'appendix', pages: [5, 5] }] },
    { title: 'shown', stage: 'evidence', kids: [{ title: 'main', pages: [2, 3] }, { title: 'more', pages: [4, 4] }] },
  ];
  const stageOn = (v: ReturnType<typeof draw>, t: string) => {
    const card = v.card(t);
    return card.kind === 'card' ? (card.chapter?.title ?? null) : undefined;
  };

  it('is named above its first page only, and after that on the cards that do not stand under its name', () => {
    const v = draw(tree);
    expect(v.ids.filter((id) => id.startsWith('heading:'))).toHaveLength(2);
    expect(['tiling', 'main', 'more', 'appendix'].map((t) => stageOn(v, t))).toEqual([null, null, null, 'how']);
  });

  it('is named where most of it begins, and a card that stands before that says it as well', () => {
    const v = draw([
      { title: 'A', kids: [{ title: 'a', pages: [1, 1] }, { title: 'b', pages: [3, 3] }] },
      { title: 'B', kids: [{ title: 'early', pages: [2, 2] }, { title: 'c', pages: [4, 4] }, { title: 'd', pages: [5, 5] }] },
    ], { figures: [{ label: 'Fig. 1', page: 4, home: 'a' }] });
    const above = (t: string) => v.ids[v.ids.indexOf(`heading:${nodeId(t)}`) + 1];
    expect([above('A'), above('B')]).toEqual(['page:src:1', 'page:src:4']);
    expect(v.ids.filter((id) => id.startsWith('heading:'))).toHaveLength(2);
    expect(['a', 'early', 'b', 'c', 'd'].map((t) => stageOn(v, t))).toEqual([null, 'B', null, null, null]);
  });

  it('the one the paper begins with is named at its beginning, however little of it stands there', () => {
    const v = draw([
      { title: 'A', kids: [{ title: 'abstract', pages: [1, 1] }, { title: 'a', pages: [3, 3] }, { title: 'b', pages: [4, 4] }, { title: 'c', pages: [5, 5] }] },
      { title: 'B', kids: [{ title: 'claims', pages: [2, 2] }] },
    ]);
    expect(v.ids.slice(0, 2)).toEqual([`heading:${nodeId('A')}`, 'page:src:1']);
    expect(v.ids.filter((id) => id.startsWith('heading:'))).toHaveLength(2);
    expect(['abstract', 'claims', 'a', 'b', 'c'].map((t) => stageOn(v, t))).toEqual([null, null, 'A', 'A', 'A']);
  });

  it('two stages named above one page are both the place of its cards', () => {
    const v = draw([{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [1, 2] }]);
    expect(['A', 'B'].map((t) => stageOn(v, t))).toEqual([null, null]);
  });

  it('in a section that is opened among the folded ones no card needs to say it', () => {
    const v = draw(tree, { level: 'topic', opened: [nodeId('how')] });
    expect(['tiling', 'appendix'].map((t) => stageOn(v, t))).toEqual([null, null]);
  });
});

describe('the figures of the paper', () => {
  const tree: Section[] = [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }];

  it('stand beside their own page, as wide as a card and free of the card that speaks of them', () => {
    const v = draw(tree, { figures: [{ label: 'Fig. 1', page: 6, home: 'A' }] });
    const figure = v.at(figureId('Fig. 1'));
    expect(figure).toMatchObject({ kind: 'extra', x: 692, y: v.page(6).y, w: 296 });
    expect(figure.parent).toBeUndefined();
    expect(v.cites!.map((c) => c.cardId)).toEqual([cardId('A'), cardId('B')]);
  });

  it('come after the cards that start on that page, by their numbers', () => {
    const figures = [{ label: 'Figure 10', page: 4, home: 'A' }, { label: 'Figure 9', page: 4, home: 'B' }, { label: 'Figure 2', page: 1, home: 'B' }];
    const v = draw(tree, { figures });
    const inOrder = v.items.filter((i) => i.kind === 'card' || i.kind === 'extra').map((i) => i.id);
    expect(inOrder).toEqual([cardId('A'), figureId('Figure 2'), cardId('B'), figureId('Figure 9'), figureId('Figure 10')]);
  });

  it('do not bring the name of a stage with them: that stands where its words begin', () => {
    const v = draw(tree, { figures: [{ label: 'Fig. 1', page: 2, home: 'B' }] });
    expect(v.at(`heading:${nodeId('B')}`).y).toBeGreaterThan(v.page(3).y);
  });

  it('have what was asked about them under them', () => {
    const v = draw(tree, {
      figures: [{ label: 'Fig. 1', page: 3, home: 'A' }],
      extras: (ws) => [
        createBox({ type: 'qa', workspaceId: ws, id: 'q', homeId: figureId('Fig. 1') }),
        createBox({ type: 'qa', workspaceId: ws, id: 'q2', homeId: figureId('Fig. 1'), payload: { parentQABoxId: 'q' } }),
        createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('A') }),
      ],
    });
    expect(['q', 'q2', 'note'].map((id) => v.at(id).parent)).toEqual([figureId('Fig. 1'), figureId('Fig. 1'), cardId('A')]);
    expect(v.at('q').y).toBe(v.page(3).y + 110);
  });

  it('stand under the card that speaks of them while their page is not known, or there are no pages', () => {
    const unknown = draw(tree, { figures: [{ label: 'Fig. 1', page: null, home: 'B' }] });
    expect(unknown.at(figureId('Fig. 1'))).toMatchObject({ x: 716, w: 272, parent: cardId('B') });
    const bare = draw([{ title: 'A', text: ['one'] }], { pageCount: null, figures: [{ label: 'Fig. 1', page: null, home: 'A' }] });
    expect(bare.at(figureId('Fig. 1')).parent).toBe(cardId('A'));
  });

  it('keep their pages when only some cards are left, and when their section is opened', () => {
    const figures = [{ label: 'Fig. 1', page: 6, home: 'B' }, { label: 'Fig. 2', page: 3, home: 'A' }];
    const pagesOf = (v: ReturnType<typeof draw>) => v.items.flatMap((i) => (i.kind === 'page' ? [i.page] : []));
    const marked = draw(tree, { figures, only: ['claim', 'figure'], extras: (ws) => [highlight(ws, 'h', onPage(4, 'B'))] });
    expect(pagesOf(marked)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(marked.ids).toContain(figureId('Fig. 1'));
    // with the figures hidden, B is left for what it says, and the page of its figure goes with the figure
    const claims = draw(tree, { figures, only: ['claim'], extras: (ws) => [highlight(ws, 'h', onPage(4, 'B'))] });
    expect(pagesOf(claims)).toEqual([4, 5]);
    expect(claims.ids).not.toContain(figureId('Fig. 2'));
    expect(pagesOf(draw(tree, { figures, level: 'takeaway', opened: [nodeId('B')] }))).toEqual([4, 5, 6]);
  });

  it('stand there also when the card that spoke of them is gone', () => {
    const v = draw(tree, { figures: [{ label: 'Fig. 1', page: 3 }] });
    expect(v.at(figureId('Fig. 1'))).toMatchObject({ kind: 'extra', x: 692, y: v.page(3).y, card: expect.objectContaining({ pages: [1, 2] }) });
  });

  it('are told in the row of their section while it is folded', () => {
    const v = draw(tree, { level: 'takeaway', figures: [{ label: 'Fig. 1', page: 6, home: 'A' }] });
    expect(v.items.map((i) => i.kind)).toEqual(['heading', 'gist', 'heading', 'gist']);
  });
});

describe('any paper', () => {
  let seed = 11;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;

  it('nothing covers anything else, and every card and figure starts beside its page', () => {
    for (let n = 0; n < 40; n++) {
      const heights: Record<string, number> = {};
      const titles = Array.from({ length: 12 + random(20) }, (_, i) => `s${i}`);
      const sections = titles.map((title): Section => {
        const from = 1 + random(18);
        heights[cardId(title)] = 80 + random(400);
        return { title, pages: [from, Math.min(18, from + random(4))] };
      });
      const figures = Array.from({ length: random(20) }, (_, i) => {
        heights[figureId(`Fig. ${i}`)] = 80 + random(200);
        return { label: `Fig. ${i}`, page: random(6) ? 1 + random(18) : null, home: titles[random(titles.length)] };
      });
      const tree = [0, 1, 2, 3, 4].map((s): Section => ({ title: `stage ${s}`, kids: sections.filter((_, i) => i % 5 === s) }));
      const v = draw(tree, { pageCount: 18, heights, figures });
      const column = v.items.filter((i) => i.kind === 'card' || i.kind === 'extra').sort((a, b) => a.y - b.y);
      expect(column).toHaveLength(sections.length + figures.length);
      column.slice(1).forEach((i, k) => expect(i.y).toBeGreaterThanOrEqual(column[k].y + column[k].h));
      for (const i of v.items) {
        const page = i.kind === 'card' ? i.card.pages![0] : i.kind === 'extra' && i.box.type === 'figure_table' ? i.box.payload.pageNumber : null;
        if (page) expect(i.y).toBeGreaterThanOrEqual(v.page(page).y);
      }
      const left = v.items.filter((i) => i.kind === 'page' || i.kind === 'heading').sort((a, b) => a.y - b.y);
      left.slice(1).forEach((i, k) => expect(i.y).toBeGreaterThanOrEqual(left[k].y + left[k].h));
    }
  });
});

describe('one sentence for each section', () => {
  const tree: Section[] = [{ title: 'A', pages: [1, 1], kids: [{ title: 'a', kids: [{ title: 'x', pages: [2, 2] }, { title: 'y', pages: [3, 3] }] }, { title: 'b', pages: [4, 4] }] }, { title: 'B', pages: [5, 6] }];

  it('is one column: each chapter by name, then a row for each section directly in it', () => {
    const v = draw(tree, { level: 'takeaway' });
    expect(v.items.map((i) => [i.kind, i.kind === 'gist' ? i.cards.map((c) => c.box.id) : 0])).toEqual([
      ['heading', 0], ['gist', [cardId('A')]], ['gist', [cardId('x'), cardId('y')]], ['gist', [cardId('b')]],
      ['heading', 0], ['gist', [cardId('B')]],
    ]);
    expect(new Set(v.items.map((i) => `${i.x} ${i.w}`))).toEqual(new Set(['0 640']));
    expect(v.items[2].y - v.items[1].y).toBe(112);
  });

  it('what the user added to a card is told in the row of its section; only what belongs to no card stands by itself', () => {
    const v = draw(tree, {
      level: 'takeaway',
      extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'of y', homeId: cardId('y') }), createBox({ type: 'note', workspaceId: ws, id: 'loose' })],
    });
    expect(v.ids).not.toContain('of y');
    expect(v.at('loose')).toMatchObject({ kind: 'extra', x: 0, w: 640, y: v.at(`gist:${nodeId('B')}`).y + 112 });
  });

  it('as names only, is a table of contents to any depth', () => {
    const v = draw(tree, { level: 'topic' });
    expect(v.items.map((i) => [i.kind, i.x])).toEqual([['heading', 0], ['label', 24], ['label', 48], ['label', 48], ['label', 24], ['heading', 0]]);
    expect(v.items[2]).toMatchObject({ w: 592, h: 36 });
  });
});

describe('one section opened back to its pages, the rest as it was', () => {
  it('the bars of its pages stand between them and the cards, as in the whole file', () => {
    const v = draw([{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [4, 5] }] }], { level: 'takeaway', opened: [nodeId('b')] });
    const [{ bar, d }] = citeLines(v);
    const page = v.page(4);
    expect(bar.x - (page.x + page.w)).toBe(12);
    expect(d).toBe(`M ${bar.x + 4} ${v.card('b').y + 25} H ${v.card('b').x}`);
  });

  const tree: Section[] = [{ title: 'A', kids: [{ title: 'a', kids: [{ title: 'x', pages: [1, 2] }, { title: 'y', pages: [2, 3] }] }, { title: 'b', pages: [5, 5] }] }, { title: 'B', pages: [6, 6] }];

  it('under its sentence stand the pages it is about and the cards beside them', () => {
    const v = draw(tree, { level: 'takeaway', opened: [nodeId('a')] });
    expect(v.ids).toEqual([
      `heading:${nodeId('A')}`, `gist:${nodeId('a')}`, 'page:src:1', cardId('x'), 'page:src:2', cardId('y'), 'page:src:3',
      `gist:${nodeId('b')}`, `heading:${nodeId('B')}`, `gist:${nodeId('B')}`,
    ]);
    expect(v.page(1).y).toBe(v.at(`gist:${nodeId('a')}`).y + 100 + 12);
    expect(v.at(`gist:${nodeId('b')}`).y).toBeGreaterThanOrEqual(v.page(3).y + 480 + 12);
    expect(v.cites!.map((c) => [c.cardId, c.top])).toEqual([[cardId('x'), v.page(1).y], [cardId('y'), v.page(2).y]]);
  });

  it('is wider than the column but has the same middle, so nothing around it moves sideways', () => {
    const closed = draw(tree, { level: 'takeaway' });
    const v = draw(tree, { level: 'takeaway', opened: [nodeId('a')] });
    expect([v.page(1).x, v.card('x').x + v.card('x').w]).toEqual([-174, 814]);
    expect(v.bounds.x + v.bounds.w / 2).toBe(closed.bounds.x + closed.bounds.w / 2);
    const wide = draw(tree, { level: 'takeaway', opened: [nodeId('a')], compare: true });
    expect([wide.page(1).x, wide.card('x').x + wide.card('x').w]).toEqual([-266, 906]); // with the Chinese of the pages
  });

  it('in the table of contents the pages stand in the place of the names under it', () => {
    const v = draw(tree, { level: 'topic', opened: [nodeId('a')] });
    expect(v.ids).toEqual([
      `heading:${nodeId('A')}`, `label:${nodeId('a')}`, 'page:src:1', cardId('x'), 'page:src:2', cardId('y'), 'page:src:3', `label:${nodeId('b')}`, `heading:${nodeId('B')}`,
    ]);
    const chapter = draw(tree, { level: 'topic', opened: [nodeId('B')] });
    expect(chapter.ids.slice(-3)).toEqual([`heading:${nodeId('B')}`, 'page:src:6', cardId('B')]);
  });

  it('two open sections that share a page each show it', () => {
    const v = draw([{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [2, 3] }] }], { level: 'takeaway', opened: [nodeId('a'), nodeId('b')] });
    const pages = v.items.flatMap((i) => (i.kind === 'page' ? [i.page] : []));
    expect(pages).toEqual([1, 2, 2, 3]);
    expect(new Set(v.ids).size).toBe(v.ids.length);
  });

  it('what the user added stands under its card again', () => {
    const v = draw(tree, { level: 'takeaway', opened: [nodeId('b')], extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('b') })] });
    expect(v.at('note')).toMatchObject({ kind: 'extra', parent: cardId('b') });
  });

  it('without pages, its original words', () => {
    const v = draw([{ title: 'A', text: ['一'] }], { kind: 'arxiv', pageCount: null, level: 'takeaway', opened: [nodeId('A')] });
    expect(v.ids).toEqual([`heading:${nodeId('A')}`, `gist:${nodeId('A')}`, `text:${cardId('A')}`, cardId('A')]);
  });
});
