// Where a figure or a table sits on a PDF page (FigureTableBox, PDF route).
//
// A PDF does not say "this is Figure 3". What it has is the caption's text, and the picture is whatever is drawn next
// to it. So: start at the caption, take the space up (or down) to the nearest line of running text in the same
// column, and shrink that space to what is actually drawn there.
//
// The hard part is telling running text from the text inside a figure or a table (axis labels, cells): the first
// bounds the picture, the second is part of it. The parser's own guess (`role`) is a start, but it takes a column
// head such as "Method" for a section heading and a row of words for a sentence. So a line only counts as running
// text here when it also looks like it on the page: wide, starting at the left edge of its column, alone on its
// baseline, with another such line right above or below it. And where the side of a frame is drawn next to such a
// line, it is a row of a table after all (a table whose cells are whole sentences).
//
// Which side of its caption a figure is on is the paper's habit (tables under their caption, or over it), so the
// pages are asked first (`sideVotes`, `preferredSides`) and every caption then looks on that side (`chooseRegions`).
// Without that, one of two tables stacked on a page would take the other's place.
//
// Everything here is geometry on plain numbers and on a pixel buffer of the rendered page; rendering the page and
// cutting the picture out is the caller's.

export type LineRole = 'text' | 'heading' | 'caption' | 'equation' | 'furniture' | 'other';

/** A line of text on a page, in PDF points, origin at the bottom left: `y` is the baseline. */
export interface PageLine {
  x0: number;
  x1: number;
  y: number;
  fontSize: number;
  /** 'L' / 'R': one column of a two-column page; 'F': full width or a single-column page. */
  col?: 'L' | 'R' | 'F';
  /**
   * What the parser took the line for. 'furniture' is text a figure never covers whatever it looks like (page
   * numbers, running heads, the title block); 'other' (the default) is text the parser left out of the paper.
   */
  role?: LineRole;
  /** Number of characters: tells a line of prose from a row of words set far apart. */
  chars?: number;
}

/** A rectangle on a page in PDF points, origin at the bottom left: `y0` is the lower edge. */
export interface PageRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface CaptionOnPage {
  id: string;
  kind: 'figure' | 'table';
  /** The caption's own lines, first line first. */
  lines: PageLine[];
}

export interface PageLayout {
  width: number;
  height: number;
  /** Every line of text on the page, the captions' lines included. */
  lines: PageLine[];
  captions: CaptionOnPage[];
}

export type Side = 'above' | 'below';

interface Span {
  x0: number;
  x1: number;
}

export interface RegionCandidate {
  side: Side;
  rect: PageRect;
  /** How many lines of text that are not running text lie in the rectangle (labels, cells). */
  interiorLines: number;
  /** How far the left and right edges may move outwards when the drawing runs over them (the page margins). */
  reach: Span;
  /**
   * What the rectangle would be if the lines of running text that bound it belonged to the picture after all. One
   * entry for each such line, nearest first: the line, the far edge of the rectangle behind it, and the number of
   * lines then inside. (A table whose rows are sentences reads as running text; the frame drawn beside its lines
   * shows that it is not.)
   */
  beyond: Array<{ line: PageLine; edge: number; interiorLines: number }>;
}

/** The rendered page: RGBA, top row first, `scale` pixels per PDF point. */
export interface PagePixels {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
  scale: number;
}

export interface SideVotes {
  figure: Record<Side, number>;
  table: Record<Side, number>;
}

export type SidePreference = Partial<Record<'figure' | 'table', Side>>;

const ASCENT = 0.8;
const DESCENT = 0.25;
/** Distance kept from a line of text, so that no stroke of it gets into the picture. */
const CLEAR = 1.5;
/** A picture smaller than this (in points) is not a figure: a rule, a stray mark. */
const MIN_HEIGHT = 18;
const MIN_WIDTH = 36;
/** White margin kept around what is drawn. */
const PAD = 4;

const top = (l: PageLine) => l.y + l.fontSize * ASCENT;
const bottom = (l: PageLine) => l.y - l.fontSize * DESCENT;
const widthOf = (l: PageLine) => l.x1 - l.x0;
const colOf = (l: PageLine) => l.col ?? 'F';
const roleOf = (l: PageLine) => l.role ?? 'other';

interface Box extends Span {
  top: number;
  bottom: number;
}

function boxOf(lines: PageLine[]): Box {
  return {
    x0: Math.min(...lines.map((l) => l.x0)),
    x1: Math.max(...lines.map((l) => l.x1)),
    top: Math.max(...lines.map(top)),
    bottom: Math.min(...lines.map(bottom)),
  };
}

const sameLine = (a: PageLine, b: PageLine) => a === b || (a.x0 === b.x0 && a.x1 === b.x1 && a.y === b.y);

function quantile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * q)))];
}

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

interface Columns {
  L: Span;
  R: Span;
  F: Span;
}

/** A word far from the next one is not prose: prose runs at about half an em per character. */
const sparse = (l: PageLine) => !!l.chars && widthOf(l) / l.chars > l.fontSize * 0.75;

/** The text columns of the page, from its long lines of text. */
function columnsOf(page: PageLayout): Columns {
  const long = page.lines.filter(
    (l) => (roleOf(l) === 'text' || roleOf(l) === 'caption') && widthOf(l) > page.width * 0.2 && !sparse(l),
  );
  const span = (col: 'L' | 'R' | 'F'): Span | null => {
    const peers = long.filter((l) => colOf(l) === col);
    return peers.length ? { x0: quantile(peers.map((l) => l.x0), 0.2), x1: quantile(peers.map((l) => l.x1), 0.8) } : null;
  };
  const w = page.width;
  const l = span('L');
  const r = span('R');
  const f = span('F');
  // one column known: the other mirrors it
  const L = l ?? (r ? { x0: w - r.x1, x1: w - r.x0 } : { x0: w * 0.08, x1: w * 0.48 });
  const R = r ?? (l ? { x0: w - l.x1, x1: w - l.x0 } : { x0: w * 0.52, x1: w * 0.92 });
  const F = l || r ? { x0: Math.min(L.x0, f?.x0 ?? L.x0), x1: Math.max(R.x1, f?.x1 ?? R.x1) } : (f ?? { x0: w * 0.08, x1: w * 0.92 });
  return { L, R, F };
}

// ---------------------------------------------------------------------------
// Running text
// ---------------------------------------------------------------------------

/**
 * The lines of the page that a figure never covers: its running text, headings, numbered equations, captions and
 * furniture. A line the parser calls text or heading has to look like one, see the top of this file.
 */
export function runningText(page: PageLayout): PageLine[] {
  const cols = columnsOf(page);
  const ownCaption = new Set<PageLine>();
  for (const l of page.lines) if (page.captions.some((c) => c.lines.some((cl) => sameLine(cl, l)))) ownCaption.add(l);
  // a line the parser hung on a caption without it being one of the caption's own is judged like other text
  const role = (l: PageLine): LineRole => (roleOf(l) === 'caption' && !ownCaption.has(l) ? 'text' : roleOf(l));

  /**
   * Another piece of text on the same baseline in the same column: the line is a row of cells or labels. (A caption
   * beside it is not a cell: text flows around a figure and its caption.)
   */
  const inRow = (l: PageLine) =>
    page.lines.some(
      (o) =>
        o !== l && !ownCaption.has(o) && colOf(o) === colOf(l) && Math.abs(o.y - l.y) < 1.5 && widthOf(o) >= o.fontSize * 1.2 &&
        (o.x0 >= l.x1 || o.x1 <= l.x0),
    );
  const near = (a: PageLine, b: PageLine, reach: number) => {
    const dy = Math.abs(a.y - b.y);
    return colOf(a) === colOf(b) && dy > 0.5 && dy <= Math.max(a.fontSize, b.fontSize) * reach && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0;
  };

  const texts = page.lines.filter((l) => role(l) === 'text' && !inRow(l) && !sparse(l));
  // a line of a paragraph: wide, from the left edge of its column
  const wide = texts.filter((l) => {
    const c = cols[colOf(l)];
    return widthOf(l) >= (c.x1 - c.x0) * 0.5 && l.x0 >= c.x0 - l.fontSize * 2 && l.x0 <= c.x0 + l.fontSize * 4;
  });
  const solid = new Set<PageLine>();
  for (const l of page.lines) if (role(l) === 'furniture' || role(l) === 'equation' || ownCaption.has(l)) solid.add(l);
  // ... that fills the column, or has another such line right above or below it
  for (const l of wide) {
    const c = cols[colOf(l)];
    const full = widthOf(l) >= (c.x1 - c.x0) * 0.9;
    if (full || wide.some((o) => o !== l && near(l, o, 1.6) && Math.abs(o.fontSize - l.fontSize) <= 0.6)) solid.add(l);
  }
  // the short lines of a paragraph hang on its wide ones
  for (let grew = true; grew; ) {
    grew = false;
    for (const l of texts) {
      if (solid.has(l)) continue;
      const c = cols[colOf(l)];
      if (l.x0 < c.x0 - l.fontSize * 2) continue;
      if (texts.some((o) => solid.has(o) && near(l, o, 1.6) && Math.abs(o.fontSize - l.fontSize) <= 0.6)) {
        solid.add(l);
        grew = true;
      }
    }
  }
  // a heading stands alone at the left edge or in the middle of its column, away from labels and cells
  for (const l of page.lines) {
    if (role(l) !== 'heading' || inRow(l)) continue;
    const c = cols[colOf(l)];
    const placed = Math.abs(l.x0 - c.x0) <= 4 || Math.abs((l.x0 + l.x1) / 2 - (c.x0 + c.x1) / 2) <= 8;
    const crowded = page.lines.some(
      (o) => o !== l && !solid.has(o) && colOf(o) === colOf(l) && widthOf(o) >= o.fontSize * 1.2 && Math.abs(o.y - l.y) < l.fontSize,
    );
    if (placed && !crowded) solid.add(l);
  }
  return page.lines.filter((l) => solid.has(l));
}

// ---------------------------------------------------------------------------
// The space next to a caption
// ---------------------------------------------------------------------------

interface Band extends Span {
  /** A band of one column: text that runs out of it into the other column does not belong to its figures. */
  column: boolean;
  reach: Span;
}

/** The horizontal extent a caption's figure can have: its column (or the whole text width), up to its neighbours. */
function bandOf(page: PageLayout, caption: CaptionOnPage, solid: PageLine[], cols: Columns): Band {
  const box = boxOf(caption.lines);
  const col = colOf(caption.lines[0]);
  const mid = (cols.L.x1 + cols.R.x0) / 2;
  const edge = page.width * 0.015;
  const band: Band =
    col === 'L'
      ? { x0: cols.L.x0 - 6, x1: mid - 1, column: true, reach: { x0: edge, x1: mid - 1 } }
      : col === 'R'
        ? { x0: mid + 1, x1: cols.R.x1 + 6, column: true, reach: { x0: mid + 1, x1: page.width - edge } }
        : { x0: cols.F.x0 - 6, x1: cols.F.x1 + 6, column: false, reach: { x0: edge, x1: page.width - edge } };
  band.x0 = Math.min(band.x0, box.x0);
  band.x1 = Math.max(band.x1, box.x1);

  // what stands beside the caption bounds its figure: the caption of the figure next to it, or text that flows
  // around the figure
  const beside: Box[] = [];
  for (const other of page.captions) {
    if (other === caption || !other.lines.length || colOf(other.lines[0]) !== col) continue;
    const o = boxOf(other.lines);
    if (o.bottom - box.top < 30 && box.bottom - o.top < 30) beside.push(o);
  }
  const inCaption = (l: PageLine) => page.captions.some((c) => c.lines.some((cl) => sameLine(cl, l)));
  for (const l of solid) {
    if (inCaption(l)) continue;
    if (Math.min(top(l), box.top) - Math.max(bottom(l), box.bottom) >= 2) beside.push(boxOf([l]));
  }
  for (const o of beside) {
    if (o.x0 >= box.x1) {
      const cut = (box.x1 + o.x0) / 2;
      if (cut < band.x1) band.x1 = band.reach.x1 = cut;
    } else if (o.x1 <= box.x0) {
      const cut = (o.x1 + box.x0) / 2;
      if (cut > band.x0) band.x0 = band.reach.x0 = cut;
    }
  }
  band.reach.x0 = Math.min(band.reach.x0, band.x0);
  band.reach.x1 = Math.max(band.reach.x1, band.x1);
  return band;
}

/**
 * The space next to a caption that its figure can be in: above it and below it, each bounded by the nearest running
 * text in the caption's column (or the edge of the page). 'above' comes first.
 */
export function regionCandidates(page: PageLayout, caption: CaptionOnPage): RegionCandidate[] {
  const solid = runningText(page);
  const band = bandOf(page, caption, solid, columnsOf(page));
  const box = boxOf(caption.lines);
  const own = (l: PageLine) => caption.lines.some((c) => sameLine(c, l));
  const inCaption = (l: PageLine) => page.captions.some((c) => c.lines.some((cl) => sameLine(cl, l)));
  const overlap = (l: PageLine) => Math.min(l.x1, band.x1) - Math.max(l.x0, band.x0);
  /** Running text may turn out to be the rows of a table; a heading, an equation, a caption or furniture never is. */
  const soft = (l: PageLine) => roleOf(l) === 'text' || (roleOf(l) === 'caption' && !inCaption(l));
  const stoppers = [
    ...solid.filter((l) => !own(l) && overlap(l) > Math.min(8, widthOf(l) * 0.3)).map((line) => ({ line, soft: soft(line) })),
    // text that runs from this column into the other one is not inside a figure of this column
    ...(band.column
      ? page.lines.filter((l) => !own(l) && overlap(l) >= 8 && (l.x0 < band.x0 - 20 || l.x1 > band.x1 + 20)).map((line) => ({ line, soft: false }))
      : []),
  ];
  const hard = new Set(stoppers.filter((s) => !s.soft).map((s) => s.line));
  const isSolid = new Set(solid);
  const count = (rect: PageRect, skipped: Set<PageLine>) =>
    page.lines.filter((l) => {
      if ((isSolid.has(l) && !skipped.has(l)) || hard.has(l) || own(l)) return false;
      const cx = (l.x0 + l.x1) / 2;
      return cx >= rect.x0 && cx <= rect.x1 && l.y >= rect.y0 && l.y <= rect.y1;
    }).length;

  const make = (side: Side): RegionCandidate => {
    const up = side === 'above';
    // the lines on this side with the edge each of them sets, nearest first
    const edges = stoppers
      .filter((s) => (up ? bottom(s.line) >= box.top - 1 : top(s.line) <= box.bottom + 1))
      .map((s) => ({ ...s, edge: up ? bottom(s.line) - CLEAR : top(s.line) + CLEAR }))
      .sort((a, b) => (up ? a.edge - b.edge : b.edge - a.edge));
    const near = up ? box.top + CLEAR : box.bottom - CLEAR;
    const margin = up ? page.height * 0.985 : page.height * 0.015;
    const rectTo = (edge: number): PageRect =>
      up ? { x0: band.x0, x1: band.x1, y0: near, y1: Math.max(near, edge) } : { x0: band.x0, x1: band.x1, y0: Math.min(near, edge), y1: near };
    const first = edges.length ? edges[0].edge : margin;
    const rect = rectTo(first);
    const beyond: RegionCandidate['beyond'] = [];
    const skipped = new Set<PageLine>();
    for (let k = 0; k < edges.length && edges[k].soft; k++) {
      const line = edges[k].line;
      skipped.add(line);
      const next = k + 1 < edges.length ? edges[k + 1].edge : margin;
      beyond.push({ line, edge: next, interiorLines: count(rectTo(next), skipped) });
    }
    return { side, rect, interiorLines: count(rect, new Set()), reach: { ...band.reach }, beyond };
  };
  return [make('above'), make('below')];
}

// ---------------------------------------------------------------------------
// Pixels
// ---------------------------------------------------------------------------

const isInk = (data: PagePixels['data'], i: number) => data[i + 3] > 16 && (data[i] < 242 || data[i + 1] < 242 || data[i + 2] < 242);

export interface PixelRect {
  left: number;
  right: number; // exclusive
  topRow: number;
  bottomRow: number; // exclusive
}

/**
 * Points to whole pixels. An edge that was read off the pixels comes back as the same pixel: at three pixels a point
 * 676 / 3 * 3 is a hair more than 676, and rounding that up would let one more row in, the one the edge was put
 * in front of.
 */
const EPS = 1e-6;
const pixelFloor = (v: number) => Math.floor(v + EPS);
const pixelCeil = (v: number) => Math.ceil(v - EPS);

/** The pixels a rectangle covers, for cutting it out of the page (`right` and `bottomRow` are exclusive). */
export function pixelRect(pixels: Pick<PagePixels, 'width' | 'height' | 'scale'>, rect: PageRect, pageHeight: number): PixelRect {
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  return {
    left: clamp(pixelFloor(rect.x0 * pixels.scale), pixels.width),
    right: clamp(pixelCeil(rect.x1 * pixels.scale), pixels.width),
    topRow: clamp(pixelFloor((pageHeight - rect.y1) * pixels.scale), pixels.height),
    bottomRow: clamp(pixelCeil((pageHeight - rect.y0) * pixels.scale), pixels.height),
  };
}

function rowHasInk(pixels: PagePixels, y: number, left: number, right: number): boolean {
  for (let x = left, i = (y * pixels.width + left) * 4; x < right; x++, i += 4) if (isInk(pixels.data, i)) return true;
  return false;
}

function columnHasInk(pixels: PagePixels, x: number, topRow: number, bottomRow: number): boolean {
  for (let y = topRow, i = (topRow * pixels.width + x) * 4; y < bottomRow; y++, i += pixels.width * 4) if (isInk(pixels.data, i)) return true;
  return false;
}

/** The smallest rectangle inside `rect` that holds everything drawn there; null when nothing is. */
export function inkBounds(pixels: PagePixels, rect: PageRect, pageHeight: number): PageRect | null {
  const r = pixelRect(pixels, rect, pageHeight);
  let minX = Infinity;
  let maxX = -1;
  let minY = Infinity;
  let maxY = -1;
  for (let y = r.topRow; y < r.bottomRow; y++) {
    for (let x = r.left, i = (y * pixels.width + r.left) * 4; x < r.right; x++, i += 4) {
      if (!isInk(pixels.data, i)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return {
    x0: minX / pixels.scale,
    x1: (maxX + 1) / pixels.scale,
    y0: pageHeight - (maxY + 1) / pixels.scale,
    y1: pageHeight - minY / pixels.scale,
  };
}

/**
 * Where the caption's own ink ends on the side of its figure. A label of the figure can sit closer to the caption
 * than a guess from the font size allows for, so the edge is the first blank row of pixels next to the caption.
 */
function captionEdge(pixels: PagePixels, page: PageLayout, caption: CaptionOnPage, side: Side): number {
  const line = side === 'above' ? caption.lines[0] : caption.lines[caption.lines.length - 1];
  const fs = line.fontSize;
  const left = Math.max(0, pixelFloor(line.x0 * pixels.scale));
  const right = Math.min(pixels.width, pixelCeil(line.x1 * pixels.scale));
  const rowOf = (y: number) => Math.round((page.height - y) * pixels.scale);
  if (side === 'above') {
    for (let row = rowOf(line.y + fs * 0.5); row >= rowOf(line.y + fs) && row >= 0; row--) {
      if (row < pixels.height && !rowHasInk(pixels, row, left, right)) return page.height - (row + 1) / pixels.scale;
    }
    return line.y + fs * 0.72;
  }
  for (let row = rowOf(line.y) + 1; row <= rowOf(line.y - fs * 0.6) && row < pixels.height; row++) {
    if (row >= 0 && !rowHasInk(pixels, row, left, right)) return page.height - row / pixels.scale;
  }
  return line.y - fs * DESCENT;
}

/**
 * Whether a line of text has the side of a frame next to it: a stroke as tall as the line that goes on past it, above
 * or below, which no letter of the line does (a bracket is as tall as the line and no taller). Such a line is a row of
 * a table, however much it reads like text of the paper.
 */
function fenced(pixels: PagePixels, pageHeight: number, band: Span, line: PageLine): boolean {
  const body = { y0: line.y - line.fontSize * 0.2, y1: line.y + line.fontSize * 0.7 };
  const spans = [
    { y0: bottom(line) - CLEAR, y1: body.y1 },
    { y0: body.y0, y1: top(line) + CLEAR },
  ].map((span) => pixelRect(pixels, { x0: band.x0, x1: band.x1, ...span }, pageHeight));
  for (const r of spans) {
    if (r.bottomRow - r.topRow < 4) continue;
    for (let x = r.left; x < r.right; x++) if (columnAllInk(pixels, x, r.topRow, r.bottomRow)) return true;
  }
  return false;
}

function columnAllInk(pixels: PagePixels, x: number, topRow: number, bottomRow: number): boolean {
  for (let y = topRow, i = (topRow * pixels.width + x) * 4; y < bottomRow; y++, i += pixels.width * 4) if (!isInk(pixels.data, i)) return false;
  return true;
}

/** What is drawn in a candidate, with a small white margin; null when it is too small to be a figure. */
function picture(pixels: PagePixels, rect: PageRect, pageHeight: number, reach?: Span): PageRect | null {
  const ink = inkBounds(pixels, rect, pageHeight);
  if (!ink || ink.y1 - ink.y0 < MIN_HEIGHT || ink.x1 - ink.x0 < MIN_WIDTH) return null;
  const limits = { x0: rect.x0, x1: rect.x1 };
  if (reach) {
    // a drawing that runs over the edge of the text is followed outwards, as long as it goes on without a gap
    const rows = pixelRect(pixels, { ...rect, y0: ink.y0, y1: ink.y1 }, pageHeight);
    const gap = Math.max(1, Math.round(2 * pixels.scale));
    const touches = 1.5 / pixels.scale;
    if (ink.x0 - rect.x0 <= touches && reach.x0 < rect.x0) {
      let last = pixelFloor(ink.x0 * pixels.scale);
      for (let x = last - 1, blank = 0; x >= Math.max(0, pixelFloor(reach.x0 * pixels.scale)) && blank < gap; x--) {
        if (columnHasInk(pixels, x, rows.topRow, rows.bottomRow)) {
          last = x;
          blank = 0;
        } else blank++;
      }
      ink.x0 = last / pixels.scale;
      limits.x0 = reach.x0;
    }
    if (rect.x1 - ink.x1 <= touches && reach.x1 > rect.x1) {
      let last = pixelCeil(ink.x1 * pixels.scale) - 1;
      for (let x = last + 1, blank = 0; x < Math.min(pixels.width, pixelCeil(reach.x1 * pixels.scale)) && blank < gap; x++) {
        if (columnHasInk(pixels, x, rows.topRow, rows.bottomRow)) {
          last = x;
          blank = 0;
        } else blank++;
      }
      ink.x1 = (last + 1) / pixels.scale;
      limits.x1 = reach.x1;
    }
  }
  return {
    x0: Math.max(limits.x0, ink.x0 - PAD),
    x1: Math.min(limits.x1, ink.x1 + PAD),
    y0: Math.max(rect.y0, ink.y0 - PAD),
    y1: Math.min(rect.y1, ink.y1 + PAD),
  };
}

/** The height (PDF y) in the middle of the widest blank strip that has something drawn on both sides of it. */
function widestGap(pixels: PagePixels, rect: PageRect, pageHeight: number): number | null {
  const r = pixelRect(pixels, rect, pageHeight);
  const rows: boolean[] = [];
  for (let y = r.topRow; y < r.bottomRow; y++) rows.push(rowHasInk(pixels, y, r.left, r.right));
  const firstInk = rows.indexOf(true);
  const lastInk = rows.lastIndexOf(true);
  let best: { start: number; length: number } | null = null;
  let run = 0;
  for (let i = firstInk + 1; i < lastInk; i++) {
    if (rows[i]) {
      run = 0;
      continue;
    }
    run++;
    if (!best || run > best.length) best = { start: i - run + 1, length: run };
  }
  if (!best || best.length < 3 * pixels.scale) return null;
  const row = r.topRow + best.start + best.length / 2;
  return pageHeight - row / pixels.scale;
}

const overlaps = (a: PageRect, b: PageRect) => {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return false;
  const smaller = Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0));
  return w * h > smaller * 0.5;
};

// ---------------------------------------------------------------------------
// Which side of its caption a figure is on
// ---------------------------------------------------------------------------

interface Option {
  caption: CaptionOnPage;
  above: RegionCandidate;
  below: RegionCandidate;
  valid: Record<Side, boolean>;
}

/** Both sides of every caption of the page, cut at the caption's own ink, and whether anything is drawn there. */
function optionsOf(page: PageLayout, pixels: PagePixels): Option[] {
  const out: Option[] = [];
  for (const caption of page.captions) {
    if (!caption.lines.length) continue;
    const [above, below] = regionCandidates(page, caption);
    above.rect.y0 = captionEdge(pixels, page, caption, 'above');
    above.rect.y1 = Math.max(above.rect.y0, above.rect.y1);
    below.rect.y1 = captionEdge(pixels, page, caption, 'below');
    below.rect.y0 = Math.min(below.rect.y0, below.rect.y1);
    for (const c of [above, below]) {
      // the text at the far edge stands inside a frame: it belongs to the table, and so the table goes on behind it
      while (c.beyond.length && fenced(pixels, page.height, c.rect, c.beyond[0].line)) {
        const next = c.beyond.shift()!;
        if (c.side === 'above') c.rect.y1 = Math.max(c.rect.y0, next.edge);
        else c.rect.y0 = Math.min(c.rect.y1, next.edge);
        c.interiorLines = next.interiorLines;
      }
    }
    out.push({
      caption,
      above,
      below,
      valid: {
        above: !!picture(pixels, above.rect, page.height, above.reach),
        below: !!picture(pixels, below.rect, page.height, below.reach),
      },
    });
  }
  return out;
}

/**
 * What this page says about where the paper puts its captions: one vote per caption that has something drawn on one
 * side only. A paper keeps to one habit (tables under their caption, or over it), and a table between two others has
 * a table on both sides, so the pages are asked first and the answer is used for every caption.
 */
export function sideVotes(page: PageLayout, pixels: PagePixels): SideVotes {
  const votes: SideVotes = { figure: { above: 0, below: 0 }, table: { above: 0, below: 0 } };
  for (const o of optionsOf(page, pixels)) {
    if (o.valid.above === o.valid.below) continue;
    const side: Side = o.valid.above ? 'above' : 'below';
    if (o.caption.kind === 'table' && o[side].interiorLines < 2) continue; // a table has cells
    votes[o.caption.kind][side]++;
  }
  return votes;
}

/** The side most captions of the paper have their figure on; a figure is above its caption unless the paper says no. */
export function preferredSides(votes: SideVotes[]): SidePreference {
  const sum = (kind: 'figure' | 'table', side: Side) => votes.reduce((n, v) => n + v[kind][side], 0);
  const pick = (kind: 'figure' | 'table'): Side | undefined => {
    const a = sum(kind, 'above');
    const b = sum(kind, 'below');
    return a > b ? 'above' : b > a ? 'below' : undefined;
  };
  return { figure: pick('figure') ?? 'above', table: pick('table') };
}

/**
 * The rectangle to cut out of the page for each caption that has something drawn next to it. Every caption looks on
 * the side the paper's captions are on (`prefer`); without that, a figure above itself and a table on the side that
 * holds more cells. A caption with nothing on its side takes the other side only if no other caption has it. A table
 * under its caption directly over a figure shares the space with it at the widest gap between the two.
 */
export function chooseRegions(page: PageLayout, pixels: PagePixels, prefer: SidePreference = {}): Map<string, PageRect> {
  const options = optionsOf(page, pixels);
  const picked: Array<{ option: Option; side: Side; rect: PageRect; reach: Span }> = [];
  const take = (o: Option, side: Side) => picked.push({ option: o, side, rect: { ...o[side].rect }, reach: o[side].reach });
  const sideFor = (o: Option): Side => {
    const wanted = prefer[o.caption.kind];
    if (wanted) return wanted;
    if (o.caption.kind === 'figure') return 'above';
    if (o.valid.above !== o.valid.below) return o.valid.above ? 'above' : 'below';
    return o.below.interiorLines > o.above.interiorLines ? 'below' : 'above';
  };
  const waiting: Array<{ option: Option; side: Side }> = [];
  for (const o of options) {
    const side = sideFor(o);
    if (o.valid[side]) take(o, side);
    else waiting.push({ option: o, side: side === 'above' ? 'below' : 'above' });
  }
  for (const w of waiting) {
    if (!w.option.valid[w.side]) continue;
    if (picked.some((p) => overlaps(p.rect, w.option[w.side].rect))) continue;
    take(w.option, w.side);
  }

  // one caption looks down, the other up, and they found the same space
  for (const upper of picked) {
    for (const lower of picked) {
      if (upper === lower || upper.side !== 'below' || lower.side !== 'above' || !overlaps(upper.rect, lower.rect)) continue;
      const shared = {
        x0: Math.max(upper.rect.x0, lower.rect.x0),
        x1: Math.min(upper.rect.x1, lower.rect.x1),
        y0: Math.max(upper.rect.y0, lower.rect.y0),
        y1: Math.min(upper.rect.y1, lower.rect.y1),
      };
      const split = widestGap(pixels, shared, page.height);
      if (split === null) continue;
      upper.rect.y0 = split;
      lower.rect.y1 = split;
    }
  }

  const out = new Map<string, PageRect>();
  for (const p of picked) {
    const rect = picture(pixels, p.rect, page.height, p.reach);
    if (rect) out.set(p.option.caption.id, rect);
  }
  return out;
}
