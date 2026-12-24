// The words printed inside a figure or a table on a PDF page (FigureTableBox, PDF route).
//
// The picture of a table shows its numbers to the reader, but the model that writes the card's takeaway reads text.
// So the text runs that lie inside the picture are read off the page, line by line. In a table the cells of a line
// are put into columns, so that an empty cell stays empty and a number stays under its head.
//
// A column is made by cells that stand under one another: the middle of one lies within the width of the other.
// That holds for cells set flush left, flush right or centred, and it does not hold for the two things that would
// blur the columns if every printed stretch counted: a cell that spans several columns (a head over two of them, a
// remark across a row), which is left out first, and two wide heads of neighbouring columns that overlap a little.
//
// What is read is handed to a model as the content of the table, so a sign must not turn into something else on the
// way: a symbol the font does not name is kept as a mark that says so, and the cross of a dingbats font is not the
// digit that has its code.
//
// Geometry on plain numbers only; which rectangle of the page the picture is, is the caller's to say.
import type { PageRect } from './figureRegions';

/** A run of text as PDF.js reports it, in PDF points from the bottom left of the page: `y` is the baseline. */
export interface TextRun {
  text: string;
  x0: number;
  x1: number;
  y: number;
  fontSize: number;
  /** The font the run is set in, as the page names it (any name will do: it only tells the fonts of a page apart). */
  font?: string;
}

/** The longest text kept for one figure: room for a table that fills a page, and still a small part of a prompt. */
export const PRINTED_TEXT_LIMIT = 4000;

/**
 * A gap wider than this many font sizes sets two cells of a line apart. A word space is a third of one, and somewhat
 * more between two fonts (0.43 before small capitals); PDF.js itself hands on as one run what stands closer than this.
 */
const CELL_GAP = 0.5;
/** Runs closer than this many font sizes are one word: an index, a letter set in another font. */
const TOUCH = 0.15;
/** An exponent or an index is set in type at most this much of the size of what it belongs to ... */
const SCRIPT_SIZE = 0.85;
/** ... and stands this many font sizes above its baseline, or this many below. */
const RAISED = 0.2;
const LOWERED = 0.1;

/** What stands for a symbol that could not be read off the page. */
export const UNREADABLE = '\uFFFD';
/** The bare code of a symbol whose font does not say what it is: PDF.js hands it on as a control character. */
const BARE_CODE = /[\u0000-\u0008\u000B-\u001F\u007F]/g;
/** Private use: the pieces a font builds a tall bracket from. They stand for no character. */
const NO_CHARACTER = /[\uE000-\uF8FF]/g;
/** The check marks and crosses of a dingbats font (✓ ✔ ✕ ✖ ✗ ✘) have the codes of these digits. */
const MARK_CODE = /^[3-8]$/;

/**
 * The text of a run for reading what is printed in a figure. A run that is nothing but bare codes is a symbol (the
 * plus-minus between two numbers, the minus sign before one) and keeps a mark for each; the text of the paper drops
 * such a code, because inside a word it is what some fonts mean a space by.
 */
export function symbolMarks(str: string): string {
  const marked = str.replace(BARE_CODE, UNREADABLE);
  return marked !== str && !str.replace(BARE_CODE, '').trim() ? marked : str;
}

interface Span {
  x0: number;
  x1: number;
}

interface Cell extends Span {
  runs: TextRun[];
}

function inside(r: TextRun, rect: PageRect): boolean {
  const x = (r.x0 + r.x1) / 2;
  const y = r.y + r.fontSize * 0.3;
  return x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1;
}

/**
 * The runs of a cell as text: a space where there is one on the page, "^" before an exponent and "_" before an
 * index (ten to the twentieth is 10^20, not 1020).
 */
function words(runs: TextRun[]): string {
  let text = '';
  let prev: TextRun | null = null;
  for (const r of runs) {
    if (prev) {
      const script = r.fontSize <= prev.fontSize * SCRIPT_SIZE;
      const mark = !script ? '' : r.y - prev.y > prev.fontSize * RAISED ? '^' : prev.y - r.y > prev.fontSize * LOWERED ? '_' : '';
      if (mark && /\S$/.test(text)) text += mark;
      else if (r.x0 - prev.x1 > prev.fontSize * TOUCH && !text.endsWith(' ') && !r.text.startsWith(' ')) text += ' ';
    }
    text += r.text;
    prev = r;
  }
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The fonts of the page that print marks and no text. A check mark or a cross set in a dingbats font comes off the
 * page as the digit that has its code, a cross as 7 and a check mark as 3. Such a font prints nothing on the page
 * but single digits of that range, more than one of them, and none of them as the exponent or the index of what
 * stands next to it (smaller type, set against a run of larger type).
 */
function markFonts(lines: TextRun[][]): Set<string> {
  const fonts = new Map<string, { marks: number; text: boolean }>();
  for (const line of lines) {
    for (const r of line) {
      if (!r.font || !r.text.trim()) continue;
      const script = line.some((o) => r.fontSize <= o.fontSize * SCRIPT_SIZE && Math.max(o.x0, r.x0) - Math.min(o.x1, r.x1) <= o.fontSize * TOUCH * 2);
      const font = fonts.get(r.font) ?? { marks: 0, text: false };
      if (MARK_CODE.test(r.text.trim()) && !script) font.marks++;
      else font.text = true;
      fonts.set(r.font, font);
    }
  }
  return new Set([...fonts].filter(([, font]) => font.marks >= 2 && !font.text).map(([name]) => name));
}

/** The pieces of a line (runs from left to right) that stand apart from each other. */
function cellsOf(runs: TextRun[]): Cell[] {
  const cells: Cell[] = [];
  for (const r of runs) {
    const last = cells[cells.length - 1];
    if (last && r.x0 - last.x1 <= Math.max(r.fontSize, last.runs[last.runs.length - 1].fontSize) * CELL_GAP) {
      last.runs.push(r);
      last.x1 = Math.max(last.x1, r.x1);
    } else cells.push({ x0: r.x0, x1: r.x1, runs: [r] });
  }
  return cells;
}

/** By more than a hair: the cells of two neighbouring columns may touch. */
const overlap = (a: Span, b: Span) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1;
const middleWithin = (a: Span, b: Span) => (a.x0 + a.x1) / 2 >= b.x0 && (a.x0 + a.x1) / 2 <= b.x1;

/**
 * The columns of a table, from left to right. Lines of one piece (a title across the table, a note) have no say,
 * and neither has a cell that lies over two cells of another line. Of the rest, cells that stand under one another
 * make a column. Fewer than two such columns is no table, and the lines are then read as they are.
 */
function columnsOf(rows: Cell[][]): Span[] {
  const multi = rows.filter((cells) => cells.length >= 2);
  // the widest first: a cell under a spanning one lies over it and its neighbour, and is no spanning cell for that
  const spanning = new Set<Cell>();
  const byWidth = multi.flatMap((row) => row.map((cell) => ({ cell, row }))).sort((a, b) => b.cell.x1 - b.cell.x0 - (a.cell.x1 - a.cell.x0));
  for (const { cell, row } of byWidth) {
    if (multi.some((other) => other !== row && other.filter((o) => !spanning.has(o) && overlap(o, cell)).length >= 2)) spanning.add(cell);
  }
  const cells = multi.flat().filter((c) => !spanning.has(c));
  // groups of cells that stand under one another
  const group = cells.map((_, i) => i);
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])));
  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      if (middleWithin(cells[i], cells[j]) || middleWithin(cells[j], cells[i])) group[find(i)] = find(j);
    }
  }
  const members = new Map<number, Cell[]>();
  cells.forEach((c, i) => members.set(find(i), [...(members.get(find(i)) ?? []), c]));
  const found = [...members.values()]
    .filter((m) => m.length >= 2)
    .map((m) => ({ x0: Math.min(...m.map((c) => c.x0)), x1: Math.max(...m.map((c) => c.x1)) }))
    .sort((a, b) => a.x0 - b.x0);
  const columns: Span[] = [];
  for (const c of found) {
    const last = columns[columns.length - 1];
    if (last && overlap(last, c)) last.x1 = Math.max(last.x1, c.x1);
    else columns.push(c);
  }
  if (columns.length < 2) return columns;
  // in a table, a cell that lies in none of these columns has one of its own (a head over a column of spanning cells)
  for (const m of members.values()) {
    if (m.length === 1 && !columns.some((c) => overlap(c, m[0]))) columns.push({ x0: m[0].x0, x1: m[0].x1 });
  }
  return columns.sort((a, b) => a.x0 - b.x0);
}

/** The column a cell begins in, or the next one if it reaches into that; else the one it is nearest to. */
function columnOf(cell: Span, columns: Span[]): number {
  const i = columns.findIndex((c) => c.x1 > cell.x0);
  if (i >= 0 && cell.x1 > columns[i].x0) return i;
  const x = (cell.x0 + cell.x1) / 2;
  const distance = (c: Span) => (x < c.x0 ? c.x0 - x : x > c.x1 ? x - c.x1 : 0);
  return columns.reduce((best, c, at) => (distance(c) < distance(columns[best]) ? at : best), 0);
}

/** One line as text: its cells in their columns, or just set apart when the lines stand in no columns. */
function lineOf(cells: Cell[], columns: Span[]): string {
  if (cells.length < 2 || columns.length < 2) return cells.map((c) => words(c.runs)).join(' | ');
  const slots: TextRun[][] = columns.map(() => []);
  for (const cell of cells) slots[columnOf(cell, columns)].push(...cell.runs);
  const texts = slots.map(words);
  while (texts.length && !texts[texts.length - 1]) texts.pop();
  return texts.join(' | ');
}

/**
 * The text printed inside `rect`, from the top down, one line of the page per line. Where a line has several cells
 * they are separated by " | ". In a table every cell stands in its column, so an empty cell shows as nothing between
 * two bars, and a symbol no font names shows as a mark. In a drawing the labels of a line are only set apart, and a
 * bare code is taken for what it mostly is there, the space of the drawing's own font. `lines` are the runs of the
 * page grouped by baseline. Null when nothing is printed there.
 */
export function printedText(lines: TextRun[][], rect: PageRect, kind: 'figure' | 'table', limit = PRINTED_TEXT_LIMIT): string | null {
  const table = kind === 'table';
  const marks = markFonts(lines);
  const read = (r: TextRun): TextRun => {
    const text = (table ? r.text : r.text.replaceAll(UNREADABLE, ' ')).replace(NO_CHARACTER, '');
    return { ...r, text: r.font && marks.has(r.font) ? text.replace(/[3-8]/g, (c) => String.fromCharCode(0x2700 + c.charCodeAt(0) - 0x20)) : text };
  };
  const rows = lines
    .map((line) => line.map(read).filter((r) => r.text.trim() && inside(r, rect)).sort((a, b) => a.x0 - b.x0))
    .filter((line) => line.length)
    .sort((a, b) => Math.max(...b.map((r) => r.y)) - Math.max(...a.map((r) => r.y)))
    .map(cellsOf);
  const columns = table ? columnsOf(rows) : [];
  const out: string[] = [];
  let length = 0;
  for (const cells of rows) {
    const text = lineOf(cells, columns);
    if (!text.trim()) continue;
    // every line that is taken leaves room for the mark that says there was more
    const taken = length + (out.length ? 1 : 0) + text.length;
    if (taken + 2 > limit) {
      out.push('…');
      break;
    }
    out.push(text);
    length = taken;
  }
  return out.length ? out.join('\n') : null;
}
