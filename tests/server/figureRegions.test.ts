// Where a figure or a table sits on a PDF page, worked out from its caption (FigureTableBox on the PDF route).
import { describe, expect, it } from 'vitest';
import {
  chooseRegions,
  inkBounds,
  preferredSides,
  regionCandidates,
  runningText,
  sideVotes,
  type CaptionOnPage,
  type PageLayout,
  type PageLine,
  type PagePixels,
  type PageRect,
} from '../../src/server/parser/figureRegions';

const W = 612;
const H = 792;

type Over = Partial<PageLine>;

/** One line of running text; `chars` as prose has them, about half an em each. */
const line = (x0: number, x1: number, y: number, over: Over = {}): PageLine => {
  const fontSize = over.fontSize ?? 10;
  return { x0, x1, y, fontSize, col: 'F', role: 'text', chars: Math.round((x1 - x0) / (fontSize * 0.47)), ...over };
};

/** Lines of running text, 12pt apart, from `top` downwards. */
const paragraph = (x0: number, x1: number, top: number, count: number, over: Over = {}): PageLine[] =>
  Array.from({ length: count }, (_, i) => line(x0, x1, top - i * 12, over));

/** A label or a cell: text the parser left out of the paper. */
const label = (x0: number, x1: number, y: number, over: Over = {}): PageLine => ({ x0, x1, y, fontSize: 8, col: 'F', role: 'other', ...over });

const caption = (id: string, kind: 'figure' | 'table', lines: PageLine[]): CaptionOnPage => ({
  id,
  kind,
  lines: lines.map((l) => ({ ...l, role: 'caption' as const })),
});

/** A page with these lines; the captions' own lines are added. */
function layout(lines: PageLine[], captions: CaptionOnPage[] = []): PageLayout {
  return { width: W, height: H, lines: [...lines, ...captions.flatMap((c) => c.lines)], captions };
}

/** A white page with black boxes drawn where `rects` are (PDF space, origin bottom left). */
function pixels(rects: PageRect[], scale = 1): PagePixels {
  const width = Math.round(W * scale);
  const height = Math.round(H * scale);
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const r of rects) {
    for (let y = Math.round((H - r.y1) * scale); y < Math.round((H - r.y0) * scale); y++) {
      for (let x = Math.round(r.x0 * scale); x < Math.round(r.x1 * scale); x++) {
        const i = (y * width + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
    }
  }
  return { width, height, data, scale };
}

const near = (a: number, b: number, tol = 3) => Math.abs(a - b) <= tol;
const box = (x0: number, y0: number, x1: number, y1: number): PageRect => ({ x0, y0, x1, y1 });

describe('runningText', () => {
  it('takes the lines of a paragraph, its short last line included', () => {
    const lines = [...paragraph(72, 540, 700, 4), line(72, 200, 652)];
    expect(runningText(layout(lines))).toHaveLength(5);
  });

  it('leaves out rows of cells and far-apart words, even where the parser read them as text', () => {
    const body = paragraph(72, 540, 740, 4);
    const rows = [555, 545, 534, 524].flatMap((y) => [line(236, 266, y, { fontSize: 9 }), line(394, 488, y, { fontSize: 9 })]);
    // a row that is one piece of text, between rows of cells; and seven words spread over the width of a figure
    const oneCell = line(151, 446, 513, { fontSize: 9 });
    const spread = line(154, 483, 300, { fontSize: 9, chars: 34 });
    const solid = runningText(layout([...body, ...rows, oneCell, spread]));
    expect(solid).toHaveLength(4);
    expect(solid.every((l) => l.y >= 700)).toBe(true);
  });

  it('takes a heading that stands alone at the left edge of its column, not a column head among cells', () => {
    const heading = line(72, 180, 610, { fontSize: 12, role: 'heading' });
    const columnHead = line(72, 97, 357, { fontSize: 8, role: 'heading' }); // "method", with "top-5 err." beside it
    const stacked = line(72, 99, 206, { fontSize: 9, role: 'heading' }); // half a line above the cells under it
    const legend = line(287, 431, 500, { fontSize: 11.2, role: 'heading' }); // a large label inside a plot
    const lines = [
      ...paragraph(72, 540, 740, 4),
      heading,
      ...paragraph(72, 540, 590, 4),
      columnHead,
      label(209, 264, 357, { fontSize: 9 }),
      stacked,
      label(200, 230, 200, { fontSize: 9 }),
      legend,
    ];
    const solid = runningText(layout(lines));
    expect(solid).toContain(heading);
    expect(solid).not.toContain(columnHead);
    expect(solid).not.toContain(stacked);
    expect(solid).not.toContain(legend);
  });

  it('keeps captions, numbered equations and page furniture whatever they look like', () => {
    const cap = caption('fig-1', 'figure', [line(250, 360, 400)]);
    const equation = line(250, 360, 560, { role: 'equation' });
    const pageNumber = line(300, 312, 40, { role: 'furniture' });
    const solid = runningText(layout([...paragraph(72, 540, 740, 4), equation, pageNumber], [cap]));
    expect(solid).toContain(equation);
    expect(solid).toContain(pageNumber);
    expect(solid).toContain(cap.lines[0]);
  });
});

describe('regionCandidates', () => {
  it('offers the space between the caption and the nearest running text, on both sides', () => {
    const cap = caption('fig-1', 'figure', paragraph(72, 540, 400, 2));
    const page = layout([...paragraph(72, 540, 700, 5), ...paragraph(72, 540, 350, 6)], [cap]);
    const [above, below] = regionCandidates(page, cap);

    expect(above.side).toBe('above');
    expect(above.rect.x0).toBeLessThanOrEqual(72);
    expect(above.rect.x1).toBeGreaterThanOrEqual(540);
    // from just above the caption's first line up to just under the last line of the paragraph above (baseline 652)
    expect(above.rect.y0).toBeGreaterThan(400 + 7);
    expect(above.rect.y0).toBeLessThan(400 + 14);
    expect(above.rect.y1).toBeLessThan(652 - 2);
    expect(above.rect.y1).toBeGreaterThan(652 - 8);

    expect(below.side).toBe('below');
    // only the paragraph gap is left under the caption: nothing a figure fits in
    expect(below.rect.y1 - below.rect.y0).toBeLessThan(30);
  });

  it('stays inside the column of a two-column page, up to the middle of the gutter', () => {
    const cap = caption('fig-2', 'figure', paragraph(72, 290, 300, 2, { col: 'L' }));
    const page = layout(
      [
        ...paragraph(72, 540, 752, 2), // full-width lines at the top
        ...paragraph(72, 290, 700, 3, { col: 'L' }),
        ...paragraph(72, 290, 250, 8, { col: 'L' }),
        ...paragraph(322, 540, 700, 40, { col: 'R' }), // the right column is full of text
      ],
      [cap],
    );
    const [above] = regionCandidates(page, cap);
    expect(above.rect.x0).toBeLessThanOrEqual(72);
    // a table may be a little wider than the text of its column
    expect(above.rect.x1).toBeGreaterThan(298);
    expect(above.rect.x1).toBeLessThan(322 - 8);
    // the right column's text does not stop it; the left column's paragraph (last baseline 676) does
    expect(near(above.rect.y1, 676 - 4, 4)).toBe(true);

    // a figure at the top of the column runs up to the full-width lines, not through them
    const top = caption('fig-3', 'figure', paragraph(72, 290, 500, 1, { col: 'L' }));
    const page2 = layout([...paragraph(72, 540, 752, 2), ...paragraph(72, 290, 470, 20, { col: 'L' }), ...paragraph(322, 540, 700, 40, { col: 'R' })], [top]);
    const [aboveTop] = regionCandidates(page2, top);
    expect(near(aboveTop.rect.y1, 740 - 4, 4)).toBe(true);
  });

  it('stops at text that runs from the other column into this one, whatever the parser took it for', () => {
    // under the authors of a paper: an e-mail line across the middle of the page, a figure at the top of the right column
    const cap = caption('fig-1', 'figure', paragraph(322, 540, 480, 2, { col: 'R', fontSize: 9 }));
    const email = label(195, 400, 599, { fontSize: 10 });
    const page = layout(
      [line(153, 442, 675, { fontSize: 14, role: 'furniture' }), email, ...paragraph(72, 290, 540, 30, { col: 'L' }), ...paragraph(322, 540, 440, 20, { col: 'R' })],
      [cap],
    );
    const [above] = regionCandidates(page, cap);
    expect(above.rect.y1).toBeLessThan(599 - 2);
    expect(above.rect.y1).toBeGreaterThan(599 - 8);
  });

  it('runs to the edge of the page when no text is in the way', () => {
    const cap = caption('fig-4', 'figure', paragraph(72, 540, 500, 1));
    const [above] = regionCandidates(layout(paragraph(72, 540, 460, 10), [cap]), cap);
    expect(above.rect.y1).toBeGreaterThan(H * 0.95);
    expect(above.rect.y1).toBeLessThanOrEqual(H);
  });

  it('counts the text left inside the figure or table on each side', () => {
    const cap = caption('tab-1', 'table', paragraph(72, 540, 400, 1));
    const cells = [380, 368, 356, 344, 332, 320].map((y) => label(100, 500, y));
    const page = layout([...paragraph(72, 540, 700, 20), ...cells, ...paragraph(72, 540, 280, 8)], [cap]);
    const [above, below] = regionCandidates(page, cap);
    expect(above.interiorLines).toBe(0);
    expect(below.interiorLines).toBe(6);
  });

  it('is not stopped by a row of the table that the parser read as text', () => {
    const cap = caption('tab-2', 'table', paragraph(72, 540, 457, 2));
    const rows = [555, 545, 534, 524, 512, 501, 491, 479].flatMap((y) => [line(236, 300, y, { fontSize: 9 }), line(394, 488, y, { fontSize: 9 })]);
    const page = layout([...paragraph(72, 540, 640, 4), ...rows, ...paragraph(72, 540, 414, 6)], [cap]);
    const [above] = regionCandidates(page, cap);
    // up to the paragraph over the table (last baseline 604), with all sixteen cells inside
    expect(near(above.rect.y1, 604 - 4, 4)).toBe(true);
    expect(above.interiorLines).toBe(16);
  });

  it('gives each of two tables that stand side by side its own half, also when their captions start at different heights', () => {
    const left = caption('tab-5', 'table', [line(115, 297, 412, { fontSize: 9 }), line(115, 295, 401, { fontSize: 9 })]);
    const right = caption('tab-6', 'table', [line(316, 497, 440, { fontSize: 9 }), line(317, 498, 429, { fontSize: 9 }), line(317, 447, 418, { fontSize: 9 })]);
    const page = layout([...paragraph(72, 540, 547, 9), ...paragraph(72, 540, 250, 10)], [left, right]);
    const l = regionCandidates(page, left)[1];
    const r = regionCandidates(page, right)[1];
    expect(l.rect.x1).toBeLessThanOrEqual(307);
    expect(l.rect.x1).toBeGreaterThan(297);
    expect(r.rect.x0).toBeGreaterThanOrEqual(306);
    expect(r.rect.x0).toBeLessThan(316);
  });

  it('follows a figure that the text flows around', () => {
    // the figure and its narrow caption stand at the right; the lines beside them are shorter
    const cap = caption('fig-5', 'figure', paragraph(380, 540, 500, 3, { fontSize: 9 }));
    const page = layout([...paragraph(72, 540, 740, 6), ...paragraph(72, 360, 668, 17), ...paragraph(72, 540, 464, 12)], [cap]);
    const [above] = regionCandidates(page, cap);
    expect(above.rect.x0).toBeGreaterThan(360);
    expect(above.rect.x0).toBeLessThan(380);
    // up to the last line that runs the full width (baseline 680), past the short lines beside the figure
    expect(near(above.rect.y1, 680 - 4, 4)).toBe(true);
  });
});

describe('inkBounds', () => {
  it('shrinks a rectangle to what is drawn in it', () => {
    const drawn = box(200, 420, 400, 560);
    const found = inkBounds(pixels([drawn], 2), box(72, 410, 540, 640), H);
    expect(found).not.toBeNull();
    expect(near(found!.x0, 200, 1)).toBe(true);
    expect(near(found!.x1, 400, 1)).toBe(true);
    expect(near(found!.y0, 420, 1)).toBe(true);
    expect(near(found!.y1, 560, 1)).toBe(true);
  });

  it('is null where the page is blank', () => {
    expect(inkBounds(pixels([box(200, 100, 400, 200)]), box(72, 410, 540, 640), H)).toBeNull();
  });
});

describe('chooseRegions', () => {
  it('takes the drawing above a figure caption', () => {
    const cap = caption('fig-1', 'figure', paragraph(72, 540, 400, 2));
    const page = layout([...paragraph(72, 540, 700, 5), ...paragraph(72, 540, 350, 6)], [cap]);
    const drawn = box(150, 430, 460, 620);
    const r = chooseRegions(page, pixels([drawn])).get('fig-1')!;
    // the drawing plus a small margin, and nothing of the text around it
    expect(r.x0).toBeLessThanOrEqual(150);
    expect(r.x0).toBeGreaterThan(150 - 8);
    expect(r.x1).toBeGreaterThanOrEqual(460);
    expect(r.x1).toBeLessThan(460 + 8);
    expect(r.y0).toBeLessThanOrEqual(430);
    expect(r.y0).toBeGreaterThan(400 + 7);
    expect(r.y1).toBeGreaterThanOrEqual(620);
    expect(r.y1).toBeLessThan(652 - 2);
  });

  it('keeps a label of the figure that sits right on top of the caption', () => {
    // "layer index (sorted by magnitude)" under a plot: its descenders end half a point over the caption's capitals
    const cap = caption('fig-7', 'figure', paragraph(50, 286, 457, 3, { fontSize: 9 }));
    const page = layout([...paragraph(50, 286, 740, 8), label(132, 213, 465, { fontSize: 6 }), ...paragraph(50, 286, 392, 10)], [cap]);
    const captionInk = box(50, 455, 286, 463.2);
    const labelInk = box(132, 463.8, 213, 469.5);
    const plot = box(70, 475, 260, 570);
    const r = chooseRegions(page, pixels([captionInk, labelInk, plot], 2)).get('fig-7')!;
    expect(r.y0).toBeLessThanOrEqual(463.8);
    expect(r.y0).toBeGreaterThanOrEqual(463.2 - 0.3);
    expect(r.y1).toBeGreaterThanOrEqual(570);
  });

  it('leaves the caption out to the last row of pixels, at a scale where points do not fall on whole pixels', () => {
    // the tops of the caption's letters end a third of a point off a whole point: row 676 of a page drawn three times as large
    const cap = caption('fig-1', 'figure', paragraph(72, 540, 560, 2, { fontSize: 9 }));
    const page = layout([...paragraph(72, 540, 760, 3), ...paragraph(72, 540, 510, 10)], [cap]);
    const captionInk = box(72, 556, 540, 792 - 676 / 3);
    const r = chooseRegions(page, pixels([captionInk, box(150, 600, 460, 700)], 3)).get('fig-1')!;
    // the picture is as wide as the drawing, not as wide as the caption under it
    expect(r.x0).toBeGreaterThan(140);
    expect(r.x1).toBeLessThan(470);
    expect(r.y0).toBeGreaterThanOrEqual(792 - 676 / 3);
  });

  it('takes the side a table is on: under its caption, or over it', () => {
    const cap = caption('tab-1', 'table', paragraph(72, 540, 400, 1));
    const body = [...paragraph(72, 540, 700, 8), ...paragraph(72, 540, 200, 8)];
    const cells = (top: number) => Array.from({ length: 8 }, (_, i) => label(100, 500, top - i * 12));

    const under = layout([...body, ...cells(370)], [cap]);
    const r1 = chooseRegions(under, pixels([box(100, 280, 500, 282), box(100, 384, 500, 386), box(120, 290, 480, 378)])).get('tab-1')!;
    expect(r1.y1).toBeLessThan(400);
    expect(r1.y0).toBeLessThanOrEqual(280);

    const over = layout([...body, ...cells(520)], [cap]);
    const r2 = chooseRegions(over, pixels([box(100, 430, 500, 432), box(100, 534, 500, 536), box(120, 440, 480, 528)])).get('tab-1')!;
    expect(r2.y0).toBeGreaterThan(400);
    expect(r2.y1).toBeGreaterThanOrEqual(536);
  });

  it('gives no region when nothing is drawn next to the caption', () => {
    const cap = caption('fig-9', 'figure', paragraph(72, 540, 400, 1));
    const page = layout([...paragraph(72, 540, 700, 20), ...paragraph(72, 540, 380, 8)], [cap]);
    expect(chooseRegions(page, pixels([])).has('fig-9')).toBe(false);
  });

  it('gives each table of a stack its own, once the pages have shown which side the paper puts its captions on', () => {
    // captions over their tables; the first table has more rows than the second
    const capA = caption('tab-1', 'table', paragraph(72, 540, 700, 1));
    const capB = caption('tab-2', 'table', paragraph(72, 540, 590, 1));
    const cellsA = Array.from({ length: 6 }, (_, i) => label(100, 500, 680 - i * 12));
    const cellsB = Array.from({ length: 3 }, (_, i) => label(100, 500, 570 - i * 12));
    const page = layout([...paragraph(72, 540, 752, 3), ...cellsA, ...cellsB, ...paragraph(72, 540, 500, 20)], [capA, capB]);
    const tableA = box(100, 612, 500, 690);
    const tableB = box(100, 538, 500, 580);
    const px = pixels([tableA, tableB]);

    // the first caption has a table on one side only: that is the paper's habit
    const votes = sideVotes(page, px);
    expect(votes.table).toEqual({ above: 0, below: 1 });
    const prefer = preferredSides([votes]);
    expect(prefer).toEqual({ figure: 'above', table: 'below' });

    const regions = chooseRegions(page, px, prefer);
    const a = regions.get('tab-1')!;
    const b = regions.get('tab-2')!;
    expect(a.y0).toBeGreaterThan(590);
    expect(a.y1).toBeGreaterThanOrEqual(690);
    expect(b.y1).toBeLessThan(590);
    expect(b.y0).toBeLessThanOrEqual(538);
  });

  it('does not give a caption with nothing on its side the picture that belongs to its neighbour', () => {
    // a table of whole sentences reads as running text; under its caption stands a figure with its own caption
    const table = caption('tab-3', 'table', paragraph(72, 540, 600, 1));
    const figure = caption('fig-3', 'figure', paragraph(72, 540, 360, 1));
    const page = layout([...paragraph(72, 540, 740, 11), ...paragraph(72, 540, 330, 10)], [table, figure]);
    const regions = chooseRegions(page, pixels([box(150, 380, 460, 560)]), { figure: 'above', table: 'above' });
    expect(regions.has('fig-3')).toBe(true);
    expect(regions.has('tab-3')).toBe(false);
  });

  it('splits the space between a table (caption on top) and a figure (caption underneath) at the gap between them', () => {
    const tableCap = caption('tab-1', 'table', paragraph(72, 540, 700, 1));
    const figCap = caption('fig-1', 'figure', paragraph(72, 540, 300, 1));
    const cells = Array.from({ length: 6 }, (_, i) => label(100, 500, 680 - i * 12));
    const page = layout([...cells, ...paragraph(72, 540, 270, 10)], [tableCap, figCap]);
    const table = box(100, 600, 500, 690);
    const figure = box(120, 330, 480, 560); // 40pt of white between the two
    const regions = chooseRegions(page, pixels([table, figure]), { figure: 'above', table: 'below' });
    const t = regions.get('tab-1')!;
    const f = regions.get('fig-1')!;
    expect(t.y0).toBeGreaterThan(560);
    expect(t.y0).toBeLessThanOrEqual(600);
    expect(t.y1).toBeGreaterThanOrEqual(690);
    expect(f.y1).toBeLessThan(600);
    expect(f.y1).toBeGreaterThanOrEqual(560);
    expect(f.y0).toBeLessThanOrEqual(330);
  });

  it('gives each of two figures that stand side by side its own half', () => {
    const left = caption('fig-1', 'figure', paragraph(72, 290, 400, 2));
    const right = caption('fig-2', 'figure', paragraph(322, 540, 400, 2));
    const page = layout([...paragraph(72, 540, 700, 5), ...paragraph(72, 540, 340, 10)], [left, right]);
    const a = box(90, 430, 270, 600);
    const b = box(340, 450, 520, 620);
    const regions = chooseRegions(page, pixels([a, b]));
    const l = regions.get('fig-1')!;
    const r = regions.get('fig-2')!;
    expect(l.x1).toBeLessThan(306);
    expect(l.x1).toBeGreaterThanOrEqual(270);
    expect(r.x0).toBeGreaterThan(306);
    expect(r.x0).toBeLessThanOrEqual(340);
    expect(near(l.y1, 600, 6)).toBe(true);
    expect(near(r.y1, 620, 6)).toBe(true);
  });

  it('takes the whole of a framed table whose rows are sentences', () => {
    // every row reads like a paragraph of the paper; the frame drawn around the rows shows that it is a table
    const cap = caption('tab-3', 'table', paragraph(108, 504, 450, 2));
    const rows = [690, 680, 670, 660, 608, 598, 588, 578, 525, 516, 506].map((y) => line(114, 480, y, { fontSize: 9 }));
    const lastRow = [
      label(114, 136, 495, { fontSize: 9 }),
      line(168, 395, 495, { fontSize: 9 }),
      line(168, 495, 485, { fontSize: 9 }),
      line(168, 384, 475, { fontSize: 9 }),
    ];
    const page = layout([...paragraph(108, 504, 760, 3), ...rows, ...lastRow, ...paragraph(108, 504, 420, 20)], [cap]);
    // one frame around each group of rows, a hair apart, and each bottom line right under the last letters
    const frame = [
      [468, 533.5],
      [535.5, 616],
      [618, 712],
    ].flatMap(([y0, y1]) => [
      box(108, y0, 109, y1), // left, right, and between the two columns of the table
      box(503, y0, 504, y1),
      box(160, y0, 161, y1),
      box(108, y0, 504, y0 + 0.5), // bottom and top
      box(108, y1 - 0.5, 504, y1),
    ]);
    const r = chooseRegions(page, pixels(frame, 2), { table: 'above' }).get('tab-3')!;
    expect(r.y0).toBeLessThanOrEqual(468);
    expect(r.y1).toBeGreaterThanOrEqual(712);
    // up to the frame, not into the paragraph over the table (last baseline 736)
    expect(r.y1).toBeLessThan(736 - 2);

    // without a frame the same lines are text of the paper: only what is under them belongs to the caption
    const unframed = chooseRegions(page, pixels([box(108, 468, 504, 469), box(120, 472, 400, 498)], 2), { table: 'above' }).get('tab-3')!;
    expect(unframed.y1).toBeLessThan(506);
  });

  it('does not take a bracket in the text over a figure for the side of a frame', () => {
    const cap = caption('fig-1', 'figure', paragraph(72, 540, 400, 2));
    const page = layout([...paragraph(72, 540, 700, 5), ...paragraph(72, 540, 350, 6)], [cap]);
    // "[" and "|" in the last line over the figure (baseline 652): as tall as the line, and no taller
    const glyphs = [box(200, 652 - 2.5, 201, 652 + 7.5), box(330, 652 - 2.5, 331, 652 + 7.5)];
    const r = chooseRegions(page, pixels([box(150, 430, 460, 620), ...glyphs], 2)).get('fig-1')!;
    expect(r.y1).toBeLessThan(652 - 2);
    expect(r.y1).toBeGreaterThanOrEqual(620);
  });

  it('follows a table that runs over the edge of the text into the margin, but not to a mark that stands apart', () => {
    const cap = caption('tab-1', 'table', paragraph(72, 540, 600, 1));
    const cells = Array.from({ length: 6 }, (_, i) => label(60, 550, 580 - i * 12));
    const page = layout([...paragraph(72, 540, 740, 8), ...cells, ...paragraph(72, 540, 460, 12)], [cap]);
    const table = box(40, 500, 565, 590);
    const stamp = box(14, 300, 30, 700); // the arXiv stamp along the left edge of a first page
    const r = chooseRegions(page, pixels([table, stamp]), { table: 'below' }).get('tab-1')!;
    expect(r.x0).toBeLessThanOrEqual(40);
    expect(r.x0).toBeGreaterThan(30);
    expect(r.x1).toBeGreaterThanOrEqual(565);
  });
});
