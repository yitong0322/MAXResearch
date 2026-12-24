// What is selected on a page, worked out from where its words are: which lines, which text, in which order.
import { describe, expect, it } from 'vitest';
import { createBox } from '../../src/shared/factories';
import type { PageQuote, Quote } from '../../src/shared/types';
import { covers, inReadingOrder, isDark, lineAround, linesOf, pathOf, quoteAt, roomAround, textOf, underOf, withoutBullets } from '../../src/web/utils/pageWords';
import type { Rect } from '../../src/web/views/layout';

/** Words `w` wide that begin at `x`, on a line whose top is at `y`. */
const at = (x: number, y: number, w = 100, h = 14): Rect => ({ x, y, w, h });

describe('the room around words, where a press still means them', () => {
  it('goes half way to what is beside, above and below them', () => {
    const [first, second, below] = roomAround([at(100, 100, 40), at(180, 100, 40), at(100, 126, 40)], 560);
    expect(first).toMatchObject({ right: 20, down: 6 });
    expect(second).toMatchObject({ left: 20 });
    expect(below).toMatchObject({ up: 6 });
  });

  it('is never far, so that the blank parts of a page still move the canvas', () => {
    expect(roomAround([at(200, 100, 40)], 560)).toEqual([{ left: 24, right: 24, up: 8, down: 8, farLeft: 200, farRight: 320 }]);
  });

  it('while one selects, a line has all that is free beside it', () => {
    const [first, second] = roomAround([at(100, 100, 40), at(300, 100, 40)], 560);
    expect([first.farLeft, first.farRight, second.farLeft, second.farRight]).toEqual([100, 80, 80, 220]);
  });

  it('is none where words touch or overlap', () => {
    const [first, second] = roomAround([at(100, 100, 40), at(140, 100, 40)], 560);
    expect([first.right, second.left]).toEqual([0, 0]);
    expect(roomAround([at(100, 100, 100), at(100, 108, 100)], 560).map((r) => [r.up, r.down])).toEqual([[8, 0], [0, 8]]);
  });
});

describe('the order in which words are read', () => {
  const read = (words: Record<string, Rect>) => {
    const names = Object.keys(words);
    return inReadingOrder(Object.values(words)).map((i) => names[i]).join(' ');
  };

  it('is that of the file', () => {
    expect(read({ title: at(40, 40), one: at(40, 100), two: at(40, 120) })).toBe('title one two');
    // the cells of a table, row by row
    expect(read({ a1: at(40, 100, 50), b1: at(200, 100, 50), a2: at(40, 120, 50), b2: at(200, 120, 50) })).toBe('a1 b1 a2 b2');
  });

  it('but what the file has at its end and the page further up comes where it stands', () => {
    expect(read({ header: at(20, 10), one: at(40, 100, 300), two: at(40, 120, 300), title: at(40, 60), under: at(40, 78) })).toBe('header title under one two');
    // also where the next line is a short one that does not stand right under it
    expect(read({ short: at(40, 100, 30), long: at(40, 120, 400), title: at(200, 60) })).toBe('title short long');
  });

  it('of columns is one after the other, also when the second is the shorter one', () => {
    expect(read({ l1: at(40, 100, 200), l2: at(40, 120, 200), l3: at(40, 140, 200), r1: at(300, 100, 200), r2: at(300, 120, 200) })).toBe('l1 l2 l3 r1 r2');
  });

  it('of a formula stays', () => {
    const formula = { R: at(40, 100, 20), over: at(64, 90, 40, 10), under: at(64, 114, 40, 10), rest: at(110, 100, 60), next: at(40, 140, 200) };
    expect(read(formula)).toBe('R over under rest next');
  });
});

describe('the lines of what is selected', () => {
  it('words on one line are one rectangle, each line has its own', () => {
    expect(linesOf([at(100, 100, 40), at(143, 100, 60), at(100, 120, 30)])).toEqual([at(100, 100, 103), at(100, 120, 30)]);
  });

  it('cells of a table stay apart', () => {
    expect(linesOf([at(40, 100, 50), at(200, 100, 50)])).toEqual([at(40, 100, 50), at(200, 100, 50)]);
  });

  it('a small sign above the line belongs to it', () => {
    expect(linesOf([at(100, 100, 40), at(140, 96, 6, 9), at(148, 100, 50)])).toEqual([{ x: 100, y: 96, w: 98, h: 18 }]);
  });

  it('what is as good as nothing is left out', () => {
    expect(linesOf([at(100, 100, 0.2), at(100, 120, 30)])).toEqual([at(100, 120, 30)]);
  });
});

describe('the text of what is selected', () => {
  const words = (...parts: Array<[string, ...Rect[]]>) => textOf(parts.map(([text, ...rects]) => ({ text, rects })));

  it('has a space where there is one on the page', () => {
    expect(words(['Detection', at(40, 100, 60)], [': detect', at(100, 100, 50)])).toBe('Detection: detect');
    expect(words(['a1', at(40, 100, 50)], ['b1', at(200, 100, 50)])).toBe('a1 b1');
    expect(words(['特征', at(40, 100, 28)], ['值', at(68, 100, 14)])).toBe('特征值');
  });

  it('goes on over the end of a line', () => {
    expect(words(['in both', at(40, 100)], ['images', at(40, 120)])).toBe('in both images');
    expect(words(['特征值', at(40, 100)], ['很大', at(40, 120)])).toBe('特征值很大');
    expect(words(['detec-', at(40, 100)], ['tion', at(40, 120)])).toBe('detection');
    expect(words(['one that the page itself breaks ', at(40, 100), at(40, 120)], ['and more', at(140, 120)])).toBe('one that the page itself breaks and more');
  });

  it('is without the signs a file has no letter for', () => {
    expect(words(['\uf0a7', at(40, 100, 6)], ['Find \u0000 a  set', at(52, 100)])).toBe('Find a set');
  });

  it('a bullet in front of a line is none of its words; the same sign among words is one', () => {
    const line = (y: number, ...parts: Array<[string, number, number]>) => parts.map(([text, x, w]) => ({ text, rects: [at(x, y, w)] }));
    const left = (...parts: ReturnType<typeof line>) => withoutBullets(parts).map((p) => p.text);
    expect(left(...line(100, ['•', 20, 6], ['Find a set', 40, 80]), ...line(120, ['\uf0a7', 20, 6], ['Define', 40, 80]), ...line(140, ['–', 20, 6], ['a region', 40, 80]))).toEqual(['Find a set', 'Define', 'a region']);
    expect(left(...line(100, ['a', 20, 8], ['·', 30, 4], ['b', 36, 8]))).toEqual(['a', '·', 'b']);
    expect(left(...line(100, ['-', 20, 5], ['x', 25, 8]))).toEqual(['-', 'x']); // nothing between them: a sign of the formula
    expect(left(...line(100, ['•', 20, 6]))).toEqual(['•']); // nothing else is selected
  });

  it('can keep its lines, to be copied', () => {
    expect(textOf([{ text: 'one', rects: [at(40, 100)] }, { text: 'two', rects: [at(140, 100)] }, { text: 'three', rects: [at(40, 120)] }], '\n')).toBe('onetwo\nthree');
  });
});

describe('what is drawn for words', () => {
  it('a rectangle with round corners for each line, on a page of a size', () => {
    const d = pathOf([{ x: 0.1, y: 0.2, w: 0.5, h: 0.1 }], { w: 100, h: 50 });
    expect(d).toBe('M12 10H58a2 2 0 0 1 2 2V13a2 2 0 0 1 -2 2H12a2 2 0 0 1 -2 -2V12a2 2 0 0 1 2 -2Z');
  });

  it('or a line under each', () => {
    expect(underOf([{ x: 0.1, y: 0.2, w: 0.5, h: 0.1 }, { x: 0, y: 0.4, w: 0.25, h: 0.1 }], { w: 100, h: 50 })).toBe('M10 15H60M0 25H25');
  });
});

describe('the line words are on', () => {
  it('is what stands beside them without a wide gap', () => {
    const words = [at(40, 80), at(40, 100, 60), at(101, 101, 50), at(160, 100, 40), at(300, 100, 40), at(40, 120)];
    expect([0, 1, 2, 3, 4, 5].map((i) => lineAround(words, i))).toEqual([[0, 0], [1, 3], [1, 3], [1, 3], [4, 4], [5, 5]]);
  });
});

describe('the ground words stand on', () => {
  const pixels = (...colors: Array<[r: number, g: number, b: number, a?: number]>) => new Uint8ClampedArray(colors.flatMap(([r, g, b, a = 255]) => [r, g, b, a]));

  it('is dark when most of what is around the letters is', () => {
    expect(isDark(pixels([63, 63, 63], [63, 63, 63], [255, 255, 255], [63, 63, 63], [250, 250, 250]))).toBe(true);
    expect(isDark(pixels([255, 255, 255], [0, 0, 0], [255, 255, 240], [0, 0, 0], [255, 255, 255]))).toBe(false);
    expect(isDark(pixels([0, 112, 192], [245, 245, 245], [245, 245, 245]))).toBe(false);
    expect(isDark(pixels([31, 78, 121], [31, 78, 121], [255, 255, 255]))).toBe(true);
  });

  it('is not where nothing has been drawn yet', () => {
    expect(isDark(pixels([0, 0, 0, 0], [0, 0, 0, 0]))).toBe(false);
  });
});

describe('a press on marked words', () => {
  const mark = (id: string, ...rects: Rect[]) => ({ id, rects });
  const page = [mark('wide', at(0, 0, 1, 0.2)), mark('two lines', at(0.5, 0.4, 0.5, 0.1), at(0, 0.5, 0.2, 0.1)), mark('in it', at(0.1, 0.05, 0.1, 0.1)), mark('nowhere')];

  it('means the ones that are there, of several the fewest words', () => {
    expect([quoteAt(page, 0.8, 0.1), quoteAt(page, 0.15, 0.1), quoteAt(page, 0.1, 0.55), quoteAt(page, 0.9, 0.45)].map((m) => m?.id)).toEqual(['wide', 'in it', 'two lines', 'two lines']);
    expect([quoteAt(page, 0.1, 0.45), quoteAt(page, 0.9, 0.9)]).toEqual([null, null]);
  });
});

describe('words marked again', () => {
  const onPage = (rects: Rect[], page = 1): Quote => ({ text: '', sourceId: 'src', page, rects });
  const inText = (start: number, end: number, paragraphIndex = 0, boxId = 'card'): Quote => ({ text: '', boxId, ranges: [{ paragraphIndex, start, end }] });
  const line = at(0.1, 0.1, 0.4, 0.03);

  it('cover the ones that are all in them, on their page', () => {
    const more = [at(0.1, 0.1, 0.4, 0.03), at(0.1, 0.14, 0.4, 0.03)];
    expect(covers(onPage(more), onPage([line]))).toBe(true);
    expect(covers(onPage([at(0.1003, 0.1002, 0.3996, 0.0296)]), onPage([line]))).toBe(true); // measured once more
    expect(covers(onPage([line]), onPage(more))).toBe(false);
    expect(covers(onPage(more, 2), onPage([line]))).toBe(false);
    expect(covers(onPage(more), onPage([]))).toBe(false); // nobody knows where these are
  });

  it('while nobody knows where on the page the ones or the others are, by their places in the original', () => {
    const text = 'The words of A on page 2, and the words of A again.';
    const card = createBox({ type: 'fold', workspaceId: 'ws', id: 'card', payload: { sourceId: 'src', paragraphs: [{ sourceParagraphIndex: 0, kind: 'text', text, pageNumber: 1, sentences: [] }] } });
    const said = (words: string, from = 0, rects: Rect[] = []): PageQuote => {
      const start = text.indexOf(words, from);
      return { text: words, sourceId: 'src', page: 1, rects, before: text.slice(0, start), after: text.slice(start + words.length) };
    };
    expect(covers(said('words of A on'), said('words of A', 0, [line]), [card])).toBe(true);
    expect(covers(said('words of A on'), said('words of A', 20), [card])).toBe(false);
    expect(covers(said('words of A'), said('words of A on'), [card])).toBe(false);
    expect(covers(said('words of A on'), said('words of A'), [])).toBe(false);
  });

  it('cover them in the words of a card', () => {
    expect([covers(inText(2, 9), inText(3, 9)), covers(inText(2, 9), inText(1, 4)), covers(inText(2, 9), inText(3, 5, 1)), covers(inText(2, 9), inText(3, 5, 0, 'other')), covers(inText(0, 9), onPage([line]))]).toEqual([true, false, false, false, false]);
  });
});
