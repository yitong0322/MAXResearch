import { describe, expect, it } from 'vitest';
import { asWritten, inSentence, markedIn, paragraphsMissingTranslation, paragraphsOf, quoteOf, rangesIn, saidIn, semanticOf, sentenceAround, withoutRepeats, wordsIn, type Marked } from '../../src/shared/cardText';
import { createBox } from '../../src/shared/factories';
import { findMathSpans } from '../../src/shared/text';
import type { FigureTableBox, FoldBox, PageQuote, Quote, TextRange } from '../../src/shared/types';
import { makeSampleSnapshot, SAMPLE_IDS as I } from '../helpers';

const ws = 'ws';
const card = (id: string = I.foldClaims): FoldBox => makeSampleSnapshot().boxes.find((b) => b.id === id) as FoldBox;
const tokens = (box: FoldBox | FigureTableBox, index: number, marked: Marked[] = []) => paragraphsOf(box, marked)[index].sentences.flatMap((s) => s.tokens);

/** A card with these paragraphs and their pages. */
const cardOf = (paragraphs: Array<[text: string, page: number | null]>, id = 'card'): FoldBox =>
  createBox({ type: 'fold', workspaceId: ws, id, payload: { sourceId: 'src', paragraphs: paragraphs.map(([text, pageNumber], i) => ({ sourceParagraphIndex: i, kind: 'text' as const, text, pageNumber, sentences: [] })) } });
const policies = cardOf([
  ['Vanilla policies run in an open loop.', 3],
  ['A tactile policy with $\\lambda_t$ reacts to the tactile signal.', 4],
  ['It runs on page four too.', 4],
]);
const figure = createBox({ type: 'figure_table', workspaceId: ws, id: 'fig', payload: { label: 'Fig. 1', sourceId: 'src', pageNumber: 4, caption: 'The tactile policy at work.' } });
const onPage = (text: string, page: number, more: Partial<PageQuote> = {}): PageQuote => ({ text, sourceId: 'src', page, rects: [], ...more });
const range = (paragraphIndex: number, start: number, end: number): TextRange => ({ paragraphIndex, start, end });

describe('where words are in the original of a card', () => {
  const said = (quote: Quote, box: FoldBox | FigureTableBox = policies) =>
    rangesIn(box, quote).map(({ paragraphIndex, start, end }) => (box.type === 'fold' ? box.payload.paragraphs[paragraphIndex].text : box.payload.caption).slice(start, end));

  it('those of a page are looked for among what it has of that page', () => {
    expect(rangesIn(policies, onPage('reacts', 4))).toEqual([range(1, 34, 40)]);
    expect(rangesIn(policies, onPage('reacts', 3))).toEqual([]);
    expect(rangesIn(policies, onPage('reacts', 4, { sourceId: 'another' }))).toEqual([]);
    expect(rangesIn(policies, onPage('never said', 4))).toEqual([]);
  });

  it('or in a paragraph that began on the page before', () => {
    expect(said(onPage('in an open loop', 4))).toEqual(['in an open loop']);
    expect(said(onPage('in an open loop. A tactile policy', 4))).toEqual(['in an open loop.', 'A tactile policy']);
    expect(rangesIn(policies, onPage('in an open loop', 5))).toEqual([]);
  });

  it('of the same words several times over, the page itself comes first, and then what stands around them', () => {
    expect(rangesIn(cardOf([['It runs here.', 3], ['It runs there.', 4]]), onPage('it runs', 4))).toEqual([range(1, 0, 7)]);
    const twice = cardOf([['It runs here.', 3], ['It runs there, and it runs on.', 4]]);
    expect(rangesIn(twice, onPage('it runs', 4))).toEqual([]); // nobody knows which
    expect(rangesIn(twice, onPage('it runs', 4, { before: 'there, and ', after: ' on.' }))).toEqual([range(1, 19, 26)]);
    expect(rangesIn(twice, onPage('It runs', 4, { after: ' here.' }))).toEqual([range(0, 0, 7)]);
  });

  it('not where only the same word stands, with other words around it', () => {
    expect(rangesIn(policies, onPage('tactile', 4, { before: '0.2 0.4 success rate of ', after: ' image DP w. RDP' }))).toEqual([]);
    expect(wordsIn(policies, onPage('tactile', 4, { before: 'reacts to the ', after: ' signal.' }))).toMatchObject({ share: 1, near: 1 });
  });

  it('a formula is there as the page has it', () => {
    expect(said(onPage('policy with λt reacts', 4))).toEqual(['policy with $\\lambda_t$ reacts']);
  });

  it('in the caption of a figure too', () => {
    expect(said(onPage('tactile policy', 4), figure)).toEqual(['tactile policy']);
    expect(rangesIn(figure, onPage('tactile policy', 5))).toEqual([]);
  });

  it('what is framed on a page is no piece of the text', () => {
    expect(rangesIn(policies, onPage('reacts to the tactile signal', 4, { region: true }))).toEqual([]);
  });

  it('those marked in the card itself are where they were marked, as far as the paragraph goes', () => {
    const inCard = (ranges: TextRange[], boxId = 'card'): Quote => ({ text: '', boxId, ranges });
    expect(rangesIn(policies, inCard([range(0, 2, 4), range(2, 0, 99)]))).toEqual([range(0, 2, 4), range(2, 0, 25)]);
    expect(rangesIn(policies, inCard([range(7, 0, 2), range(0, 50, 60)]))).toEqual([]);
    expect(rangesIn(policies, inCard([range(0, 2, 4)], 'another'))).toEqual([]);
  });
});

describe('who says words of a page', () => {
  const other = cardOf([['Here the tactile signal is only named.', 4], ['Elsewhere on page five.', 5]], 'other');
  const by = (quote: PageQuote) => saidIn([other, figure, policies], quote)?.id ?? null;

  it('is the card that has them in its original, best with the same around them, or else the figure with them in its caption', () => {
    const words = (text: string, more: Partial<PageQuote> = {}) => onPage(text, 4, more) as PageQuote;
    expect([by(words('reacts to')), by(words('is only named')), by(words('policy at work'))]).toEqual(['card', 'other', 'fig']);
    expect(by(words('tactile signal', { before: 'reacts to the ' }))).toBe('card');
    // both have them, the one in what began on the page before
    const [before, here] = [cardOf([['It runs.', 3]], 'before'), cardOf([['It runs.', 4]], 'here')];
    expect(saidIn([before, here], words('it runs'))?.id).toBe('here');
    expect(by(words('what nobody says'))).toBeNull();
  });

  it('and there they have the formulas that the page has only as letters', () => {
    expect(asWritten([other, policies], onPage('policy with λt reacts', 4))).toBe('policy with $\\lambda_t$ reacts');
    expect(asWritten([policies], onPage('in an open loop. A tactile policy', 4))).toBe('in an open loop. A tactile policy');
    expect(asWritten([policies], onPage('0.2 λt 0.4', 4))).toBe('0.2 λt 0.4');
    expect(asWritten([policies], { text: 'an answer', boxId: 'qa', ranges: [] })).toBe('an answer');
  });
});

describe('the sentence words are in', () => {
  const boxes = [cardOf([['It is slow. It runs in an open loop, as before. It ends.', 3]], 'a'), figure];

  it('is told with its place in the original, for what asks about them', () => {
    expect(inSentence(boxes, onPage('open loop', 3))).toMatchObject({ box: { id: 'a' }, paragraphIndex: 0, sentenceIndex: 1, sentence: 'It runs in an open loop, as before.' });
    expect(inSentence(boxes, onPage('as before. It ends', 3))).toMatchObject({ sentenceIndex: 1, sentence: 'It runs in an open loop, as before. It ends.' });
    expect(inSentence(boxes, onPage('tactile policy', 4))).toMatchObject({ box: { id: 'fig' }, sentence: 'The tactile policy at work.' });
  });

  it('is not known for words that are in no original, for what is framed, and for words of an answer', () => {
    expect(inSentence(boxes, onPage('never said', 3))).toBeNull();
    expect(inSentence(boxes, onPage('open loop', 3, { region: true }))).toBeNull();
    expect(inSentence(boxes, { text: 'open loop', boxId: 'qa', ranges: [] })).toBeNull();
  });
});

describe('words marked in the original of a card', () => {
  it('are words of their page, with what stands around them', () => {
    const quote = quoteOf(policies, range(1, 34, 40));
    expect(quote).toEqual({ text: 'reacts', sourceId: 'src', page: 4, rects: [], before: 'A tactile policy with $\\lambda_t$ ', after: ' to the tactile signal.' });
    expect(rangesIn(policies, quote)).toEqual([range(1, 34, 40)]);
    expect(quoteOf(figure, range(0, 4, 11))).toMatchObject({ text: 'tactile', page: 4, before: 'The ', after: ' policy at work.' });
  });

  it('or of the card, where nobody knows the page', () => {
    const unpaged = cardOf([['No page is known.', null]]);
    const quote = quoteOf(unpaged, range(0, 3, 7));
    expect(quote).toEqual({ text: 'page', boxId: 'card', ranges: [range(0, 3, 7)] });
    expect(rangesIn(unpaged, quote)).toEqual([range(0, 3, 7)]);
  });
});

describe('the original words of a card', () => {
  const mark = (id: string, quote: Quote, color: Marked['color'] = 'yellow'): Marked => ({ id, quote, color });

  it('are cut at terms, citations and formulas', () => {
    const term = tokens(card(), 0).filter((t) => t.term?.entryId === I.termAttention);
    expect(term.map((t) => t.text).join('')).toBe('self-attention');
    expect(term[term.length - 1].termEnd).toBe(true);
    expect(tokens(card(), 0).filter((t) => t.math).map((t) => t.text)).toEqual(['$N$']);
    expect(tokens(card(), 1).filter((t) => t.citation).map((t) => t.text)).toEqual(['[1]']);
  });

  it('and where something is marked, also where marks overlap', () => {
    const marked = [mark('h', onPage('in an open', 3)), mark('n', onPage('an open loop', 3))];
    expect(tokens(policies, 0, marked).map((t) => [t.text, t.marks.map((m) => m.id).join()])).toEqual([
      ['Vanilla policies run ', ''], ['in ', 'h'], ['an open', 'h,n'], [' loop', 'n'], ['.', ''],
    ]);
    expect(paragraphsOf(policies, marked).map((p) => p.sentences.some((s) => s.marked))).toEqual([true, false, false]);
  });

  it('are never cut inside a formula, even where a mark ends in one', () => {
    const p = card(I.foldMethod);
    const middle = p.payload.paragraphs[1].text.indexOf('\\times');
    const inIt = mark('h', { text: '', boxId: p.id, ranges: [range(1, 0, middle)] });
    expect(tokens(p, 1, [inIt]).filter((t) => t.math).map((t) => [t.text, t.marks.length])).toEqual([['$N \\times N$', 1]]);
    expect(findMathSpans('a $x$ b $$y$$ c \\$ d')).toEqual([{ start: 2, end: 5 }, { start: 8, end: 13 }]);
  });

  it('of a figure are its caption', () => {
    const [caption, ...more] = paragraphsOf(figure, [mark('h', onPage('at work', 4))]);
    expect(more).toEqual([]);
    expect([caption.kind, caption.pageNumber, caption.sentences[0].tokens.map((t) => t.text)]).toEqual(['caption', 4, ['The tactile policy ', 'at work', '.']]);
  });

  it('say which paragraphs have no Chinese yet', () => {
    const p = card().payload;
    expect(paragraphsMissingTranslation(p)).toEqual([0, 1, 2]);
    p.paragraphs[1].sentences = p.paragraphs[1].sentences.map((s) => ({ ...s, zhAssist: '译文' }));
    expect(paragraphsMissingTranslation(p)).toEqual([0, 2]);
    expect(paragraphsMissingTranslation(p, [1, 2])).toEqual([2]);
  });
});

describe('what words are marked', () => {
  it('a highlight in its colour, what a note is about in that of the note, what a question is about in none', () => {
    const quote = onPage('tactile', 4);
    const boxes = [
      policies,
      createBox({ type: 'highlight', workspaceId: ws, id: 'h', payload: { quote, color: 'green' } }),
      createBox({ type: 'note', workspaceId: ws, id: 'on words', payload: { quote, colorTheme: 'pink' } }),
      createBox({ type: 'note', workspaceId: ws, id: 'free' }),
      createBox({ type: 'qa', workspaceId: ws, id: 'q', payload: { quote } }),
      createBox({ type: 'qa', workspaceId: ws, id: 'on the page' }),
    ];
    expect(markedIn(boxes)).toEqual([{ id: 'h', quote, color: 'green', style: 'highlight' }, { id: 'on words', quote, color: 'pink' }, { id: 'q', quote, color: null }]);
  });

  it('their colour says what they mean', () => {
    expect((['yellow', 'blue', 'green', 'red', 'pink', 'purple', 'orange'] as const).map(semanticOf)).toEqual(['claim', 'method', 'evidence', 'critique', null, null, null]);
    expect(semanticOf(null)).toBeNull();
  });
});

describe('the sentence around words', () => {
  it('is one sentence of the paper, not the whole paragraph', () => {
    const text = 'First one. The second, e.g. Fig. 2, matters! Third.';
    const start = text.indexOf('matters');
    const paragraph = { sourceParagraphIndex: 0, kind: 'text' as const, text, pageNumber: 1, sentences: [] };
    expect(sentenceAround(paragraph, start, start + 7)).toEqual({ sentence: 'The second, e.g. Fig. 2, matters!', markStart: 25, markEnd: 32 });
  });
});

describe('the points of a card', () => {
  const left = (takeaway: string, ...key: string[]) => withoutRepeats({ takeaway, key }).key;

  it('do not say again what the sentence above them says, however it is spaced, set and ended', () => {
    expect(left('k 取 0.04–0.06，不用解特征值。R 大 → 角点；R < 0 → 边。', '$R=\\det M-k\\,(\\operatorname{tr} M)^2$', 'k 取 0.04–0.06, 不用解特征值', 'R 大 → 角点；R < 0 → 边。')).toEqual(['$R=\\det M-k\\,(\\operatorname{tr} M)^2$']);
    expect(left('The **L1 loss** keeps low frequencies.', 'the L1 loss keeps low frequencies')).toEqual([]);
  });

  it('nor what one of them has said', () => {
    expect(left('', 'D0 是截止半径，越小越模糊', 'D0 是截止半径', '越小越模糊。', '有振铃')).toEqual(['D0 是截止半径，越小越模糊', '有振铃']);
  });

  it('are kept when they say more, or the same of something else', () => {
    const points = ['R < 0 → 边', 'R = 1.5', 'R 大 → 角点，再取局部极大'];
    expect(left('R > 0 → 边；R = 15；R 大 → 角点。', ...points)).toEqual(points);
  });
});
