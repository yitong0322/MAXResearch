import { describe, expect, it } from 'vitest';
import { createBox } from '../../src/shared/factories';
import { FILTER_KINDS, branchOf, cardOnPage, cardsOf, filterOutline, marksOf, outlineOf, shownBoxes, type FilterKind, type Mark, type OutlineNode } from '../../src/shared/outline';
import { ARGUMENT_STAGES } from '../../src/shared/types';
import type { CanvasBox, ColorFamily, PageQuote, Quote } from '../../src/shared/types';
import { cardId, emptyStage, figureId, makePaper, nodeId, type PaperInput, type Section } from '../helpers/paper';

const ws = 'ws_paper';
const names = (nodes: OutlineNode[]): unknown[] => nodes.map((n) => (n.kids.length ? [n.title, names(n.kids)] : n.title));
const outline = (tree: Section[], more: Partial<PaperInput> = {}) => outlineOf(makePaper({ tree, ...more }));
const onPage = (page: number, more: Partial<PageQuote> = {}): Quote => ({ text: 'what no card says', sourceId: 'src', page, rects: [], ...more });
const highlight = (id: string, quote: Quote, color: ColorFamily = 'yellow') => createBox({ type: 'highlight', workspaceId: ws, id, payload: { quote, color } });

describe('the chapters of a paper', () => {
  it('are the five stages of its argument, in their order, each in its own colour, which everything in them shares', () => {
    const o = outline([
      { title: '实验', stage: 'evidence', kids: [{ title: '主要结果', pages: [7, 9] }] },
      { title: '方法', stage: 'method', kids: [{ title: '架构', kids: [{ title: 'Slow Policy', pages: [5, 6] }] }] },
    ]);
    expect(names(o.chapters)).toEqual(['研究问题与动机', '核心主张与贡献', ['方法', [['架构', ['Slow Policy']]]], ['实验', ['主要结果']], '局限性与边界']);
    expect(o.chapters.map((c) => [c.color, c.depth, c.chapter])).toEqual([['purple', 0, 0], ['blue', 0, 1], ['teal', 0, 2], ['green', 0, 3], ['orange', 0, 4]]);
    expect(o.chapters[2].kids[0].kids[0]).toMatchObject({ color: 'teal', depth: 2, chapter: 2 });
  });

  it('are all there as soon as there is a paper, also one nothing is known of yet; without a paper there are none', () => {
    expect(outline([]).chapters.map((c) => [c.id, c.cards, c.kids, c.pages])).toEqual(ARGUMENT_STAGES.map((stage) => [emptyStage(stage), [], [], null]));
    expect(outlineOf({ ...makePaper({ tree: [] }), sources: [] }).chapters).toEqual([]);
  });

  it('are called by their stage when they have no title of their own; a section without one stays without', () => {
    const s = makePaper({ tree: [{ title: '', stage: 'evidence', kids: [{ title: 'a', pages: [1, 1] }] }] });
    s.treeNodes = s.treeNodes.map((n) => ({ ...n, title: '' }));
    const stage = outlineOf(s).chapters[3];
    expect([stage.title, stage.kids[0].title]).toEqual(['实验证据与消融', '']);
  });

  it('is still a stage when it is the only one', () => {
    const o = outline([{ title: '方法', stage: 'method', kids: [{ title: 'a', pages: [1, 1] }, { title: 'b', pages: [2, 2] }] }]);
    expect(names([o.chapters[2]])).toEqual([['方法', ['a', 'b']]]);
  });

  it('say what they are about in their own sentence, when they have one', () => {
    const o = outline([{ title: '动机', takeaway: '整节的一句话。', kids: [{ title: 'a', pages: [1, 1] }] }]);
    expect([o.chapters[0].takeaway, o.chapters[0].kids[0].takeaway]).toEqual(['整节的一句话。', null]);
  });
});

describe('pages', () => {
  it('of a card are those of its text, of a section those of everything in it', () => {
    const o = outline([{ title: 'A', kids: [{ title: 'a', pages: [3, 5] }, { title: 'b', kids: [{ title: 'c', pages: [6, 9] }] }] }]);
    expect(o.chapters[0].pages).toEqual([3, 9]);
    expect(o.chapters[0].kids.map((k) => k.pages)).toEqual([[3, 5], [6, 9]]);
    expect(cardsOf(o).map((c) => c.pages)).toEqual([[3, 5], [6, 9]]);
  });

  it('are none where no PDF was stored', () => {
    expect(outline([{ title: 'A', text: ['First.', 'Second.'] }], { pageCount: null }).chapters[0].pages).toBeNull();
  });

  it('each have the card that says the most about them: the one with the fewest others, or else the last before', () => {
    const o = outline([{ title: 'A', pages: [2, 6], kids: [{ title: 'a', pages: [4, 4] }] }]);
    expect([1, 2, 4, 9].map((p) => cardOnPage(cardsOf(o), 'src', p)?.box.id)).toEqual([cardId('A'), cardId('A'), cardId('a'), cardId('a')]);
    expect(cardOnPage(cardsOf(o), 'another file', 2)).toBeNull();
  });
});

describe('cards', () => {
  it('of a section come in the order of the paper, its own before those of the sections in it', () => {
    const s = makePaper({ tree: [{ title: 'A', pages: [2, 2], kids: [{ title: 'b', pages: [3, 3] }, { title: 'c', pages: [4, 4] }] }, { title: 'D', pages: [5, 5] }] });
    s.boxes.push(createBox({ type: 'fold', workspaceId: ws, id: 'first', treeNodeId: nodeId('A'), payload: { title: '开头', paragraphs: [{ sourceParagraphIndex: 0, kind: 'text', text: '', pageNumber: 1, sentences: [] }] } }));
    expect(cardsOf(outlineOf(s)).map((c) => c.box.id)).toEqual(['first', cardId('A'), cardId('b'), cardId('c'), cardId('D')]);
  });

  it('that the tree lost are kept at the end', () => {
    const s = makePaper({ tree: [{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [2, 2] }] });
    s.treeNodes = s.treeNodes.filter((n) => n.title !== 'B');
    const o = outlineOf(s);
    expect(o.loose.cards.map((c) => c.box.id)).toEqual([cardId('B')]);
    expect(cardsOf(o).map((c) => c.box.id)).toEqual([cardId('A'), cardId('B')]);
  });

  it('are not lost when sections stand in a circle', () => {
    const s = makePaper({ tree: [{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [2, 2] }, { title: 'C', pages: [3, 3] }] });
    s.treeNodes[1].parentId = nodeId('C');
    s.treeNodes[2].parentId = nodeId('B');
    expect(outlineOf(s).loose.cards.map((c) => c.box.id)).toEqual([cardId('B'), cardId('C')]);
  });
});

describe('what stands with a card', () => {
  const tree: Section[] = [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [3, 4] }];
  const at = (o: ReturnType<typeof outlineOf>, title: string) => cardsOf(o).find((c) => c.box.id === cardId(title))!.extras.map((e) => e.id);
  const qa = (id: string, homeId: string, parent: string | null = null) => createBox({ type: 'qa', workspaceId: ws, id, homeId, payload: { parentQABoxId: parent } });

  it('is what names it: figures first, in the order of the paper, then what the user added', () => {
    const o = outline(tree, {
      figures: [{ label: 'Fig. 2', page: 2, home: 'A' }, { label: 'Fig. 1', page: 1, home: 'A' }, { label: 'Table I', page: null, home: 'A' }],
      extras: () => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('A') }), createBox({ type: 'citation', workspaceId: ws, id: 'cited', homeId: cardId('B') })],
    });
    expect([at(o, 'A'), at(o, 'B')]).toEqual([[figureId('Fig. 1'), figureId('Fig. 2'), figureId('Table I'), 'note'], ['cited']]);
    expect(o.loose.extras).toEqual([]);
  });

  it('a question asked about a question stands right after it', () => {
    const o = outline(tree, { extras: () => [qa('q1', cardId('A')), qa('q2', cardId('A')), qa('q1.1', cardId('A'), 'q1'), qa('q1.1.1', cardId('A'), 'q1.1')] });
    expect(at(o, 'A')).toEqual(['q1', 'q1.1', 'q1.1.1', 'q2']);
  });

  it('what was asked about a figure stands right after the figure, with the card the figure is with', () => {
    const o = outline(tree, { figures: [{ label: 'Fig. 1', page: 1, home: 'B' }, { label: 'Fig. 2', page: 2, home: 'B' }], extras: () => [qa('why', figureId('Fig. 1')), qa('and', figureId('Fig. 1'), 'why')] });
    expect(at(o, 'B')).toEqual([figureId('Fig. 1'), 'why', 'and', figureId('Fig. 2')]);
  });

  it('is kept apart when it belongs to no card, or to one that is gone', () => {
    const o = outline([], { figures: [{ label: 'Fig. 1', page: 1 }], extras: () => [createBox({ type: 'note', workspaceId: ws, id: 'note' }), createBox({ type: 'note', workspaceId: ws, id: 'left', homeId: 'gone' }), qa('why', figureId('Fig. 1'))] });
    expect(o.loose.extras.map((e) => e.id)).toEqual([figureId('Fig. 1'), 'why', 'note', 'left']);
  });
});

describe('what was made for a page', () => {
  const tree: Section[] = [{ title: 'A', pages: [1, 6] }, { title: 'B', pages: [3, 4] }, { title: 'C', pages: [9, 9] }];
  const home = (o: ReturnType<typeof outlineOf>, id: string) => cardsOf(o).find((c) => c.extras.some((e) => e.id === id))?.box.id ?? null;
  const at = (page: number, sourceId = 'src') => ({ sourceId, page, y: 0 });
  const onPage = (page: number, more: { homeId?: string; sourceId?: string } = {}) =>
    home(outline(tree, { extras: () => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: more.homeId, page: at(page, more.sourceId) })] }), 'note');

  it('stands in the argument with the card about that page, the one about the fewest others', () => {
    expect([onPage(2), onPage(4), onPage(9)]).toEqual(['A', 'B', 'C'].map(cardId));
  });

  it('with the card before it where no card is about the page', () => {
    expect(onPage(8)).toBe(cardId('B'));
    expect(onPage(12)).toBe(cardId('C'));
  });

  it('with the card it was put to by hand, as long as that is there', () => {
    expect(onPage(2, { homeId: cardId('C') })).toBe(cardId('C'));
    expect(onPage(2, { homeId: 'gone' })).toBe(cardId('A'));
  });

  it('with none when no card is about that file', () => {
    expect(onPage(2, { sourceId: 'another' })).toBeNull();
  });

  const qa = (id: string, parentQABoxId: string | null, page: number) => createBox({ type: 'qa', workspaceId: ws, id, page: at(page), payload: { parentQABoxId } });

  it('a question asked about a question on a page stands right after it, until it is carried to another page', () => {
    const asked = (page: number) => cardsOf(outline(tree, { extras: () => [qa('q1', null, 1), qa('q2', null, 1), qa('q1.1', 'q1', page)] }))[0].extras.map((e) => e.id);
    expect([asked(1), asked(2)]).toEqual([['q1', 'q1.1', 'q2'], ['q1', 'q2', 'q1.1']]);
  });

  it('several of them stand in the order of the pages, as they do beside those; what is only with the card comes first', () => {
    const note = (id: string, page: number | null, y = 0) => createBox({ type: 'note', workspaceId: ws, id, homeId: page ? null : cardId('A'), page: page ? { sourceId: 'src', page, y } : null });
    const extras = () => [note('low', 2, 0.8), note('high', 2, 0.1), note('of the card', null), note('before', 1, 0.9)];
    expect(cardsOf(outline(tree, { extras, figures: [{ label: 'Fig. 1', page: 2, home: 'A' }] }))[0].extras.map((e) => e.id)).toEqual([figureId('Fig. 1'), 'of the card', 'before', 'high', 'low']);
  });

  it('a figure whose card is gone stands with the card about the page it is on', () => {
    const o = outline(tree, { figures: [{ label: 'Fig. 1', page: 4 }, { label: 'Fig. 2', page: null }] });
    expect(home(o, figureId('Fig. 1'))).toBe(cardId('B'));
    expect(o.loose.extras.map((e) => e.id)).toEqual([figureId('Fig. 2')]);
  });

  it('what was asked about a cited paper goes with it to the card about its page', () => {
    const o = outline(tree, { extras: () => [createBox({ type: 'citation', workspaceId: ws, id: 'cited', page: at(9) }), createBox({ type: 'qa', workspaceId: ws, id: 'why', homeId: 'cited' })] });
    expect([home(o, 'cited'), home(o, 'why')]).toEqual([cardId('C'), cardId('C')]);
  });

  it('a card of the user\'s own is about the pages it was made for', () => {
    const s = makePaper({ tree });
    s.boxes.push(createBox({ type: 'fold', workspaceId: ws, id: 'mine', treeNodeId: nodeId('B'), payload: { title: '我的', sourceId: 'src', pages: [5, 5] } }));
    const o = outlineOf(s);
    expect(cardsOf(o).find((c) => c.box.id === 'mine')!.pages).toEqual([5, 5]);
    expect(o.chapters[1].pages).toEqual([3, 5]);
  });
});

describe('words that are highlighted', () => {
  const tree: Section[] = [{ title: 'A', pages: [1, 3] }, { title: 'B', pages: [4, 5] }];
  const rect = (y: number) => ({ x: 0.1, y, w: 0.2, h: 0.03 });
  const at = (id: string, page: number, y = 0.5, more: Partial<PageQuote> = {}) => highlight(id, onPage(page, { rects: [rect(y)], ...more }));
  const inText = (id: string, boxId: string, paragraphIndex = 0, start = 0) => highlight(id, { text: id, boxId, ranges: [{ paragraphIndex, start, end: start + 1 }] });
  const highlightsOf = (boxes: CanvasBox[], cards = tree, more: Partial<PaperInput> = {}) => {
    const o = outline(cards, { extras: () => boxes, ...more });
    return [...cardsOf(o).map((c) => c.highlights), o.loose.highlights].map((all) => all.map((h) => h.id));
  };

  it('are on their page, and so with the card about that page, from the top down', () => {
    expect(highlightsOf([at('low', 2, 0.8), at('next', 3, 0.1), at('high', 2, 0.2), at('other', 5)])).toEqual([['high', 'low', 'next'], ['other'], []]);
  });

  it('are with the card that has them in its original where several are about the page', () => {
    const both: Section[] = [{ title: 'A', pages: [1, 3] }, { title: 'B', pages: [2, 2] }];
    expect(highlightsOf([at('of A', 2, 0.1, { text: 'words of A' }), at('of B', 2, 0.2, { text: 'words of B' }), at('of none', 2)], both)).toEqual([['of A'], ['of B', 'of none'], []]);
  });

  it('are with the card their figure stands with when they are in its caption', () => {
    const figures = [{ label: 'Fig. 1', page: 2, home: 'B' }];
    expect(highlightsOf([at('h', 2, 0.1, { text: 'caption of Fig. 1' })], tree, { figures })).toEqual([[], ['h'], []]);
  });

  it('in the words of a card itself are with that card', () => {
    expect(highlightsOf([inText('third', cardId('B'), 1, 2), inText('first', cardId('B'), 0, 4), inText('second', cardId('B'), 1, 0)])).toEqual([[], ['first', 'second', 'third'], []]);
  });

  it('in what a block says are with the card it stands with', () => {
    const answer = createBox({ type: 'qa', workspaceId: ws, id: 'answer', homeId: cardId('B') });
    expect(highlightsOf([answer, highlight('h', { text: '答', boxId: 'answer', ranges: [] })])).toEqual([[], ['h'], []]);
  });

  it('are kept where no card is about them', () => {
    const [a, b, loose] = highlightsOf([at('h', 2, 0.5, { sourceId: 'another' }), inText('t', 'gone')]);
    expect([a, b, loose.sort()]).toEqual([[], [], ['h', 't']]);
  });

  it('and a note written to words stands with the card of those words, until it is carried to another page', () => {
    const both: Section[] = [{ title: 'A', pages: [1, 3] }, { title: 'B', pages: [2, 2] }];
    const note = (page: number) => createBox({ type: 'note', workspaceId: ws, id: 'note', page: { sourceId: 'src', page, y: 0 }, payload: { quote: onPage(2, { text: 'words of A' }) } });
    const cardWith = (page: number) => cardsOf(outline(both, { extras: () => [note(page)] })).find((c) => c.extras.length)?.box.id;
    expect([cardWith(2), cardWith(8)]).toEqual([cardId('A'), cardId('B')]);
  });
});

describe('only what has marks', () => {
  const extras = () => [
    highlight('claim', onPage(1), 'yellow'),
    highlight('plain', onPage(2), 'pink'),
    createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('c') }),
    createBox({ type: 'qa', workspaceId: ws, id: 'asked', homeId: figureId('Fig. 1') }),
    createBox({ type: 'note', workspaceId: ws, id: 'on words', homeId: cardId('e'), payload: { quote: onPage(5), colorTheme: 'red' } }),
    createBox({ type: 'note', workspaceId: ws, id: 'on other words', homeId: cardId('f'), payload: { quote: onPage(6), colorTheme: 'orange' } }),
  ];
  const o = outline(
    [
      { title: 'A', kids: [{ title: 'a', pages: [1, 1] }, { title: 'b', pages: [2, 2] }] },
      { title: 'B', kids: [{ title: 'c', pages: [3, 3] }] },
      { title: 'C', kids: [{ title: 'd', pages: [4, 4] }, { title: 'e', pages: [5, 5] }, { title: 'f', pages: [6, 6] }] },
    ],
    { figures: [{ label: 'Fig. 1', page: 4, home: 'd', proves: [['c', 'unverified_assumption'], ['b', 'supports_claim']] }], extras },
  );
  const has = (title: string) => [...marksOf(cardsOf(o).find((c) => c.box.id === cardId(title))!)].sort();

  it('a card has what is in its words, on its pages, beside it and beside its figures; the colour of words says what they mean', () => {
    expect(['a', 'b', 'c', 'd', 'e', 'f'].map(has)).toEqual([['claim'], ['highlight'], ['note', 'unproven'], ['figure', 'qa'], ['annotation', 'critique'], ['annotation', 'highlight']] satisfies Mark[][]);
  });

  it('a card whose claim another one does not really test is only assumed; the one that does not test it is not', () => {
    const linked = outline([{ title: 'A', kids: [{ title: 'a', pages: [1, 1] }, { title: 'b', pages: [2, 2] }] }], { links: [['b', 'a', 'unverified_assumption']] });
    expect(cardsOf(linked).map((c) => [c.box.payload.title, c.unproven])).toEqual([['a', true], ['b', false]]);
  });

  /** Hidden: every kind but these. */
  const only = (...kinds: FilterKind[]) => FILTER_KINDS.filter((k) => !kinds.includes(k));

  it('hides the cards that have none of the kinds left on, and keeps the sections they are in', () => {
    expect(names(filterOutline(o, only('claim')).chapters)).toEqual([['A', ['a']]]);
    expect(names(filterOutline(o, only('claim', 'note')).chapters)).toEqual([['A', ['a']], ['B', ['c']]]);
    expect(names(filterOutline(o, only('interactive')).chapters)).toEqual([]);
    // c is still only assumed
    expect(names(filterOutline(o, ['note']).chapters)).toEqual([['A', ['a', 'b']], ['B', ['c']], ['C', ['d', 'e', 'f']]]);
    expect(names(filterOutline(o, ['note', 'unproven']).chapters)).toEqual([['A', ['a', 'b']], ['C', ['d', 'e', 'f']]]);
  });

  it('a mark goes when its kind or what its colour means is off', () => {
    expect(names(filterOutline(o, ['critique']).chapters)).toEqual([['A', ['a', 'b']], ['B', ['c']], ['C', ['d', 'f']]]);
    expect(names(filterOutline(o, ['annotation']).chapters)).toEqual([['A', ['a', 'b']], ['B', ['c']], ['C', ['d']]]);
    expect(names(filterOutline(o, ['highlight']).chapters)).toEqual([['A', ['a']], ['B', ['c']], ['C', ['d', 'e']]]);
  });

  it('a kind that is off goes from the cards that stay too', () => {
    const [d] = cardsOf(filterOutline(o, ['qa'])).filter((c) => c.box.id === cardId('d'));
    expect(d.extras.map((e) => e.id)).toEqual([figureId('Fig. 1')]);
    const [kept] = cardsOf(filterOutline(o, ['figure'])).filter((c) => c.box.id === cardId('d'));
    expect(kept.extras.map((e) => e.id)).toEqual(['asked']);
  });

  it('cards with nothing of the user\'s go with 「没有标记的」', () => {
    const plain = outline([{ title: 'A', kids: [{ title: 'a', pages: [1, 1] }, { title: 'b', pages: [2, 2] }] }], {
      extras: () => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('a') })],
    });
    expect(names(filterOutline(plain, only('unmarked')).chapters)).toEqual([['A', ['b']]]);
    expect(names(filterOutline(plain, ['unmarked']).chapters)).toEqual([['A', ['a']]]);
  });

  it('keeps the colour and the pages of a section as they were', () => {
    const [b] = filterOutline(o, only('note')).chapters;
    expect([b.color, b.chapter, b.pages]).toEqual(['blue', 1, [3, 3]]);
  });

  it('what belongs to no card is shown only when its kind and what its colour means are on', () => {
    const more = () => [
      createBox({ type: 'note', workspaceId: ws, id: 'note' }),
      createBox({ type: 'note', workspaceId: ws, id: 'on words', payload: { quote: onPage(1), colorTheme: 'blue' } }),
      highlight('h', onPage(1, { sourceId: 'another' }), 'red'),
    ];
    const loose = (hidden: FilterKind[]) => {
      const { loose: l } = filterOutline(outline([{ title: 'A', pages: [1, 1] }], { extras: more }), hidden);
      return [...l.extras, ...l.highlights].map((b) => b.id);
    };
    expect([loose(only('note')), loose(only('annotation')), loose(only('annotation', 'method')), loose(only('critique')), loose(['note'])]).toEqual([
      ['note'], [], ['on words'], ['h'], ['on words', 'h'],
    ]);
  });

  it('is everything when nothing is hidden, and nothing when everything is', () => {
    expect(filterOutline(o, [])).toBe(o);
    expect(filterOutline(o, [...FILTER_KINDS]).chapters).toEqual([]);
  });

  it('the boxes whose marks are painted on words lose those of a kind or a meaning that is off', () => {
    const boxes = [
      highlight('h', onPage(1), 'pink'),
      createBox({ type: 'highlight', workspaceId: ws, id: 'u', payload: { quote: onPage(1), color: 'yellow', style: 'underline' } }),
      createBox({ type: 'note', workspaceId: ws, id: 'annotation', payload: { quote: onPage(1), colorTheme: 'green' } }),
    ];
    const ids = (hidden: FilterKind[]) => shownBoxes(boxes, hidden).map((b) => b.id);
    expect([ids(['highlight']), ids(['underline']), ids(['claim']), ids(['annotation']), ids(['evidence'])]).toEqual([
      ['u', 'annotation'], ['h', 'annotation'], ['h', 'annotation'], ['h', 'u'], ['h', 'u'],
    ]);
    expect(shownBoxes(boxes, [])).toBe(boxes);
    expect(shownBoxes(boxes, ['unmarked', 'unproven'])).toBe(boxes);
  });
});

describe('only one branch', () => {
  const o = outline(
    [
      { title: 'A', pages: [1, 1], kids: [{ title: 'a', pages: [2, 2], kids: [{ title: 'x', pages: [3, 3] }, { title: 'y', pages: [4, 5] }] }, { title: 'b', pages: [6, 6] }] },
      { title: 'B', pages: [7, 7] },
    ],
    { extras: () => [createBox({ type: 'note', workspaceId: ws, id: 'loose' })] },
  );

  it('is the section with all that is in it; of those around it, only the names', () => {
    const only = branchOf(o, nodeId('a'));
    expect(names(only.chapters)).toEqual([['A', [['a', ['x', 'y']]]]]);
    expect(cardsOf(only).map((c) => c.box.id)).toEqual(['a', 'x', 'y'].map(cardId));
    expect(only.chapters[0].pages).toEqual([2, 5]);
    expect(only.loose.extras).toEqual([]);
  });

  it('is everything when the section is gone', () => {
    expect(branchOf(o, 'gone')).toBe(o);
  });
});
