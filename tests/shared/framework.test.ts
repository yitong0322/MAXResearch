import { describe, expect, it } from 'vitest';
import { createBox, createEdge } from '../../src/shared/factories';
import { addCard, addLinks, addSection, dissolveSection, move, moveCard, moveSection, putOnPage, removeBoxes, removeSection, rename, renameCard, renameSection, spotAt, spotForPage, type Spot, type Where } from '../../src/shared/framework';
import { cardsOf, outlineOf, sectionsOf } from '../../src/shared/outline';
import type { ExtraBox, FoldBox, Quote, WorkspaceSnapshot } from '../../src/shared/types';
import { cardId, emptyStage, figureId, makePaper, nodeId, shape, type Section } from '../helpers/paper';

const leaf = (title: string, page?: number): Section => ({ title, pages: [page ?? 1, page ?? 1] });
/** Two stages: A(a b) B(c) */
const two = () => makePaper({ tree: [{ title: 'A', kids: [leaf('a', 1), leaf('b', 2)] }, { title: 'B', kids: [leaf('c', 3)] }] });
/** In one stage a section with a card of its own, before those of the sections in it. */
const own = () => makePaper({ tree: [{ title: 'S', kids: [{ title: 'A', pages: [1, 1], kids: [leaf('a', 2), leaf('b', 3)] }, { title: 'B', kids: [leaf('c', 4)] }] }] });
/** A stage with a card that is in no section. */
const bare = () => makePaper({ tree: [{ title: 'S', pages: [2, 3] }, { title: 'T', kids: [leaf('a', 9)] }] });
const spot = (parent: string, before: string | null = null): Spot => ({ parentId: nodeId(parent), beforeId: before && nodeId(before) });
const newCard = (title: string, payload: Partial<FoldBox['payload']> = {}) => createBox({ type: 'fold', workspaceId: 'ws_paper', id: cardId(title), payload: { title, ...payload } });
const within = (s: WorkspaceSnapshot, more: FoldBox): WorkspaceSnapshot => ({ ...s, boxes: [...s.boxes, more] });

describe('a section moved', () => {
  it.each<[string, Spot, string]>([
    ['a', spot('B'), 'A(b) B(c a)'],
    ['a', spot('B', 'c'), 'A(b) B(a c)'],
    ['a', spot('A'), 'A(b a) B(c)'],
    ['b', spot('A', 'a'), 'A(b a) B(c)'],
    ['c', spot('A', 'b'), 'A(a c b) B∅'],
    ['a', spot('c'), 'A(b) B(c[c](a))'], // what was a card has others in it now, after its own card
  ])('%s to %o: %s', (what, to, then) => {
    expect(shape(moveSection(two(), nodeId(what), to))).toBe(then);
  });

  it('takes all that is in it along, into another section or out of one', () => {
    expect(shape(moveSection(own(), nodeId('B'), spot('A', 'b')))).toBe('S(A[A](a B(c) b))');
    expect(shape(moveSection(own(), nodeId('a'), spot('S', 'B')))).toBe('S(A[A](b) a B(c))');
    expect(shape(moveSection(own(), nodeId('B'), spot('S', 'A')))).toBe('S(B(c) A[A](a b))');
  });

  it.each<[string, Spot]>([
    ['a', spot('A', 'b')],
    ['b', spot('A')],
    ['a', spot('A', 'a')],
    ['a', spot('gone')],
    ['gone', spot('A')],
  ])('%s to %o changes nothing', (what, to) => {
    const s = two();
    expect(moveSection(s, nodeId(what), to)).toBe(s);
  });

  it('does not go into itself', () => {
    const s = own();
    expect([moveSection(s, nodeId('A'), spot('A')), moveSection(s, nodeId('A'), spot('b'))]).toEqual([s, s]);
  });

  it('a stage stays where it is', () => {
    const s = two();
    for (const to of [spot('A'), spot('A', 'b'), spot('a')]) expect(moveSection(s, nodeId('B'), to)).toBe(s);
  });

  it('to a stage that the paper says nothing about: that has something in it now, and the section its colour', () => {
    const s = moveSection(two(), nodeId('a'), { parentId: emptyStage('limitations'), beforeId: null });
    expect(shape(s)).toBe('A(b) B(c) 局限性与边界(a)');
    expect(outlineOf(s).chapters[4].kids[0].color).toBe('orange');
  });

  it('comes last where the one it was put before is gone', () => {
    expect(shape(moveSection(two(), nodeId('a'), spot('B', 'gone')))).toBe('A(b) B(c a)');
  });

  it('stands right also among sections that were stored with the same number', () => {
    const s = two();
    s.treeNodes.forEach((n) => (n.order = 0));
    expect(shape(moveSection(s, nodeId('c'), spot('A', 'b')))).toBe('A(a c b) B∅');
  });

  it('before the card of the section itself: that card gets a section too', () => {
    const before = { parentId: nodeId('A'), beforeId: cardId('A') };
    expect(shape(own())).toBe('S(A[A](a b) B(c))');
    expect(shape(moveSection(own(), nodeId('b'), before))).toBe('S(A(b A a) B(c))');
    expect(shape(moveSection(own(), nodeId('c'), before))).toBe('S(A(c A a b) B∅)');
    expect(shape(moveSection(bare(), nodeId('a'), { parentId: nodeId('S'), beforeId: cardId('S') }))).toBe('S(a S) T∅');
  });
});

describe('a card moved', () => {
  it('goes with its section, when it is all there is of it', () => {
    expect(shape(moveCard(two(), cardId('a'), spot('B')))).toBe('A(b) B(c a)');
    expect(moveCard(two(), cardId('a'), spot('B')).treeNodes).toHaveLength(5);
  });

  it('out of a section that has others in it: gets a section of its own', () => {
    expect(shape(moveCard(own(), cardId('A'), spot('B')))).toBe('S(A(a b) B(c A))');
    expect(shape(moveCard(own(), cardId('A'), spot('A')))).toBe('S(A(a b A) B(c))');
    expect(shape(moveCard(own(), cardId('A'), spot('S', 'A')))).toBe('S(A A(a b) B(c))');
  });

  it('out of a stage: the stage is not nothing but its card, and stays', () => {
    expect(shape(bare())).toBe('S[S] T(a)');
    expect(shape(moveCard(bare(), cardId('S'), spot('T')))).toBe('S∅ T(a S)');
  });

  it('of several in one section: alone', () => {
    const s = within(two(), { ...newCard('x', { sourceId: 'src', pages: [9, 9] }), treeNodeId: nodeId('a') });
    expect(shape(s)).toBe('A(a[a x] b) B(c)');
    expect(shape(moveCard(s, cardId('x'), spot('B')))).toBe('A(a b) B(c x)');
  });

  it('from outside the argument into it', () => {
    const s = within(two(), newCard('x'));
    expect(shape(s)).toBe('A(a b) B(c) ~x');
    expect(shape(moveCard(s, cardId('x'), spot('A', 'b')))).toBe('A(a x b) B(c)');
  });

  it('that is not there, or stands there already, goes nowhere', () => {
    const s = own();
    expect(moveCard(s, cardId('x'), spot('A'))).toBe(s);
    for (const before of [cardId('A'), nodeId('a')]) expect(moveCard(s, cardId('A'), { parentId: nodeId('A'), beforeId: before })).toBe(s);
    expect(moveCard(s, cardId('b'), spot('A'))).toBe(s);
  });
});

describe('a place pointed at: in a section, or right beside a section or a card', () => {
  const [node, card] = [nodeId, cardId];
  const at = (s: WorkspaceSnapshot, side: Where['side'], id: string) => spotAt(s, { side, id });

  it('in one is last in it, and beside one is beside it whichever stand there', () => {
    const s = own();
    expect([at(s, 'in', node('S')), at(s, 'in', node('A'))]).toEqual([spot('S'), spot('A')]);
    expect([at(s, 'before', node('a')), at(s, 'after', node('a')), at(s, 'after', node('b'))]).toEqual([spot('A', 'a'), spot('A', 'b'), spot('A')]);
    expect([at(s, 'before', node('B')), at(s, 'after', node('A')), at(s, 'after', node('B'))]).toEqual([spot('S', 'B'), spot('S', 'B'), spot('S')]);
  });

  it('a stage, also one that is empty: in it there is room, beside it there is none', () => {
    const empty = emptyStage('method');
    expect([at(two(), 'in', node('A')), at(two(), 'in', empty)]).toEqual([spot('A'), { parentId: empty, beforeId: null }]);
    expect([at(two(), 'before', node('A')), at(two(), 'after', node('A')), at(two(), 'before', empty), at(two(), 'after', empty)]).toEqual([null, null, null, null]);
  });

  it('a card that is its section: beside that, or in it', () => {
    const s = two();
    expect([at(s, 'before', card('a')), at(s, 'after', card('a')), at(s, 'in', card('a'))]).toEqual([spot('A', 'a'), spot('A', 'b'), spot('a')]);
  });

  it('the own card of a section with others in it, or of a stage: in that, before or after the card', () => {
    expect([at(own(), 'before', card('A')), at(own(), 'after', card('A'))]).toEqual([{ parentId: node('A'), beforeId: card('A') }, spot('A', 'a')]);
    expect([at(bare(), 'before', card('S')), at(bare(), 'after', card('S'))]).toEqual([{ parentId: node('S'), beforeId: card('S') }, spot('S')]);
  });

  it('one of several cards: between them in their section, else beside it', () => {
    const several = makePaper({ tree: [{ title: 'A', kids: [leaf('S', 1), leaf('T', 9)] }] });
    const s = within(several, createBox({ type: 'fold', workspaceId: 'ws_paper', id: cardId('x'), treeNodeId: node('S'), payload: { title: 'x', sourceId: 'src', pages: [2, 2] } }));
    expect([at(s, 'before', card('S')), at(s, 'after', card('S')), at(s, 'before', card('x')), at(s, 'after', card('x'))]).toEqual([
      spot('A', 'S'), { parentId: node('S'), beforeId: card('x') }, { parentId: node('S'), beforeId: card('x') }, spot('A', 'T'),
    ]);
  });

  it('there is none beside or in a card outside the argument, nor where nothing is any more', () => {
    const s = within(two(), newCard('lost'));
    expect((['before', 'after', 'in'] as const).map((side) => at(s, side, card('lost')))).toEqual([null, null, null]);
    expect([at(two(), 'in', node('gone')), at(two(), 'after', card('gone'))]).toEqual([null, null]);
  });

  it('what is moved or renamed there can be a section or a card', () => {
    expect(shape(move(own(), node('B'), spot('A')))).toBe('S(A[A](a b B(c)))');
    expect(shape(move(two(), card('a'), spot('B')))).toBe('A(b) B(c a)');
    expect(shape(rename(two(), node('A'), 'Z'))).toBe('Z(a b) B(c)');
    expect(shape(rename(two(), card('a'), 'z'))).toBe('A(z b) B(c)');
  });
});

describe('something new', () => {
  it('a card has a section of its name', () => {
    expect(shape(addCard(two(), newCard('x'), spot('A', 'b')))).toBe('A(a x b) B(c)');
    expect(shape(addCard(own(), newCard('x'), { parentId: nodeId('A'), beforeId: cardId('A') }))).toBe('S(A(x A a b) B(c))');
  });

  it('a section is empty; in what was a card it comes after that', () => {
    expect(shape(addSection(two(), { id: 'n', title: '新的一节' }, spot('B', 'c')))).toBe('A(a b) B(新的一节∅ c)');
    expect(shape(addSection(two(), { id: 'n', title: 'n' }, spot('c')))).toBe('A(a b) B(c[c](n∅))');
  });

  it('in a stage nothing was ever in, also of a paper that was not analysed', () => {
    const paper = makePaper({ tree: [] });
    const s = addSection(paper, { id: 'n', title: 'n' }, { parentId: emptyStage('claims'), beforeId: null });
    expect(shape(addCard(s, newCard('x'), { parentId: emptyStage('problem'), beforeId: null }))).toBe('研究问题与动机(x) 核心主张与贡献(n∅)');
  });

  it('without a place: a card stands outside the argument, where its place is gone nothing happens', () => {
    expect(shape(addCard(two(), newCard('x'), null))).toBe('A(a b) B(c) ~x');
    const s = two();
    expect([addCard(s, newCard('x'), spot('gone')), addSection(s, { id: 'n', title: 'n' }, spot('gone'))]).toEqual([s, s]);
  });
});

describe('another name', () => {
  const titles = (s: WorkspaceSnapshot, t: string) => [s.treeNodes.find((n) => n.id === nodeId(t))!.title, (s.boxes.find((b) => b.id === cardId(t)) as FoldBox).payload.title];

  it('a section that is a card, and the card, are called the same', () => {
    expect(titles(renameSection(two(), nodeId('a'), ' 新名字 '), 'a')).toEqual(['新名字', '新名字']);
    expect(titles(renameCard(two(), cardId('a'), '新名字'), 'a')).toEqual(['新名字', '新名字']);
    const s = two();
    s.treeNodes.find((n) => n.id === nodeId('a'))!.title = '从前就不一样';
    expect(titles(renameCard(s, cardId('a'), '新名字'), 'a')).toEqual(['新名字', '新名字']);
  });

  it('a section with others in it, or a stage, takes its card along only when they were called the same', () => {
    expect(titles(renameSection(own(), nodeId('A'), '新'), 'A')).toEqual(['新', '新']);
    expect(titles(renameCard(own(), cardId('A'), '新'), 'A')).toEqual(['新', '新']);
    const s = renameCard(own(), cardId('A'), '新');
    (s.boxes.find((b) => b.id === cardId('A')) as FoldBox).payload.title = '开头';
    expect(titles(renameSection(s, nodeId('A'), '又新'), 'A')).toEqual(['又新', '开头']);
    expect(titles(renameCard(s, cardId('A'), '序'), 'A')).toEqual(['新', '序']);
    const stage = bare();
    (stage.boxes.find((b) => b.id === cardId('S')) as FoldBox).payload.title = '开头';
    expect(titles(renameCard(stage, cardId('S'), '序'), 'S')).toEqual(['S', '序']);
  });

  it('a stage has its own, also while nothing is in it', () => {
    expect(shape(renameSection(two(), nodeId('A'), '动机'))).toBe('动机(a b) B(c)');
    expect(shape(renameSection(two(), emptyStage('limitations'), '没说的'))).toBe('A(a b) B(c) 没说的∅');
  });

  it('none at all, or the one it has: nothing changes', () => {
    const s = two();
    for (const name of ['', '  ', 'a']) {
      expect(renameSection(s, nodeId('a'), name)).toBe(s);
      expect(renameCard(s, cardId('a'), name)).toBe(s);
    }
    expect(renameSection(s, 'gone', 'x')).toBe(s);
    expect(renameSection(s, emptyStage('limitations'), ' ')).toBe(s);
  });
});

describe('taken away', () => {
  /** S(A(a b) B(c)) with a line a → b, b → c and a note, a question and a note for page 2. */
  const full = () => {
    const at = (homeId: string) => ({ workspaceId: 'ws_paper', homeId });
    return makePaper({
      tree: [{ title: 'S', kids: [{ title: 'A', kids: [leaf('a', 1), leaf('b', 2)] }, { title: 'B', kids: [leaf('c', 3)] }] }],
      links: [['a', 'b', 'custom'], ['b', 'c', 'custom']],
      extras: () => [
        createBox({ type: 'note', id: 'note', ...at(cardId('b')) }),
        createBox({ type: 'qa', id: 'qa', ...at(cardId('b')) }),
        createBox({ type: 'note', id: 'beside', workspaceId: 'ws_paper', page: { sourceId: 'src', page: 2, y: 0.5 } }),
      ],
    });
  };
  const placeOf = (s: WorkspaceSnapshot, id: string) => {
    const { homeId, page } = s.boxes.find((b) => b.id === id) as ExtraBox;
    return homeId ?? (page ? [page.page, page.y] : null);
  };

  it('a section that is a card, or the card: both go, with the lines of the card', () => {
    for (const s of [removeSection(full(), nodeId('a')), removeBoxes(full(), [cardId('a')])]) {
      expect(shape(s)).toBe('S(A(b) B(c))');
      expect(s.edges.map((e) => e.id)).toEqual(['edge 1']);
    }
  });

  it('a section with all in it', () => {
    const s = removeSection(full(), nodeId('A'));
    expect(shape(s)).toBe('S(B(c))');
    expect(s.edges).toEqual([]);
  });

  it('a stage stays, whatever goes out of it', () => {
    const s = full();
    expect([removeSection(s, nodeId('S')), dissolveSection(s, nodeId('S')), removeSection(s, emptyStage('method'))]).toEqual([s, s, s]);
    expect(shape(removeSection(removeSection(s, nodeId('A')), nodeId('B')))).toBe('S∅');
    expect(shape(removeBoxes(bare(), [cardId('S')]))).toBe('S∅ T(a)');
  });

  it('what the user wrote to a card stays, beside the page the card began on', () => {
    for (const s of [removeSection(full(), nodeId('A')), removeBoxes(full(), [cardId('b')])]) {
      expect(['note', 'qa', 'beside'].map((id) => placeOf(s, id))).toEqual([[2, 0], [2, 0], [2, 0.5]]);
    }
  });

  it('and without pages with the card before it, or else the one after it', () => {
    const s = makePaper({ pageCount: null, tree: [{ title: 'S', kids: [{ title: 'a', text: ['One.'] }, { title: 'b', text: ['Two.'] }, { title: 'c', text: ['Three.'] }] }], extras: (workspaceId) => [createBox({ type: 'note', id: 'note', workspaceId, homeId: cardId('b') })] });
    expect(placeOf(removeBoxes(s, [cardId('b')]), 'note')).toBe(cardId('a'));
    expect(placeOf(removeBoxes(s, [cardId('a'), cardId('b')]), 'note')).toBe(cardId('c'));
    expect(placeOf(removeBoxes(s, [cardId('a'), cardId('b'), cardId('c')]), 'note')).toBeNull();
  });

  it('a figure stays on the page the paper has it on, and one whose page is not known goes to the card before', () => {
    const s = makePaper({ tree: [{ title: 'S', kids: [leaf('a', 1), leaf('b', 2)] }], figures: [{ label: 'Fig. 1', page: 2, home: 'b' }, { label: 'Fig. 2', page: null, home: 'b' }] });
    const without = removeBoxes(s, [cardId('b')]);
    expect([figureId('Fig. 1'), figureId('Fig. 2')].map((id) => placeOf(without, id))).toEqual([null, cardId('a')]);
    expect(outlineOf(without).loose.extras).toEqual([]);
  });

  it('what was asked about a figure or a cited paper goes to the card that stood with, or beside the page of that', () => {
    const s = makePaper({
      tree: [{ title: 'S', kids: [leaf('a', 1), leaf('b', 2)] }],
      figures: [{ label: 'Fig. 1', page: 5, home: 'b' }, { label: 'Fig. 2', page: 5 }],
      extras: (workspaceId) => [
        createBox({ type: 'citation', id: 'cited', workspaceId, homeId: cardId('b') }),
        ...[['q1', figureId('Fig. 1')], ['q2', figureId('Fig. 2')], ['q3', 'cited']].map(([id, homeId]) => createBox({ type: 'qa', id, workspaceId, homeId })),
      ],
    });
    const without = removeBoxes(s, [figureId('Fig. 1'), figureId('Fig. 2'), 'cited']);
    expect(['q1', 'q2', 'q3'].map((id) => placeOf(without, id))).toEqual([cardId('b'), [5, 0], cardId('b')]);
    expect(placeOf(removeBoxes(s, ['cited', cardId('b')]), 'q3')).toEqual([2, 0]);
  });

  it('blocks that stand with each other in a circle leave nothing behind that cannot be found', () => {
    const s = makePaper({ tree: [{ title: 'S', kids: [leaf('a', 1)] }], extras: (workspaceId) => [['x', 'y'], ['y', 'x'], ['q', 'x']].map(([id, homeId]) => createBox({ type: 'qa', id, workspaceId, homeId })) });
    expect(placeOf(removeBoxes(s, ['x', 'y']), 'q')).toBeNull();
  });

  it('a block goes alone, also together with the card it is of', () => {
    expect(removeBoxes(full(), ['note']).boxes.map((b) => b.id)).not.toContain('note');
    expect(shape(removeBoxes(full(), ['note']))).toBe('S(A(a b) B(c))');
    expect(removeBoxes(full(), ['note', cardId('b')]).boxes.map((b) => b.id)).toEqual([cardId('a'), cardId('c'), 'qa', 'beside']);
  });

  it('a card: what is highlighted in its own words goes with it, what is highlighted on the page stays', () => {
    const s = full();
    const highlight = (id: string, quote: Quote) => createBox({ type: 'highlight', workspaceId: 'ws_paper', id, payload: { quote } });
    s.boxes.push(
      highlight('in it', { text: 'T', boxId: cardId('b'), ranges: [{ paragraphIndex: 0, start: 0, end: 1 }] }),
      highlight('in another', { text: 'T', boxId: cardId('a'), ranges: [{ paragraphIndex: 0, start: 0, end: 1 }] }),
      highlight('on the page', { text: 'The words of b', sourceId: 'src', page: 2, rects: [] }),
    );
    for (const left of [removeBoxes(s, [cardId('b')]), removeSection(s, nodeId('b'))]) {
      expect(left.boxes.filter((b) => b.type === 'highlight').map((b) => b.id)).toEqual(['in another', 'on the page']);
    }
    expect(removeBoxes(s, ['on the page']).boxes.filter((b) => b.type === 'highlight').map((b) => b.id)).toEqual(['in it', 'in another']);
  });

  it('the card of a section with others in it, or one of several: the section stays', () => {
    expect(shape(removeBoxes(own(), [cardId('A')]))).toBe('S(A(a b) B(c))');
    const s = within(two(), { ...newCard('x'), treeNodeId: nodeId('a') });
    expect(shape(removeBoxes(s, [cardId('x')]))).toBe('A(a b) B(c)');
    expect(shape(removeBoxes(s, [cardId('a'), cardId('x')]))).toBe('A(b) B(c)');
  });

  it('a section that has become empty, or always was, stays until it is taken away itself', () => {
    expect(shape(removeBoxes(full(), [cardId('c')]))).toBe('S(A(a b) B∅)');
    expect(shape(removeSection(removeBoxes(full(), [cardId('c')]), nodeId('B')))).toBe('S(A(a b))');
  });

  it('only this level: what is in it moves up to where it was, its own card first', () => {
    expect(shape(dissolveSection(full(), nodeId('A')))).toBe('S(a b B(c))');
    expect(shape(dissolveSection(own(), nodeId('A')))).toBe('S(A a b B(c))');
    expect(shape(dissolveSection(moveSection(full(), nodeId('B'), spot('A', 'b')), nodeId('B')))).toBe('S(A(a c b))');
  });

  it('what is not there: nothing changes', () => {
    const s = two();
    expect(removeBoxes(s, ['gone'])).toBe(s);
    expect(removeSection(s, 'gone')).toBe(s);
    expect(dissolveSection(s, 'gone')).toBe(s);
  });
});

describe('a card of one’s own for a page', () => {
  const paper = () => makePaper({ tree: [{ title: 'S', kids: [{ title: 'A', pages: [2, 3], kids: [{ title: 'a', pages: [4, 6] }, { title: 'b', pages: [7, 8] }] }, { title: 'B', kids: [{ title: 'c', pages: [9, 12] }] }] }] });
  const put = (s: WorkspaceSnapshot, title: string, page: number) => addCard(s, newCard(title, { sourceId: 'src', pages: [page, page] }), spotForPage(s, 'src', page));

  it('comes after the card about that page', () => {
    expect(shape(put(paper(), 'x', 5))).toBe('S(A[A](a x b) B(c))');
    expect(shape(put(paper(), 'x', 12))).toBe('S(A[A](a b) B(c x))');
    expect(shape(put(paper(), 'x', 15))).toBe('S(A[A](a b) B(c x))'); // no card says anything about it: after the last one before it
  });

  it('after the card of a section with others in it, or of a stage: before those', () => {
    expect(shape(put(paper(), 'x', 2))).toBe('S(A[A](x a b) B(c))');
    expect(shape(put(bare(), 'x', 2))).toBe('S[S](x) T(a)');
  });

  it('before the first card, when its page is', () => {
    const s = makePaper({ tree: [{ title: 'A', kids: [{ title: 'a', pages: [3, 4] }] }, { title: 'B', kids: [{ title: 'b', pages: [5, 5] }] }] });
    expect(shape(put(s, 'x', 1))).toBe('A(x a) B(b)');
    for (const [p, q] of [[1, 2], [2, 1]]) expect(shape(put(put(s, `p${p}`, p), `p${q}`, q))).toBe('A(p1 p2 a) B(b)');
  });

  it('several stand in the order of their pages, whichever was made first', () => {
    const order = (pages: number[]) => shape(pages.reduce((s, p) => put(s, `p${p}`, p), paper()));
    for (const pages of [[4, 5, 6], [6, 5, 4], [5, 4, 6]]) expect(order(pages)).toBe('S(A[A](a p4 p5 p6 b) B(c))');
    expect(shape(put(put(paper(), 'x', 5), 'y', 5))).toBe('S(A[A](a x y b) B(c))');
  });

  it('beside a section of several cards when it comes before or after all of them, else between them', () => {
    const several = () => within(
      makePaper({ tree: [{ title: 'A', kids: [{ title: 'a', pages: [4, 5] }] }, { title: 'B', kids: [{ title: 'b', pages: [9, 9] }] }] }),
      { ...newCard('y', { sourceId: 'src', paragraphs: [{ sourceParagraphIndex: 50, kind: 'text', text: '', pageNumber: 7, sentences: [] }] }), treeNodeId: nodeId('a') },
    );
    expect(shape(several())).toBe('A(a[a y]) B(b)');
    expect(shape(put(several(), 'x', 3))).toBe('A(x a[a y]) B(b)');
    expect(shape(put(several(), 'x', 8))).toBe('A(a[a y] x) B(b)');
    expect(shape(put(several(), 'x', 5))).toBe('A(a[a](x y)) B(b)');
  });

  it('of a paper that was not analysed stands outside the argument, in the order of the pages, until it is carried in', () => {
    const s = put(put(makePaper({ tree: [] }), 'late', 7), 'early', 3);
    expect(shape(s)).toBe('~early ~late');
    expect(shape(moveCard(s, cardId('late'), { parentId: emptyStage('method'), beforeId: null }))).toBe('方法架构与推导(late) ~early');
  });

  it('put to another page goes there in the argument, too', () => {
    const s = putOnPage(put(paper(), 'x', 5), cardId('x'), 'src', 10);
    expect(shape(s)).toBe('S(A[A](a b) B(c x))');
    expect(cardsOf(outlineOf(s)).find((c) => c.box.id === cardId('x'))!.pages).toEqual([10, 10]);
    expect(sectionsOf(outlineOf(s)).slice(0, 7).map((n) => n.title)).toEqual(['S', 'A', 'a', 'b', 'B', 'c', 'x']);
  });

  it('that has become a section with others in it, or one of several, stays where it is', () => {
    const made = put(paper(), 'x', 5);
    const inner = moveSection(made, nodeId('b'), { parentId: (made.boxes.find((b) => b.id === cardId('x')) as FoldBox).treeNodeId!, beforeId: null });
    expect(shape(inner)).toBe('S(A[A](a x[x](b)) B(c))');
    expect(shape(putOnPage(inner, cardId('x'), 'src', 10))).toBe('S(A[A](a x[x](b)) B(c))');
    const s = within(paper(), { ...newCard('x', { sourceId: 'src', pages: [5, 5] }), treeNodeId: nodeId('a') });
    expect(shape(putOnPage(s, cardId('x'), 'src', 10))).toBe('S(A[A](a[a x] b) B(c))');
  });

  it('a card of the paper has its pages from the paper', () => {
    const s = paper();
    expect(putOnPage(s, cardId('a'), 'src', 10)).toBe(s);
    expect(putOnPage(s, 'gone', 'src', 10)).toBe(s);
  });
});

describe('links found by the model', () => {
  const link = (a: string, b: string, workspaceId = 'ws_paper') => createEdge({ workspaceId, id: `${a}-${b}`, sourceBoxId: cardId(a), targetBoxId: cardId(b), relationType: 'supports_claim' });
  const ids = (s: WorkspaceSnapshot) => s.edges.map((e) => e.id);

  it('come after those that are there; two cards that have one, either way round, keep it', () => {
    const s = { ...two(), edges: [link('b', 'a')] };
    expect(ids(addLinks(s, [link('a', 'b'), link('b', 'c'), link('c', 'b'), link('c', 'a')]))).toEqual(['b-a', 'b-c', 'c-a']);
  });

  it('are between two cards that are there, of this document: not to a card that is gone, to itself, to a figure or a note', () => {
    const figure = makePaper({ tree: [], figures: [{ label: 'Fig. 1', page: 1 }] }).boxes[0];
    const note = createBox({ type: 'note', workspaceId: 'ws_paper', id: cardId('note'), homeId: cardId('a') });
    const s = { ...two(), boxes: [...two().boxes, { ...figure, id: cardId('figure') }, note] };
    expect(addLinks(s, [link('a', 'gone'), link('a', 'a'), link('a', 'figure'), link('figure', 'a'), link('a', 'note'), link('a', 'b', 'ws_other')])).toBe(s);
  });
});
