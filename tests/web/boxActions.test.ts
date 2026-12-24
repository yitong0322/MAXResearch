// What the user adds stands with a card, a figure, a cited paper or a page: it says so itself (homeId, page).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({ api: { citationCard: vi.fn() } }));
vi.mock('../../src/web/api/client', () => ({ api }));

import { createBox } from '../../src/shared/factories';
import { outlineOf } from '../../src/shared/outline';
import type { ExtraBox, FigureTableBox, FoldBox, HighlightBox, PageQuote, QABox, ReadNextItem, TextQuote } from '../../src/shared/types';
import { addAbout, addForPage, addHighlight, addNote, forkQaBox, giveUp, goesAlong, placeFromList, putBlock, selectedHome, spawnCitationCard, spawnInteractive, spawnQaBranch } from '../../src/web/components/shared/boxActions';
import { citationFillsInFlight } from '../../src/web/components/shared/citations';
import { configureWorkspaceStore, findBox, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { drawnOf } from '../helpers/drawn';
import { cardId, figureId, highlight, makePaper, onPage } from '../helpers/paper';

const st = () => useWorkspaceStore.getState();
const card = (t: string) => findBox(st(), cardId(t), 'fold') as FoldBox;
const box = (id: string) => findBox(st(), id) as ExtraBox;
const ui = () => st().ui;
const FIG = figureId('Fig. 1');
const figure = () => findBox(st(), FIG, 'figure_table') as FigureTableBox;
const cardsNow = () => outlineOf(st().snapshot!).chapters.flatMap((c) => [...c.cards, ...c.kids.flatMap((k) => k.cards)]);
const extrasOf = (t: string) => cardsNow().find((c) => c.box.id === cardId(t))!.extras.map((e) => e.id);

beforeEach(() => {
  vi.useFakeTimers();
  api.citationCard.mockReset().mockReturnValue(new Promise(() => {}));
  citationFillsInFlight.clear();
  configureWorkspaceStore({ save: async () => undefined });
  st().loadSnapshot(
    makePaper({
      tree: [{ title: 'A', pages: [1, 3] }, { title: 'B', kids: [{ title: 'b', pages: [4, 6] }] }],
      figures: [{ label: 'Fig. 1', page: 2, home: 'A' }],
      extras: (ws) => [
        createBox({ type: 'citation', workspaceId: ws, id: 'cited', homeId: cardId('b') }),
        createBox({ type: 'note', workspaceId: ws, id: 'loose' }),
        highlight(ws, 'marked', onPage(5, 'words of b')),
      ],
    }),
  );
});
afterEach(() => {
  st().reset();
  vi.useRealTimers();
});

describe('questions and interactive demos', () => {
  it('a question about words of a card stands with it, without a line; one step back takes it away', () => {
    const { edges } = st().snapshot!;
    const qa = spawnQaBranch(card('A'), 'IO-aware');
    expect(qa).toMatchObject({ type: 'qa', homeId: cardId('A'), payload: { quote: { text: 'IO-aware', boxId: cardId('A'), ranges: [] }, parentQABoxId: null } });
    expect(st().snapshot!.edges).toBe(edges);
    expect(ui().selectedBoxIds).toEqual([qa.id]);
    expect(ui().goTo).toMatchObject({ kind: 'box', id: qa.id });
    st().undo();
    expect(findBox(st(), qa.id)).toBeUndefined();
  });

  it('one about all of a card names no words', () => {
    expect(spawnQaBranch(card('A'), '').payload).not.toHaveProperty('quote');
  });

  it('a question about an answer, and one that branches off, stand with the same card, after the one they come from', () => {
    const first = spawnQaBranch(card('A'), 'M');
    const other = spawnQaBranch(card('A'), 'R');
    const under = spawnQaBranch(first, '一句回答');
    const branch = forkQaBox(findBox(st(), first.id, 'qa') as QABox);
    expect(under).toMatchObject({ homeId: cardId('A'), payload: { parentQABoxId: first.id, quote: { boxId: first.id, text: '一句回答' } } });
    expect(findBox(st(), branch, 'qa')).toMatchObject({ homeId: cardId('A'), payload: { parentQABoxId: first.id, quote: { boxId: cardId('A'), text: 'M' }, messages: [] } });
    expect(extrasOf('A')).toEqual([FIG, first.id, under.id, branch, other.id]);
  });

  it.each([['a figure', FIG], ['a cited paper', 'cited']])('a question about %s stands with it', (_what, id) => {
    const qa = spawnQaBranch(box(id), '这条结论');
    expect(qa).toMatchObject({ homeId: id, page: null, payload: { quote: { boxId: id, text: '这条结论' }, parentQABoxId: null } });
    const under = spawnQaBranch(qa, '一句回答');
    expect(under.homeId).toBe(id);
  });

  it('a demo knows what it is made from, and the formula it is to show', () => {
    const demo = spawnInteractive(card('b'), { title: 'b · 互动演示', prompt: '拖动序列长度', sourceFormulaOrText: 'N \\times N' });
    expect(demo).toMatchObject({ homeId: cardId('b'), payload: { title: 'b · 互动演示', prompt: '拖动序列长度', sourceFormulaOrText: 'N \\times N', contextBoxId: cardId('b'), status: 'idle' } });
  });
});

describe('notes', () => {
  it('go to what they are written for, and are open for writing', () => {
    const note = addNote(cardId('b'))!;
    expect(note).toMatchObject({ type: 'note', homeId: cardId('b') });
    expect(ui().selectedBoxIds).toEqual([note.id]);
    expect(addNote(FIG)).toMatchObject({ homeId: FIG });
    expect(extrasOf('A')).toEqual([FIG, expect.any(String)]);
  });

  it('without one they stand by themselves; without a document there is nothing', () => {
    expect(addNote(null)).toMatchObject({ homeId: null });
    st().reset();
    expect(addNote(null)).toBeNull();
  });
});

describe('what is picked, for what comes to it', () => {
  it.each([['a card', () => cardId('A'), cardId('A')], ['a figure', () => FIG, FIG], ['a cited paper', () => 'cited', 'cited'], ['a note: what it stands with', () => addNote(FIG)!.id, FIG], ['a note on its own', () => 'loose', null], ['marked words: the card they are in', () => 'marked', cardId('b')]])('%s', (_what, pick, home) => {
    st().setSelectedBoxIds([pick()]);
    expect(selectedHome()).toBe(home);
  });
});

describe('a cited paper pulled onto the canvas', () => {
  it('stands with the card that cites it, is asked for at once, and is one step with its link', () => {
    const cited = spawnCitationCard(card('A'), 12, { abstract: 'An abstract.' });
    expect(cited).toMatchObject({ type: 'citation', homeId: cardId('A'), payload: { citationKey: 'ref-12', referenceIndex: 12, abstract: 'An abstract.', status: 'pending' } });
    expect(st().snapshot!.edges.at(-1)).toMatchObject({ sourceBoxId: cardId('A'), targetBoxId: cited.id, relationType: 'citation_ref' });
    expect(citationFillsInFlight.has(cited.id)).toBe(true);
    st().undo();
    expect(findBox(st(), cited.id)).toBeUndefined();
    expect(st().snapshot!.edges.some((e) => e.targetBoxId === cited.id)).toBe(false);
  });

  it('from the caption of a figure it stands with the figure, from a note or another paper with what those stand with', () => {
    expect(spawnCitationCard(figure(), 3).homeId).toBe(FIG);
    expect(spawnCitationCard(box('cited'), 4).homeId).toBe(cardId('b'));
    const note = addForPage('note', { spot: { sourceId: 'src', page: 2, y: 0.5 }, others: {} })!;
    const cited = spawnCitationCard(note, 5);
    expect(cited).toMatchObject({ homeId: null, page: { sourceId: 'src', page: 2, y: 0.5 } });
    expect(st().snapshot!.edges.some((e) => e.targetBoxId === cited.id)).toBe(false);
  });
});

describe('made for a page of the file', () => {
  const on = (page: number, y = 0, others: Record<string, number> = {}) => ({ spot: { sourceId: 'src', page, y }, others });

  it.each(['note', 'qa', 'interactive'] as const)('%s: it belongs to the page, is picked, and the canvas goes there', (type) => {
    const made = addForPage(type, on(2, 0.4))!;
    expect(made).toMatchObject({ type, homeId: null, page: { sourceId: 'src', page: 2, y: 0.4 } });
    expect(ui().selectedBoxIds).toEqual([made.id]);
    expect(ui().goTo).toMatchObject({ kind: 'box', id: made.id });
    expect(extrasOf('A')).toEqual([FIG, made.id]);
  });

  it('what stands beside the page already keeps its height; all of it is one step', () => {
    const first = addForPage('note', on(2))!;
    const second = addForPage('note', on(2, 0.1, { [first.id]: 0.3 }))!;
    expect([box(first.id).page!.y, box(second.id).page!.y]).toEqual([0.3, 0.1]);
    st().undo();
    expect(findBox(st(), second.id)).toBeUndefined();
    expect(box(first.id).page!.y).toBe(0);
  });

  it('a question that comes from one for a page stays with the page', () => {
    const first = addForPage('qa', on(5, 0.2)) as QABox;
    const under = spawnQaBranch(first, '一句回答');
    expect([under.page, box(forkQaBox(first)).page]).toEqual([first.page, first.page]);
    expect(under.homeId).toBeNull();
  });

  it('nothing without a document', () => {
    st().reset();
    expect(addForPage('note', on(1))).toBeNull();
  });
});

describe('about words', () => {
  const words = (text: string, page = 2, y = 0.3): PageQuote => ({ ...onPage(page, text, { x: 0.1, y, w: 0.3, h: 0.02 }), before: '', after: '' });
  const layout = () => drawnOf(st().snapshot!, 'read', 'full').layout;
  const marks = () => st().snapshot!.boxes.filter((b): b is HighlightBox => b.type === 'highlight').map((b) => [b.payload.quote.text, b.payload.color]);

  it('marked in a colour, they are a highlight; again with more around them, only that one is left', () => {
    addHighlight(words('of A'), 'green');
    expect(marks()).toEqual([['words of b', 'yellow'], ['of A', 'green']]);
    addHighlight({ ...words('words of A on page 2'), rects: [{ x: 0.05, y: 0.29, w: 0.6, h: 0.04 }] }, 'red');
    expect(marks()).toEqual([['words of b', 'yellow'], ['words of A on page 2', 'red']]);
    st().undo();
    expect(marks()).toEqual([['words of b', 'yellow'], ['of A', 'green']]);
  });

  it('also when they were marked in the original of the card, and nobody knows yet where on the page they are', () => {
    const inOriginal = (text: string): PageQuote => ({ ...words(text), rects: [], before: 'The ', after: ' page 2.' });
    addHighlight(inOriginal('words of A'), 'blue');
    addHighlight(inOriginal('words of A on'), 'pink');
    expect(marks()).toEqual([['words of b', 'yellow'], ['words of A on', 'pink']]);
    const own: TextQuote = { text: '一句', boxId: 'loose', ranges: [{ paragraphIndex: 0, start: 0, end: 2 }] };
    addHighlight(own, 'yellow');
    addHighlight({ ...own, ranges: [{ paragraphIndex: 0, start: 0, end: 4 }] }, 'green');
    expect(marks()).toHaveLength(3);
  });

  it('a note about words of a page stands beside them, and has the colour of what is written', () => {
    const note = addAbout('note', words('of A'), { layout: layout() })!;
    expect(note).toMatchObject({ type: 'note', homeId: null, page: { sourceId: 'src', page: 2, y: expect.closeTo(0.3) }, payload: { quote: { text: 'of A' }, colorTheme: 'orange' } });
    expect(ui().selectedBoxIds).toEqual([note.id]);
    expect(ui().goTo).toMatchObject({ kind: 'box', id: note.id });
    expect(extrasOf('A')).toEqual([FIG, note.id]);
  });

  it('a note about a highlight takes over its words and its colour, in one step', () => {
    const marked = findBox(st(), 'marked', 'highlight')!;
    const note = addAbout('note', marked.payload.quote, { layout: layout(), highlight: marked })!;
    expect(marks()).toEqual([]);
    expect(note.payload).toMatchObject({ quote: marked.payload.quote, colorTheme: 'yellow' });
    st().undo();
    expect(marks()).toEqual([['words of b', 'yellow']]);
    addAbout('qa', marked.payload.quote, { layout: layout(), highlight: marked });
    expect(marks()).toEqual([['words of b', 'yellow']]); // a question leaves it
  });

  it('written in the original of a card or at a figure, it stands with that', () => {
    const quote = { ...words('of A'), rects: [] };
    expect(addAbout('qa', quote, { home: card('A') })).toMatchObject({ homeId: cardId('A'), page: null, payload: { quote } });
    expect(addAbout('note', quote, { home: figure() })).toMatchObject({ homeId: FIG, page: null });
  });

  it('where the page is not there to stand beside, with the card of the words', () => {
    const nested = drawnOf(st().snapshot!, 'nested', 'full').layout;
    expect(addAbout('note', words('words of b', 5), { layout: nested })).toMatchObject({ homeId: cardId('b'), page: null });
    expect(addAbout('note', { text: '一句回答', boxId: 'loose', ranges: [] }, { layout: nested })).toMatchObject({ homeId: null, page: null, payload: { quote: { boxId: 'loose' } } });
    expect(addAbout('qa', { text: '要点', boxId: cardId('A'), ranges: [] }, {})).toMatchObject({ homeId: cardId('A') });
  });
});

describe('given up', () => {
  it('a block that was just made and in which nothing is written was never made; the highlight it was made of is back', () => {
    const before = st().snapshot!.boxes;
    const note = addAbout('note', findBox(st(), 'marked', 'highlight')!.payload.quote, { home: card('b'), highlight: findBox(st(), 'marked', 'highlight') })!;
    giveUp(note.id);
    expect(st().snapshot!.boxes).toEqual(before);
    expect(st().canUndo()).toBe(false);
  });

  it('what was made earlier, and something else done since, stays', () => {
    const note = addNote(null)!;
    const { boxes } = st().snapshot!;
    addNote(FIG);
    giveUp(note.id);
    expect(st().snapshot!.boxes).toHaveLength(boxes.length + 1);
    giveUp('loose');
    expect(st().snapshot!.boxes).toHaveLength(boxes.length + 1);
  });
});

describe('from the list of what to read next', () => {
  const idea = (anchor: ReadNextItem['anchor']): ReadNextItem => ({
    id: 'rn', workspaceId: 'ws_paper', kind: 'concept', label: 'tiling', reason: null, conceptText: '分块计算', referenceIndex: null, paper: null, anchor, status: 'pending', openedWorkspaceId: null, createdAt: '', doneAt: null,
  });
  const at = (quote: string, boxId = cardId('A')) => ({ workspaceId: 'ws_paper', boxId, paragraphIndex: 1, sourceParagraphIndex: 1, pageNumber: 2, quote });

  it('an idea is a question about the words it was noted at, as far as the card has them', () => {
    expect(placeFromList(idea(at('words of A on page 2')))).toMatchObject({ type: 'qa', homeId: cardId('A'), payload: { quote: { text: 'words of A on page 2', sourceId: 'src', page: 2 }, foldSummary: '分块计算' } });
    expect(placeFromList(idea(at('something else')))).toMatchObject({ payload: { quote: { text: 'something else', boxId: cardId('A'), ranges: [] } } });
    expect(placeFromList(idea(null))!.payload).not.toHaveProperty('quote');
  });
});

describe('carried somewhere else', () => {
  const toCard = (id: string) => ({ to: 'card' as const, cardId: id });
  const toPage = (page: number, y = 0) => ({ to: 'page' as const, spot: { sourceId: 'src', page, y }, others: {} });

  it('to a page: it is no longer of its card; the canvas does not go anywhere for it, the pointer is there', () => {
    const { goTo } = ui();
    putBlock('cited', toPage(2, 0.5));
    expect(ui().goTo).toBe(goTo);
    expect(box('cited')).toMatchObject({ homeId: null, page: { sourceId: 'src', page: 2, y: 0.5 } });
    expect(ui().selectedBoxIds).toEqual(['cited']);
    expect([extrasOf('A'), extrasOf('b')]).toEqual([[FIG, 'cited'], []]);
    st().undo();
    expect(box('cited')).toMatchObject({ homeId: cardId('b'), page: null });
  });

  it('to a card: it is no longer of its page, and comes last', () => {
    const note = addForPage('note', toPage(1))!;
    putBlock(note.id, toCard(cardId('b')));
    expect(box(note.id)).toMatchObject({ homeId: cardId('b'), page: null });
    putBlock('loose', toCard(cardId('b')));
    putBlock('cited', toCard(cardId('A')));
    putBlock('cited', toCard(cardId('b')));
    expect(extrasOf('b')).toEqual([note.id, 'loose', 'cited']);
  });

  it('to a figure: it stands with that, wherever the figure goes', () => {
    putBlock('loose', toCard(FIG));
    expect(box('loose').homeId).toBe(FIG);
    putBlock(FIG, toCard(cardId('b')));
    expect(figure()).toMatchObject({ homeId: cardId('b'), page: null });
    expect(box('loose').homeId).toBe(FIG);
    expect(extrasOf('b')).toEqual([FIG, 'loose', 'cited']);
  });

  it('a figure has its page from the paper: it goes to no other', () => {
    const before = st().snapshot;
    putBlock(FIG, toPage(5));
    expect(st().snapshot).toBe(before);
  });

  it('the questions asked after it go along, those that stand elsewhere stay', () => {
    const first = spawnQaBranch(card('A'), 'M');
    const [near, far] = [spawnQaBranch(first, 'x'), spawnQaBranch(first, 'y')];
    putBlock(far.id, toCard(cardId('b')));
    putBlock(first.id, toPage(2));
    expect([first.id, near.id, far.id].map((id) => [box(id).homeId, box(id).page?.page])).toEqual([[null, 2], [null, 2], [cardId('b'), undefined]]);
  });

  it('what is seen to go with it: also what was put to it, and the questions after that', () => {
    const asked = spawnQaBranch(figure(), '这条结论');
    const under = spawnQaBranch(asked, '一句回答');
    const note = addNote(FIG)!;
    const { boxes } = st().snapshot!;
    expect([...goesAlong(boxes, FIG)].sort()).toEqual([FIG, asked.id, under.id, note.id].sort());
    expect([...goesAlong(boxes, asked.id)]).toEqual([asked.id, under.id]);
    expect([...goesAlong(boxes, 'frame:a section')]).toEqual(['frame:a section']); // the view knows what is in it
  });

  it('what is not there any more goes nowhere', () => {
    const before = st().snapshot;
    putBlock('gone', toCard(cardId('b')));
    putBlock(cardId('A'), toCard(cardId('b'))); // a card is no block: it has a place in the framework
    expect(st().snapshot).toBe(before);
  });
});
