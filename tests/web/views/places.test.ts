import { describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import { outlineOf } from '../../../src/shared/outline';
import type { PaperView, Quote, TextLevel } from '../../../src/shared/types';
import { nestedLayout } from '../../../src/web/views/nestedLayout';
import { isBeforeEyes, placeIn, readingStart, sightOf, wordsOn } from '../../../src/web/views/places';
import { readLayout } from '../../../src/web/views/readLayout';
import { treeLayout } from '../../../src/web/views/treeLayout';
import { cardId, figureId, highlight, makePaper, nodeId, onPage, type Section } from '../../helpers/paper';

const tree: Section[] = [
  { title: 'A', pages: [1, 1], kids: [{ title: 'a', kids: [{ title: 'x', pages: [2, 3] }, { title: 'y', pages: [3, 3] }] }, { title: 'b', pages: [4, 4] }] },
  { title: 'B', pages: [5, 5] },
];
const paper = makePaper({
  tree, pageCount: 6, figures: [{ label: 'Fig. 1', page: 6, home: 'x' }],
  extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('y') }), highlight(ws, 'marked', onPage(3, 'M'))],
});
const outline = outlineOf(paper);

function draw(view: PaperView, level: TextLevel = 'full', heights: Record<string, number> = {}, opened: string[] = []) {
  const input = { sizeOf: (id: string) => ({ w: 100, h: heights[id] ?? 100 }), linked: () => 0 };
  if (view === 'nested') return nestedLayout(outline, { ...input, level });
  if (view === 'tree') return treeLayout(outline, input);
  return readLayout(outline, { ...input, level, sources: paper.sources, ratioOf: () => 0.75, onlyCited: false, opened: new Set(opened.map(nodeId)) });
}
const at = (id: string, layout: ReturnType<typeof draw>) => layout.items.find((i) => i.id === id)!;

describe('where a place of the paper is in a view', () => {
  const box = (id: string) => ({ kind: 'box' as const, id });
  const section = (t: string) => ({ kind: 'section' as const, id: nodeId(t) });

  it('a card is itself, or the row or name that stands for it', () => {
    expect(placeIn(draw('read'), outline, box(cardId('x')))!.id).toBe(cardId('x'));
    expect(placeIn(draw('read', 'takeaway'), outline, box(cardId('x')))!.id).toBe(`gist:${nodeId('a')}`);
    expect(placeIn(draw('read', 'topic'), outline, box(cardId('x')))!.id).toBe(`label:${nodeId('x')}`);
    expect(placeIn(draw('read', 'topic'), outline, box(cardId('B')))!.id).toBe(`heading:${nodeId('B')}`);
    expect(placeIn(draw('tree'), outline, box(cardId('x')))!.id).toBe(`label:${nodeId('x')}`);
  });

  it('what the user added is itself, or where its card is', () => {
    expect(placeIn(draw('nested'), outline, box('note'))!.id).toBe('note');
    expect(placeIn(draw('read', 'takeaway'), outline, box('note'))!.id).toBe(`gist:${nodeId('a')}`);
    expect(placeIn(draw('tree'), outline, box('note'))!.id).toBe(`label:${nodeId('y')}`);
  });

  it('a figure is itself, or where the card is that speaks of it', () => {
    const figure = box(figureId('Fig. 1'));
    expect(placeIn(draw('read'), outline, figure)!.id).toBe(figureId('Fig. 1'));
    expect(placeIn(draw('nested', 'takeaway'), outline, figure)!.id).toBe(cardId('x'));
    expect(placeIn(draw('tree'), outline, figure)!.id).toBe(`label:${nodeId('x')}`);
  });

  it('a section is its name, its box or its row, or else its first card', () => {
    expect(placeIn(draw('read'), outline, section('A'))!.id).toBe(`heading:${nodeId('A')}`);
    expect(placeIn(draw('read'), outline, section('a'))!.id).toBe(cardId('x'));
    expect(placeIn(draw('nested'), outline, section('a'))!.id).toBe(`frame:${nodeId('a')}`);
    expect(placeIn(draw('nested'), outline, section('y'))!.id).toBe(cardId('y'));
    expect(placeIn(draw('read', 'takeaway'), outline, section('y'))!.id).toBe(`gist:${nodeId('a')}`);
    expect(placeIn(draw('tree'), outline, section('a'))!.id).toBe(`label:${nodeId('a')}`);
  });

  it('a page is itself, or the card that speaks about it, or the one before', () => {
    const page = (n: number) => ({ kind: 'page' as const, sourceId: 'src', page: n });
    expect(placeIn(draw('read'), outline, page(6))!.id).toBe('page:src:6');
    expect(placeIn(draw('nested'), outline, page(4))!.id).toBe(cardId('b'));
    expect(placeIn(draw('tree'), outline, page(6))!.id).toBe(`label:${nodeId('B')}`);
  });

  it('is nowhere when it is gone', () => {
    expect(placeIn(draw('read'), outline, box('gone'))).toBeNull();
    expect(placeIn(draw('tree'), outline, section('gone'))).toBeNull();
  });

  it('words are on their page, or where the card about it is', () => {
    for (const place of [{ kind: 'words' as const, quote: onPage(3, 'M') }, box('marked')]) {
      expect(placeIn(draw('read'), outline, place)!.id).toBe('page:src:3');
      expect(placeIn(draw('read', 'takeaway'), outline, place)!.id).toBe(`gist:${nodeId('a')}`);
      expect(placeIn(draw('nested'), outline, place)!.id).toBe(cardId('y'));
      expect(placeIn(draw('tree'), outline, place)!.id).toBe(`label:${nodeId('y')}`);
    }
  });

  it('where no PDF was stored they are in the text of the card that has them, or of the one they were taken from', () => {
    const bare = makePaper({
      pageCount: null, tree: [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [2, 2] }, { title: 'C', text: ['one', 'two'] }],
      extras: (ws) => [createBox({ type: 'qa', workspaceId: ws, id: 'qa', homeId: cardId('A') })],
    });
    const all = outlineOf(bare);
    const input = { sizeOf: () => ({ w: 100, h: 100 }), linked: () => 0 };
    const read = readLayout(all, { ...input, level: 'full', sources: bare.sources, ratioOf: () => 0.75, onlyCited: false, opened: new Set() });
    const nested = nestedLayout(all, { ...input, level: 'full' });
    const words = (quote: Quote) => ({ kind: 'words' as const, quote });
    const ofA = words(onPage(2, 'words of A'));
    expect([placeIn(read, all, ofA)!.id, placeIn(nested, all, ofA)!.id]).toEqual([`text:${cardId('A')}`, cardId('A')]);
    const taken = (boxId: string) => words({ text: 'two', boxId, ranges: [{ paragraphIndex: 1, start: 0, end: 3 }] });
    expect([placeIn(read, all, taken(cardId('C')))!.id, placeIn(nested, all, taken(cardId('C')))!.id]).toEqual([`text:${cardId('C')}`, cardId('C')]);
    expect(placeIn(read, all, taken('qa'))!.id).toBe('qa');
  });

  it('where words are on the canvas is known where their page is, once they were found on it', () => {
    const quote = onPage(3, 'M', { x: 0.1, y: 0.2, w: 0.5, h: 0.05 }, { x: 0.05, y: 0.25, w: 0.2, h: 0.05 });
    const { x, y, w: wide, h: high } = at('page:src:3', draw('read'));
    const { x: left, y: top, w, h } = wordsOn(draw('read'), quote)!;
    expect([(left - x) / wide, (top - y) / high, w / wide, h / high].map((n) => Math.round(n * 1000))).toEqual([50, 200, 550, 100]);
    expect(wordsOn(draw('nested'), quote)).toBeNull();
    expect(wordsOn(draw('read'), { ...quote, rects: [] })).toBeNull();
    expect(wordsOn(draw('read'), { text: 'M', boxId: cardId('y'), ranges: [] })).toBeNull();
  });
});

describe('where one starts to read', () => {
  const read = draw('read', 'full', { [cardId('x')]: 600 });
  const start = (id: string, room = 800) => readingStart(read, at(id, read), room).y;

  it('a card, at the page it is about, so that both are seen', () => {
    // y stands lower than its page, under the card of x
    expect(at(cardId('y'), read).y).toBeGreaterThan(at('page:src:3', read).y);
    expect(start(cardId('y'))).toBe(at('page:src:3', read).y);
  });

  it('a figure, at its page', () => {
    const tall = draw('read', 'full', { [cardId('B')]: 700 });
    const figure = at(figureId('Fig. 1'), tall);
    expect(figure.y).toBeGreaterThan(at('page:src:6', tall).y);
    expect(readingStart(tall, figure, 800).y).toBe(at('page:src:6', tall).y);
  });

  it('but at the card itself when it would not be in the window then', () => {
    expect(start(cardId('y'), 90)).toBe(at(cardId('y'), read).y);
  });

  it('anything else where it is', () => {
    expect(start('page:src:4')).toBe(at('page:src:4', read).y);
    expect(start(`heading:${nodeId('B')}`)).toBe(at(`heading:${nodeId('B')}`, read).y);
  });

  it('what begins a chapter, from the name of the chapter', () => {
    const name = at(`heading:${nodeId('B')}`, read).y;
    expect(start(cardId('B'))).toBe(name);
    expect(start('page:src:5')).toBe(name);
    const rows = draw('read', 'takeaway');
    expect(readingStart(rows, at(`gist:${nodeId('B')}`, rows), 800).y).toBe(at(`heading:${nodeId('B')}`, rows).y);
    expect(readingStart(rows, at(`gist:${nodeId('b')}`, rows), 800).y).toBe(at(`gist:${nodeId('b')}`, rows).y);
  });
});

describe('what is in sight', () => {
  const read = draw('read');
  /** A window whose content starts at `y`, under the buttons. */
  const from = (y: number, h = 800) => ({ x: -20, y: y - 84, w: 960, h, line: y });

  it('whole file: the page that takes most of the window, and the section that is being read', () => {
    expect(sightOf('read', read, from(0))).toMatchObject({ page: { sourceId: 'src', page: 1 }, sectionId: nodeId('A') });
    expect(sightOf('read', read, from(at('page:src:4', read).y))).toMatchObject({ page: { page: 4 }, sectionId: nodeId('b') });
    expect(sightOf('read', read, from(at('page:src:6', read).y)).page).toEqual({ sourceId: 'src', page: 6 });
  });

  it('one sentence for each: the row at the top; there are no pages to count', () => {
    const rows = draw('read', 'takeaway');
    for (const t of ['A', 'a', 'b', 'B']) expect(sightOf('read', rows, from(at(`gist:${nodeId(t)}`, rows).y))).toEqual({ page: null, sectionId: nodeId(t) });
    // from the very start, its first one
    expect(sightOf('read', rows, from(0)).sectionId).toBe(nodeId('A'));
  });

  it('the cards of a section that is opened among the rows are read like those of the whole file', () => {
    const rows = draw('read', 'takeaway', {}, ['a']);
    const x = at(cardId('x'), rows);
    expect(sightOf('read', rows, from(x.y - 100))).toMatchObject({ page: { page: 2 }, sectionId: nodeId('x') });
  });

  it('boxes: the innermost one under the eye', () => {
    const boxes = draw('nested');
    const y = at(cardId('y'), boxes);
    expect(sightOf('nested', boxes, { x: y.x + 50 - 300, y: y.y + 50 - 240, w: 900, h: 800, line: 0 }).sectionId).toBe(nodeId('y'));
  });

  it('a piece is before one\'s eyes while some of it is under the buttons', () => {
    const card = at(cardId('x'), read);
    expect(isBeforeEyes(card, from(card.y))).toBe(true);
    expect(isBeforeEyes(card, from(card.y + card.h - 1))).toBe(true);
    expect(isBeforeEyes(card, from(card.y + card.h + 1))).toBe(false);
    expect(isBeforeEyes(card, from(card.y - 800))).toBe(false);
    expect(isBeforeEyes(card, { ...from(card.y), x: card.x + card.w + 1 })).toBe(false);
  });

  it('a tree is seen as a whole, so no one section of it is', () => {
    expect(sightOf('tree', draw('tree'), from(0))).toEqual({ page: null, sectionId: null });
  });
});
