// Local PDF → ParsedPaper with single / two-column reflow by text-run X/Y (route A; unpdf = PDF.js).
//
// Per page: text runs → line segments (split at wide horizontal gaps, so the two columns never merge) →
// vertical zones separated by full-width segments → inside a zone, left column top-to-bottom, then right column.
// Lines are then joined into paragraphs (gap / indent / short-last-line rules, continued across columns and pages),
// headings, captions ("Figure 3:"), display equations and the reference list are recognised.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { extractTextItems, getDocumentProxy, getMeta, renderPageAsImage } from 'unpdf';
import { emptyPaperMeta } from '../../shared/factories';
import type { ParsedFigure, ParsedParagraph, ParsedPaper, ParsedReference } from '../../shared/types';
import { PaperParseError } from './errors';
import {
  chooseRegions,
  pixelRect,
  preferredSides,
  sideVotes,
  type LineRole,
  type PageLayout,
  type PageLine,
  type PagePixels,
  type SideVotes,
} from './figureRegions';
import { printedText, symbolMarks, type TextRun } from './figureText';
import { extractArxivId, extractDoi, findCitationMentions, parseReferenceText } from './references';

interface Run {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  /** The font the run is set in, as PDF.js names it; only read where the text printed in a figure is. */
  font?: string;
}

export interface Segment {
  text: string;
  x0: number;
  x1: number;
  y: number;
  fontSize: number;
  page: number;
  /** 'L' left column, 'R' right column, 'F' full width / single column. */
  col: 'L' | 'R' | 'F';
}

const MIN_TOTAL_CHARS = 200;
const MIN_CHARS_PER_PAGE = 40;

/** NFKC (ligatures, math alphanumerics) and TeX-style accents that PDF.js emits before the letter ("T ̈ackstr ̈om"). */
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, ' ') // control characters some fonts map spaces to
    .replace(/ ?([\u0300-\u036f]) ?([A-Za-z\u0131])/g, (_m, mark: string, ch: string) => (ch === '\u0131' ? 'i' : ch) + mark)
    .normalize('NFC');

// ---------------------------------------------------------------------------
// Lines and columns
// ---------------------------------------------------------------------------

/** The runs of a page that carry text, ligatures and accents put right; without the arXiv stamp in the margin. */
function textRuns(runs: Run[]): Run[] {
  return runs
    .filter((r) => r.str.trim() && r.fontSize > 0)
    .filter((r) => !/^arXiv:\d{4}\.\d{4,5}v\d+\s+\[/.test(r.str.trim())) // arXiv side stamp
    .map((r) => ({ ...r, str: normalize(r.str) }));
}

/** The runs of one page grouped by baseline; a sub- or superscript goes with the line it belongs to. */
function baselineLines(items: Run[]): Run[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Run[][] = [];
  for (const it of sorted) {
    const line = lines.find((l) => Math.abs(l[0].y - it.y) <= Math.max(1.5, it.fontSize * 0.3));
    if (line) line.push(it);
    else lines.push([it]);
  }
  // sub- / superscripts (smaller font, shifted baseline) belong to the line of the run they touch horizontally
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const host = lines.find(
      (other) =>
        other !== line &&
        line.every((s) =>
          other.some(
            (r) =>
              s.fontSize < r.fontSize * 0.9 &&
              Math.abs(s.y - r.y) < r.fontSize * 0.7 &&
              line.some((t) => Math.abs(t.x - (r.x + r.width)) < 1.5 || Math.abs(r.x - (t.x + t.width)) < 1.5),
          ),
        ),
    );
    if (host) {
      host.push(...line);
      lines.splice(i, 1);
    }
  }
  return lines;
}

/** Group the runs of one page into line segments. A horizontal gap wider than ~1.2 em starts a new segment. */
export function buildSegments(runs: Run[], page: number, pageWidth: number): Segment[] {
  const segments: Segment[] = [];
  for (const line of baselineLines(textRuns(runs))) {
    line.sort((a, b) => a.x - b.x);
    let cur: { runs: Run[]; x1: number } | null = null;
    const flush = () => {
      if (!cur) return;
      let text = '';
      let prevEnd = -Infinity;
      let prevSize = 10;
      for (const r of cur.runs) {
        const gap = r.x - prevEnd;
        if (text && gap > prevSize * 0.15 && !text.endsWith(' ') && !r.str.startsWith(' ')) text += ' ';
        text += r.str;
        prevEnd = r.x + r.width;
        prevSize = r.fontSize;
      }
      text = text.replace(/\s+/g, ' ').trim();
      if (text) {
        const x0 = cur.runs[0].x;
        const sizes = cur.runs.map((r) => r.fontSize).sort((a, b) => a - b);
        segments.push({
          text,
          x0,
          x1: cur.x1,
          y: Math.max(...cur.runs.map((r) => r.y)),
          fontSize: sizes[Math.floor(sizes.length / 2)],
          page,
          col: 'F',
        });
      }
      cur = null;
    };
    for (const r of line) {
      const end = r.x + r.width;
      // split at the column gutter (a gap that covers the page middle) or at very wide gaps (table cells, side notes)
      const gap = r.x - (cur?.x1 ?? r.x);
      const mid = pageWidth / 2;
      const coversMiddle = cur !== null && cur.x1 <= mid + 2 && r.x >= mid - 2;
      const eqNumber = /^\(\s*\d+[a-z]?\s*\)$/.test(r.str.trim()); // "(3)" stays with its equation
      if (cur && (coversMiddle ? gap > r.fontSize * 0.8 : !eqNumber && gap > r.fontSize * 3)) flush();
      if (!cur) cur = { runs: [r], x1: end };
      else {
        cur.runs.push(r);
        cur.x1 = Math.max(cur.x1, end);
      }
    }
    flush();
  }
  classifyColumns(segments, pageWidth);
  return segments;
}

/**
 * Decide whether the page is two-column: enough body segments sit entirely left of the middle and enough entirely
 * right of it. Segments crossing the middle are full width ('F').
 */
function classifyColumns(segments: Segment[], pageWidth: number) {
  const mid = pageWidth / 2;
  const tol = pageWidth * 0.01;
  // only body-like lines vote: long runs of text. Sub/superscripts, labels and short last lines do not.
  let left = 0;
  let right = 0;
  let full = 0;
  for (const s of segments) {
    if (s.text.length < 30 || s.x1 - s.x0 < pageWidth * 0.25) continue;
    if (s.x1 <= mid + tol) left++;
    else if (s.x0 >= mid - tol) right++;
    else full++;
  }
  // lines split at the gutter on the same baseline are the clearest sign of two columns
  const ys = new Map<number, { l: boolean; r: boolean }>();
  for (const s of segments) {
    const k = Math.round(s.y);
    const v = ys.get(k) ?? { l: false, r: false };
    if (s.x1 <= mid + tol) v.l = true;
    else if (s.x0 >= mid - tol) v.r = true;
    ys.set(k, v);
  }
  const paired = [...ys.values()].filter((v) => v.l && v.r).length;
  const twoColumn = (left >= 4 && right >= 4 && left + right > full) || (paired >= 3 && left + right >= full);
  for (const s of segments) {
    if (!twoColumn) s.col = 'F';
    else s.col = s.x1 <= mid + tol ? 'L' : s.x0 >= mid - tol ? 'R' : 'F';
  }
}

/** Reading order: zones between full-width segments; inside a zone, the left column then the right column. */
export function orderSegments(segments: Segment[]): Segment[] {
  const byY = [...segments].sort((a, b) => b.y - a.y || a.x0 - b.x0);
  const out: Segment[] = [];
  let zone: Segment[] = [];
  const flushZone = () => {
    out.push(...zone.filter((s) => s.col === 'L'), ...zone.filter((s) => s.col === 'R'));
    zone = [];
  };
  for (const s of byY) {
    if (s.col === 'F') {
      flushZone();
      out.push(s);
    } else zone.push(s);
  }
  flushZone();
  return out;
}

/**
 * Two floats side by side have their captions side by side too, and reading the page line by line weaves the two
 * captions (or a caption and the cells of the table next to it) into each other. This brings each caption's lines
 * together again: the lines under a caption's first line that are set like it and stand in its place come right
 * after it, and what stands beside them follows.
 */
function unweaveCaptions(lines: Segment[]): Segment[] {
  const out = [...lines];
  for (let i = 0; i < out.length; i++) {
    const first = out[i];
    if (!CAPTION_START.test(first.text)) continue;
    const fs = first.fontSize;
    const own = [first];
    const beside: Segment[] = [];
    let besideBeforeLast = 0; // how many of `beside` come before the caption's last line
    let end = i + 1;
    for (let j = i + 1; j < out.length; j++) {
      const l = out[j];
      const last = own[own.length - 1];
      if (l.page !== first.page || l.col !== first.col || last.y - l.y > fs * 3) break;
      const x0 = Math.min(...own.map((o) => o.x0));
      const x1 = Math.max(...own.map((o) => o.x1));
      if (l.x0 > x1 + fs || l.x1 < x0 - fs) {
        beside.push(l);
        continue;
      }
      const gap = last.y - l.y;
      const pitch = own.length > 1 ? own[0].y - own[1].y : null;
      const spaced = pitch === null ? gap > fs * 0.8 && gap <= fs * 1.6 : Math.abs(gap - pitch) < 1.5;
      const centred = Math.abs((l.x0 + l.x1) / 2 - (first.x0 + first.x1) / 2) < fs * 1.5;
      // set flush with the first line, centred under it, or (a hanging indent) flush with the caption's second line
      const placed = Math.abs(l.x0 - first.x0) < 2 || centred || (own.length > 1 && Math.abs(l.x0 - own[1].x0) < 2);
      if (!spaced || !placed || Math.abs(l.fontSize - fs) >= 0.3 || CAPTION_START.test(l.text)) break;
      own.push(l);
      besideBeforeLast = beside.length;
      end = j + 1;
    }
    if (besideBeforeLast) out.splice(i, end - i, ...own, ...beside.slice(0, besideBeforeLast));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Paragraphs
// ---------------------------------------------------------------------------

const HEADING_NAMES = /^(abstract|introduction|related work|background|conclusions?|discussion|acknowledg(e)?ments?|references|bibliography|appendix|limitations|experiments?|results|method(s|ology)?)$/i;
const NUMBERED_HEADING = /^((?:\d+|[A-Z])(?:\.\d+){0,3})\.?\s+([A-Z][^]*)$/;
const CAPTION_START = /^(Figure|Fig\.|Table)\s*(\d+|[A-Z]\.\d+)\s*[:.|]/i;
const EQUATION_NUMBER = /\(\s*\d+[a-z]?\s*\)$/;

function joinLines(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  if (/[A-Za-z]-$/.test(a) && /^[a-z]/.test(b)) {
    // "left-to-" + "right": a compound that already has a hyphen keeps it; "pre-" + "training" is a line-break split
    // that cannot be told apart from "pre-training" without a dictionary, so plain fragments are joined.
    const word = /(\S+)-$/.exec(a)?.[1] ?? '';
    return word.includes('-') ? a + b : a.slice(0, -1) + b;
  }
  return `${a} ${b}`;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

interface Block {
  kind: ParsedParagraph['kind'];
  text: string;
  page: number;
  headingLevel?: number;
  lines: Segment[];
}

function headingInfo(s: Segment, bodySize: number, colWidth: number, gapAbove: boolean): { level: number } | null {
  const text = s.text.trim();
  if (text.length > 100 || /[.,;:]$/.test(text) && !/^\d+(\.\d+)*\.?$/.test(text.split(' ')[0])) {
    if (!HEADING_NAMES.test(text.replace(/[.:]$/, ''))) return null;
  }
  const words = text.split(/\s+/).length;
  if (HEADING_NAMES.test(text.replace(/^(\d+|[A-Z])\.?\s+/, '').replace(/[.:]$/, '')) && words <= 4) {
    // "method" in small print is the head of a table column, not the Method section
    if (s.fontSize < bodySize * 0.85 || !/^[A-Z0-9]/.test(text)) return null;
    const num = /^(\d+(?:\.\d+)*)/.exec(text);
    return { level: num ? num[1].split('.').length : 1 };
  }
  const m = NUMBERED_HEADING.exec(text);
  if (m && words <= 12 && /[A-Za-z]{3,}/.test(m[2]) && (s.x1 - s.x0 < colWidth * 0.85 || gapAbove) && !/[.,;]$/.test(text) && !/^\d+\s*(%|x|×)/.test(text)) {
    const first = m[1];
    if (/^\d+$/.test(first) && Number(first) > 30) return null; // a number, not a section
    return { level: first.split('.').length };
  }
  if (s.fontSize >= bodySize * 1.08 && words <= 15 && !/[.,;]$/.test(text) && /[A-Za-z]{2}/.test(text)) return { level: 1 };
  return null;
}

function buildBlocks(lines: Segment[], pageWidth: number): Block[] {
  const body = lines.filter((l) => l.text.length > 20);
  const bodySize = median(body.map((l) => l.fontSize)) || 10;
  const twoCol = lines.some((l) => l.col !== 'F');
  const colWidth = twoCol ? pageWidth * 0.42 : pageWidth * 0.75;
  const fullRight = (l: Segment) => {
    const peers = lines.filter((p) => p.page === l.page && p.col === l.col && p.text.length > 30);
    return peers.length ? Math.max(...peers.map((p) => p.x1)) : l.x1;
  };
  const colLeft = (l: Segment) => {
    const peers = lines.filter((p) => p.page === l.page && p.col === l.col && p.text.length > 30);
    return peers.length ? median(peers.map((p) => p.x0)) : l.x0;
  };
  // per-page caches
  const rightCache = new Map<string, number>();
  const leftCache = new Map<string, number>();
  const key = (l: Segment) => `${l.page}|${l.col}`;
  const rightOf = (l: Segment) => rightCache.get(key(l)) ?? (rightCache.set(key(l), fullRight(l)), rightCache.get(key(l))!);
  const leftOf = (l: Segment) => leftCache.get(key(l)) ?? (leftCache.set(key(l), colLeft(l)), leftCache.get(key(l))!);

  // normal line pitch = the low end of the vertical gaps (paragraph breaks are the larger ones)
  const gaps = lines
    .slice(1)
    .map((l, i) => (l.page === lines[i].page && l.col === lines[i].col ? lines[i].y - l.y : 0))
    .filter((g) => g > bodySize * 0.6 && g < bodySize * 3)
    .sort((a, b) => a - b);
  const pitch = gaps.length ? gaps[Math.floor((gaps.length - 1) * 0.25)] : bodySize * 1.2;

  const blocks: Block[] = [];
  let cur: Block | null = null;
  const flush = () => {
    if (cur && cur.text.trim()) blocks.push(cur);
    cur = null;
  };

  lines.forEach((l, i) => {
    const prev = i > 0 ? lines[i - 1] : null;
    const gapAbove = !prev || prev.page !== l.page || prev.col !== l.col || prev.y - l.y > pitch * 1.3;
    // text with a neighbour on its baseline is a row of cells or labels, never a heading
    const beside = (o: Segment | null | undefined) => !!o && o.page === l.page && o.col === l.col && Math.abs(o.y - l.y) < 1.5;
    const heading = beside(prev) || beside(lines[i + 1]) ? null : headingInfo(l, bodySize, colWidth, gapAbove);
    // "... are shown in" / "Table 6. In this table, ..." is a sentence running on, not the caption of Table 6
    const runsOn =
      !!prev && prev.page === l.page && prev.col === l.col && !gapAbove && Math.abs(prev.fontSize - l.fontSize) < 0.3 &&
      rightOf(prev) - prev.x1 < bodySize * 1.5 && !ENDS_SENTENCE.test(prev.text);
    const caption = CAPTION_START.test(l.text) && !runsOn;
    const centered = Math.abs((l.x0 + l.x1) / 2 - (leftOf(l) + rightOf(l)) / 2) < bodySize * 2 && l.x1 - l.x0 < (rightOf(l) - leftOf(l)) * 0.8;
    const equation = EQUATION_NUMBER.test(l.text) && l.text.length < 160 && (centered || /[=∑∫≤≥∈]/.test(l.text));

    // a caption's own lines are never headings; a heading can follow a caption after a gap or in another size
    const captionGoesOn = cur?.kind === 'caption' && !!prev && !gapAbove && Math.abs(l.fontSize - prev.fontSize) < 0.3;
    if (heading && !captionGoesOn) {
      flush();
      const last = blocks[blocks.length - 1];
      const lastLine = last?.lines[last.lines.length - 1];
      if (
        last?.kind === 'heading' && lastLine && lastLine.page === l.page && lastLine.col === l.col &&
        Math.abs(lastLine.fontSize - l.fontSize) < 0.3 && l.fontSize > bodySize * 1.05 && lastLine.y - l.y < l.fontSize * 1.8
      ) {
        last.text = joinLines(last.text, l.text); // a heading wrapped over two lines
        last.lines.push(l);
        return;
      }
      blocks.push({ kind: 'heading', text: l.text, page: l.page, headingLevel: heading.level, lines: [l] });
      return;
    }
    if (caption) {
      flush();
      cur = { kind: 'caption', text: l.text, page: l.page, lines: [l] };
      return;
    }
    if (equation) {
      // an equation line ends the running paragraph; the text after it starts a new block
      flush();
      blocks.push({ kind: 'equation', text: l.text, page: l.page, lines: [l] });
      return;
    }

    let breakHere = !cur || !prev;
    if (cur && prev) {
      const samePlace = prev.page === l.page && prev.col === l.col;
      const gap = prev.y - l.y;
      const sizeChange = Math.abs(l.fontSize - prev.fontSize) > Math.max(0.6, bodySize * 0.12);
      const indented = l.x0 - leftOf(l) > bodySize * 0.8 && l.x0 - leftOf(l) < bodySize * 4;
      const prevShort = rightOf(prev) - prev.x1 > bodySize * 1.5;
      const prevEndsSentence = /[.?!:]["')\]]?$/.test(prev.text);
      if (sizeChange) breakHere = true;
      else if (samePlace) {
        if (gap > pitch * 1.45 || gap < -bodySize) breakHere = true;
        else if (indented && prevEndsSentence) breakHere = true;
        else if (prevShort && prevEndsSentence) breakHere = true;
        else if (cur.kind === 'caption' && gap > pitch * 1.2) breakHere = true;
        else if (cur.kind === 'caption') {
          // the table under a caption can be set in the caption's size and spacing: a line with a neighbour on its
          // baseline is a row of cells, and a caption's lines start where the caption does (or are centred under it)
          const first = cur.lines[0];
          const next = lines[i + 1];
          const row = !!next && next.page === l.page && next.col === l.col && Math.abs(next.y - l.y) < 1.5;
          const centred = Math.abs((l.x0 + l.x1) / 2 - (first.x0 + first.x1) / 2) < bodySize * 1.5;
          const offLeft = l.x0 < first.x0 - bodySize * 1.5 || l.x0 > first.x0 + bodySize * 8;
          if (row || (offLeft && !centred)) breakHere = true;
        }
      } else {
        // new column / page / zone: continue only when the previous line ran to the right edge mid-sentence
        const hyphenated = /[A-Za-z]-$/.test(prev.text);
        // a caption's last line can be classified as one column when it is short: keep it with the caption
        const captionTail =
          cur.kind === 'caption' && prev.page === l.page && gap > 0 && gap < pitch * 1.3 && Math.abs(l.x0 - prev.x0) < 2 &&
          Math.abs(l.fontSize - prev.fontSize) < 0.3;
        if (captionTail) {
          cur.text = joinLines(cur.text, l.text);
          cur.lines.push(l);
          return;
        }
        breakHere =
          prevShort ||
          cur.kind === 'caption' ||
          // a sentence goes on in the same size: a cell or label at the top of the next column is set in another
          Math.abs(l.fontSize - prev.fontSize) > 0.3 ||
          (hyphenated && !/^[a-z]/.test(l.text)) ||
          // a figure label at the top of the next column / page ("x", "relu") is not the rest of the sentence
          (l.text.length < 12 && !ENDS_SENTENCE.test(l.text)) ||
          (prevEndsSentence && (indented || !/^[a-z]/.test(l.text) && l.text.length < 40));
      }
    }
    if (breakHere) {
      flush();
      cur = { kind: 'text', text: l.text, page: l.page, lines: [l] };
    } else {
      cur!.text = joinLines(cur!.text, l.text);
      cur!.lines.push(l);
    }
  });
  flush();
  return cleanBlocks(blocks);
}

const ENDS_SENTENCE = /[.?!:;]["'”’)\]]?$/;

/** Text left over from figure / table interiors: short, unpunctuated fragments or mostly non-letters. */
function isNoise(b: Block): boolean {
  if (b.kind !== 'text') return false;
  const t = b.text;
  const letters = (t.match(/[A-Za-z]/g) ?? []).length;
  if (t.length < 200 && letters < t.replace(/\s/g, '').length * 0.5) return true;
  if (/[A-Za-z]-$/.test(t)) return false;
  if (t.length < 100 && !/[.?!:;,]/.test(t)) return true; // diagram labels
  // table interiors: mostly numeric tokens and almost no sentences
  const tokens = t.split(/\s+/);
  const numeric = tokens.filter((w) => /^[(\[]?[-+±]?[\d.,%/]+[kKMBx×]?[)\]]?$/.test(w)).length;
  const sentences = (t.match(/[a-z]{2,}[.?!](\s|$)/g) ?? []).length;
  if (tokens.length >= 8 && numeric / tokens.length > 0.3 && sentences <= 1) return true;
  const avgLine = t.length / b.lines.length;
  return (t.length < 60 && !ENDS_SENTENCE.test(t)) || (avgLine < 18 && t.length < 400);
}

/**
 * Re-join paragraphs interrupted by a figure, a caption or a column / page change ("... language model-" + "ing
 * ..."), then drop figure-interior noise.
 */
function cleanBlocks(blocks: Block[]): Block[] {
  const noise = blocks.map(isNoise);
  const out: Block[] = [];
  const merged = new Set<number>();
  for (let i = 0; i < blocks.length; i++) {
    if (merged.has(i) || noise[i]) continue;
    const b = { ...blocks[i], lines: [...blocks[i].lines] };
    if (b.kind === 'text' || b.kind === 'caption') {
      for (;;) {
        if (ENDS_SENTENCE.test(b.text)) break;
        const size = b.lines[b.lines.length - 1].fontSize;
        const sameSize = (k: number) => Math.abs(blocks[k].lines[0].fontSize - size) < 0.5;
        let j = i + 1;
        // skip figure noise, captions and differently sized text (footnotes) that interrupt the paragraph
        const skippable = (k: number) =>
          noise[k] || merged.has(k) || (b.kind === 'text' && blocks[k].kind === 'caption') || (blocks[k].kind === 'text' && !sameSize(k));
        while (j < blocks.length && j < i + 60 && skippable(j)) j++;
        const next = blocks[j];
        if (!next || next.kind !== 'text' || !sameSize(j)) break;
        // continue when the next block starts lower-case, or this one stops mid-sentence after a word
        if (!/^[a-z(]/.test(next.text) && !/[a-z,]$/.test(b.text)) break;
        b.text = joinLines(b.text, next.text);
        b.lines.push(...next.lines);
        merged.add(j);
      }
    }
    out.push(b);
  }
  return out;
}

// ---------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------

function splitReferenceEntries(lines: Segment[]): string[] {
  if (!lines.length) return [];
  const numbered = lines.filter((l) => /^\[\d+\]/.test(l.text)).length >= Math.min(3, lines.length / 4);
  const dotNums = lines.map((l) => /^(\d{1,3})\.\s/.exec(l.text)?.[1]).filter(Boolean).map(Number);
  const numberedDot = !numbered && dotNums.length >= Math.min(3, lines.length / 4) && dotNums[0] === 1 && dotNums[1] === 2;
  const entries: string[] = [];
  let cur = '';
  const push = () => {
    if (cur.trim()) entries.push(cur.trim());
    cur = '';
  };
  if (numbered || numberedDot) {
    for (const l of lines) {
      const n = numbered ? /^\[(\d+)\]/.exec(l.text) : /^(\d{1,3})\.\s/.exec(l.text);
      if (n && (numbered || Number(n[1]) === entries.length + (cur.trim() ? 2 : 1))) push();
      cur = joinLines(cur, l.text);
    }
    push();
    return entries;
  }
  // author-year lists: hanging indent (continuation lines are indented) or vertical gaps between entries
  const leftByCol = new Map<string, number>();
  for (const l of lines) {
    const k = `${l.page}|${l.col}`;
    leftByCol.set(k, Math.min(leftByCol.get(k) ?? Infinity, l.x0));
  }
  const size = median(lines.map((l) => l.fontSize)) || 9;
  const pitch = median(lines.slice(1).map((l, i) => lines[i].y - l.y).filter((g) => g > 0 && g < size * 3)) || size * 1.2;
  lines.forEach((l, i) => {
    const prev = lines[i - 1];
    const atLeft = l.x0 - (leftByCol.get(`${l.page}|${l.col}`) ?? l.x0) < size * 0.5;
    const hanging = lines.some((x) => x.x0 - (leftByCol.get(`${x.page}|${x.col}`) ?? x.x0) > size * 0.8);
    const gapBreak = prev && prev.page === l.page && prev.col === l.col && prev.y - l.y > pitch * 1.35;
    const prevEnds = prev ? /[.]$/.test(prev.text) : true;
    if (!prev || (hanging ? atLeft && (prevEnds || gapBreak) : gapBreak || (prevEnds && atLeft && /^[A-Z]/.test(l.text)))) push();
    cur = joinLines(cur, l.text);
  });
  push();
  return entries;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export interface PdfParseOptions {
  /** Directory for extracted figure images (figures/<id>.png). Omit to skip image extraction. */
  destDir?: string;
  fallbackTitle?: string;
}

export async function parsePdfFile(filePath: string, options: PdfParseOptions = {}): Promise<ParsedPaper> {
  let data: Buffer;
  try {
    data = await readFile(filePath);
  } catch (error) {
    throw new PaperParseError('UNSUPPORTED_FORMAT', '无法读取上传的文件。', { cause: error });
  }
  return parsePdfBuffer(new Uint8Array(data), options);
}

export async function parsePdfBuffer(data: Uint8Array, options: PdfParseOptions = {}): Promise<ParsedPaper> {
  if (!(data[0] === 0x25 && data[1] === 0x50 && data[2] === 0x44 && data[3] === 0x46)) {
    throw new PaperParseError('UNSUPPORTED_FORMAT', '这不是 PDF 文件，请上传 PDF。');
  }
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  let items: Awaited<ReturnType<typeof extractTextItems>>;
  try {
    pdf = await getDocumentProxy(data.slice());
    items = await extractTextItems(pdf);
  } catch (error) {
    const name = (error as { name?: string }).name ?? '';
    if (name === 'PasswordException') {
      throw new PaperParseError('EMPTY_OR_SCANNED_PDF', '这份 PDF 已加密，无法读取文字层。请先移除密码保护再上传。', { cause: error });
    }
    throw new PaperParseError('UNSUPPORTED_FORMAT', '无法读取这份 PDF，文件可能已损坏。', { cause: error });
  }

  const pageCount = items.totalPages;
  const pageWidths: number[] = [];
  const pageHeights: number[] = [];
  /** Lower-left corner of each page in the PDF's own coordinates, and whether the page is shown upright. */
  const pageOrigins: Array<{ x: number; y: number; upright: boolean }> = [];
  for (let p = 1; p <= pageCount; p++) {
    const page = await pdf.getPage(p);
    const [x0, y0, x1, y1] = page.view;
    pageWidths.push(x1 - x0);
    pageHeights.push(y1 - y0);
    pageOrigins.push({ x: x0, y: y0, upright: (page.rotate ?? 0) % 360 === 0 });
  }

  const totalChars = items.items.flat().reduce((n, it) => n + it.str.replace(/\s+/g, '').length, 0);
  if (totalChars < MIN_TOTAL_CHARS || totalChars / Math.max(1, pageCount) < MIN_CHARS_PER_PAGE) {
    throw new PaperParseError(
      'EMPTY_OR_SCANNED_PDF',
      '这份 PDF 没有可用的文字层（可能是扫描件或图片 PDF），暂时无法解析。请换一份带文字的 PDF，或先用 OCR 工具识别后再上传。',
    );
  }

  // side stamp before it is filtered out: arXiv id
  const stamp = items.items.flat().map((it) => it.str).find((s) => /^arXiv:\d{4}\.\d{4,5}v\d+/.test(s.trim()));

  const ordered: Segment[] = [];
  /** Page numbers and running heads: not part of the paper's text, but a figure never covers them either. */
  const furniture: Segment[] = [];
  items.items.forEach((runs, i) => {
    const segs = buildSegments(runs, i + 1, pageWidths[i]);
    const h = pageHeights[i];
    // running heads / page numbers: digits-only lines near the top or bottom edge
    const isPageNumber = (s: Segment) => /^\d{1,4}$/.test(s.text) && (s.y < h * 0.08 || s.y > h * 0.94);
    furniture.push(...segs.filter(isPageNumber));
    ordered.push(...unweaveCaptions(orderSegments(segs.filter((s) => !isPageNumber(s)))));
  });
  furniture.push(...repeatedEdgeLines(ordered, pageHeights));

  const bodySize = median(ordered.filter((l) => l.text.length > 20).map((l) => l.fontSize)) || 10;
  const blocks = buildBlocks(ordered, median(pageWidths) || 612);
  // footnotes: smaller text in the bottom fifth of a page (they would split the running text)
  const isFootnote = (b: Block) =>
    b.kind === 'text' && b.lines[0].fontSize < bodySize * 0.92 && b.lines[0].y < (pageHeights[b.page - 1] ?? 792) * 0.22;

  // meta --------------------------------------------------------------------------
  const meta = emptyPaperMeta(options.fallbackTitle ?? '');
  const firstPage = ordered.filter((s) => s.page === 1);
  if (firstPage.length) {
    const top = firstPage.slice(0, 12);
    const maxSize = Math.max(...top.map((s) => s.fontSize));
    const titleLines = [];
    for (const s of firstPage) {
      if (Math.abs(s.fontSize - maxSize) < 0.5) titleLines.push(s.text);
      else if (titleLines.length) break;
    }
    const t = titleLines.join(' ').trim();
    if (t.length >= 8 && t.length <= 300) meta.title = t;
  }
  if (!meta.title || meta.title === options.fallbackTitle) {
    try {
      const info = (await getMeta(pdf)).info;
      const title = info.Title?.trim();
      if (title && title.length > 8 && !/\.(dvi|tex|pdf|docx?)$/i.test(title) && !/^untitled/i.test(title)) meta.title = title;
    } catch {
      /* optional */
    }
  }
  meta.arxivId = stamp ? extractArxivId(stamp.replace(/^arXiv:/, 'arXiv:')) : null;
  if (meta.arxivId) {
    meta.url = `https://arxiv.org/abs/${meta.arxivId}`;
    meta.year = 2000 + Number(meta.arxivId.slice(0, 2));
  }
  meta.doi = extractDoi(firstPage.map((s) => s.text).join(' '));

  // paragraphs, sections, references, captions ---------------------------------------------
  const paragraphs: ParsedParagraph[] = [];
  const figures: ParsedFigure[] = [];
  /** The lines of each figure's caption, to find the figure itself on the page. */
  const captionLines = new Map<string, Segment[]>();
  let referenceLines: Segment[] = [];
  let sectionPath: string[] = [];
  let inReferences = false;
  // front matter (title, authors, affiliations) = everything before the abstract on the first pages
  const abstractAt = blocks.findIndex((b) => b.page <= 2 && /^abstract\b/i.test(b.text));
  const introAt = blocks.findIndex((b) => b.kind === 'heading' && /^(1\.?\s+)?introduction$/i.test(b.text));
  const bodyStart = abstractAt >= 0 ? abstractAt : introAt >= 0 ? introAt : 0;
  for (const [i, b] of blocks.entries()) {
    if (i < bodyStart) {
      // keep a long unlabelled abstract that sits before "1 Introduction"
      if (!(abstractAt < 0 && b.kind === 'text' && b.text.length > 400)) continue;
      if (!sectionPath.length) {
        sectionPath = ['Abstract'];
        paragraphs.push({ index: paragraphs.length, kind: 'heading', text: 'Abstract', pageNumber: b.page, sectionPath: ['Abstract'], headingLevel: 1 });
      }
    }
    if (b.kind === 'heading') {
      const name = b.text.replace(/^(\d+|[A-Z])(\.\d+)*\.?\s+/, '').replace(/[.:]$/, '');
      if (/^(references|bibliography)$/i.test(name)) {
        inReferences = true;
        sectionPath = [b.text];
        continue;
      }
      // the list ends at an appendix heading: "Appendix", "A Proofs", "A. Details", "B.1 ...", set larger than the
      // references themselves (an author line such as "G. E. Hinton, ..." can look like a lettered heading)
      const refSize = median(referenceLines.map((r) => r.fontSize)) || 0;
      const appendixHeading =
        /^(appendix|supplementary)/i.test(b.text) ||
        (/^([A-Z]\.?\s|[A-Z]\.\d)/.test(b.text) && b.lines[0].fontSize > refSize * 1.08);
      if (inReferences && !appendixHeading) {
        // a false heading inside the reference list (e.g. a short title line): keep it as reference text
        referenceLines.push(...b.lines);
        continue;
      }
      inReferences = false;
      const level = Math.min(6, b.headingLevel ?? 1);
      sectionPath = [...sectionPath.slice(0, level - 1), b.text];
      paragraphs.push({ index: paragraphs.length, kind: 'heading', text: b.text, pageNumber: b.page, sectionPath: [...sectionPath], headingLevel: level });
      continue;
    }
    if (inReferences) {
      referenceLines.push(...b.lines);
      continue;
    }
    if (isFootnote(b)) continue;
    if (b.kind === 'caption') {
      const m = CAPTION_START.exec(b.text)!;
      const kind: 'figure' | 'table' = /^tab/i.test(m[1]) ? 'table' : 'figure';
      let id = `${kind === 'table' ? 'tab' : 'fig'}-${m[2]}`.replace(/[^A-Za-z0-9_-]/g, '-');
      if (!figures.some((f) => f.id === id)) {
        figures.push({
          id,
          kind,
          label: `${kind === 'table' ? 'Table' : 'Figure'} ${m[2]}`,
          caption: b.text.slice(m[0].length).trim(),
          pageNumber: b.page,
          imagePath: null,
          structuredData: null,
          cropRect: null,
        });
        captionLines.set(id, captionRun(b.lines));
      } else id = '';
    }
    let text = b.text;
    if (/^abstract[.:—-]?\s/i.test(text) && sectionPath.length === 0) {
      sectionPath = ['Abstract'];
      paragraphs.push({ index: paragraphs.length, kind: 'heading', text: 'Abstract', pageNumber: b.page, sectionPath: ['Abstract'], headingLevel: 1 });
      text = text.replace(/^abstract[.:—-]?\s*/i, '');
    }
    paragraphs.push({ index: paragraphs.length, kind: b.kind, text, pageNumber: b.page, sectionPath: [...sectionPath] });
  }

  const references: ParsedReference[] = splitReferenceEntries(referenceLines).map((raw, i) => {
    const num = /^\[(\d+)\]/.exec(raw) ?? /^(\d+)\.\s/.exec(raw);
    const index = num ? Number(num[1]) : i + 1;
    return parseReferenceText(raw, index);
  });

  const abstractParas = paragraphs.filter((p) => p.kind === 'text' && p.sectionPath[0] === 'Abstract');
  meta.abstract = abstractParas.map((p) => p.text).join('\n\n') || null;
  if (!meta.title) meta.title = paragraphs.find((p) => p.kind === 'heading')?.text ?? '';

  if (options.destDir && figures.length) {
    // what the parser took each line for; the page-level code decides from that and from how the line sits on the page
    const roles = new Map<Segment, LineRole>();
    for (const b of blocks) {
      const role: LineRole = b.kind === 'heading' || b.kind === 'caption' || b.kind === 'equation' ? b.kind : 'text';
      for (const l of b.lines) roles.set(l, role);
    }
    // the title block (title, authors, affiliations, e-mail): a figure under it does not reach into it
    const firstBodyLine = bodyStart > 0 ? ordered.indexOf(blocks[bodyStart].lines[0]) : 0;
    for (const l of ordered.slice(0, Math.max(0, firstBodyLine))) if (l.fontSize >= bodySize * 0.9) roles.set(l, 'furniture');
    for (const l of furniture) roles.set(l, 'furniture');

    const layouts = new Map<number, PageLayout>();
    for (const fig of figures) {
      const lines = captionLines.get(fig.id);
      const page = fig.pageNumber;
      if (!lines?.length || page == null || !pageOrigins[page - 1]?.upright) continue;
      const origin = pageOrigins[page - 1];
      const toLine = (s: Segment): PageLine => ({
        x0: s.x0 - origin.x,
        x1: s.x1 - origin.x,
        y: s.y - origin.y,
        fontSize: s.fontSize,
        col: s.col,
        role: roles.get(s) ?? 'other',
        chars: s.text.length,
      });
      let layout = layouts.get(page);
      if (!layout) {
        const onPage = [...new Set([...ordered.filter((s) => s.page === page), ...furniture.filter((s) => s.page === page)])];
        layout = { width: pageWidths[page - 1], height: pageHeights[page - 1], lines: onPage.map(toLine), captions: [] };
        layouts.set(page, layout);
      }
      layout.captions.push({ id: fig.id, kind: fig.kind, lines: lines.map(toLine) });
    }
    /**
     * The runs of a page by line, from the page's own corner: what is printed inside a figure is read from them.
     * The page is read once more for it, with the font of each run and with the symbols no font names kept as marks.
     */
    const runsOn = async (page: number): Promise<TextRun[][]> => {
      const origin = pageOrigins[page - 1];
      const content = await (await pdf.getPage(page)).getTextContent();
      const runs: Run[] = content.items.flatMap((it) =>
        'str' in it && it.str != null
          ? [{ str: symbolMarks(it.str), x: it.transform[4], y: it.transform[5], width: it.width, fontSize: Math.hypot(it.transform[2], it.transform[3]), font: it.fontName }]
          : [],
      );
      return baselineLines(textRuns(runs)).map((line) =>
        line.map((r) => ({ text: r.str, x0: r.x - origin.x, x1: r.x + r.width - origin.x, y: r.y - origin.y, fontSize: r.fontSize, font: r.font })),
      );
    };
    await renderFigureImages(pdf, figures, layouts, options.destDir, runsOn);
  }

  return {
    meta,
    origin: 'pdf',
    pageCount,
    paragraphs,
    figures,
    references,
    citationMentions: findCitationMentions(paragraphs, references),
  };
}

/** The caption's own lines: from its first line down, as long as the lines follow each other on the page. */
function captionRun(lines: Segment[]): Segment[] {
  const run = [lines[0]];
  for (const l of lines.slice(1)) {
    const prev = run[run.length - 1];
    const gap = prev.y - l.y;
    if (l.page !== prev.page || gap <= 0 || gap > prev.fontSize * 1.8) break;
    run.push(l);
  }
  return run;
}

/**
 * Running heads and feet: the same words at the same place near the top or bottom edge of many pages ("Published as
 * a conference paper at ICLR 2019"). Digits are ignored, so numbered heads count as the same. The place has to match
 * too: a table at the top of several pages has "System" in its first cell each time, a little further left or right.
 */
function repeatedEdgeLines(lines: Segment[], pageHeights: number[]): Segment[] {
  const groups = new Map<string, Segment[]>();
  for (const l of lines) {
    const h = pageHeights[l.page - 1] ?? 792;
    if (l.y > h * 0.1 && l.y < h * 0.9) continue;
    const key = `${l.text.replace(/\d+/g, '#')}|${Math.round(l.x0 / 4)}|${Math.round(l.y / 3)}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  const enough = Math.max(3, Math.ceil(pageHeights.length * 0.3));
  return [...groups.values()].filter((g) => new Set(g.map((l) => l.page)).size >= enough).flat();
}

/** Pixels per PDF point for figure images (216 dpi): the small print of a table stays readable in a card. */
const FIGURE_SCALE = 3;

interface CanvasLib {
  createCanvas(width: number, height: number): {
    getContext(kind: '2d'): {
      drawImage(image: unknown, ...at: number[]): void;
      getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
    };
    toBuffer(mime: 'image/png'): Buffer;
  };
  loadImage(source: Buffer): Promise<{ width: number; height: number }>;
}

/** The canvas that comes with PDF.js. Loaded by name at run time: without it figures simply have no image. */
const CANVAS_LIB = '@napi-rs/canvas';

/**
 * Best effort: cut each figure and table out of its rendered page and save it as figures/<id>.png, and read the
 * words printed in it. A figure whose place on the page cannot be told keeps imagePath null (the card then points
 * the reader to the page).
 */
async function renderFigureImages(
  pdf: Awaited<ReturnType<typeof getDocumentProxy>>,
  figures: ParsedFigure[],
  layouts: Map<number, PageLayout>,
  destDir: string,
  runsOn: (page: number) => Promise<TextRun[][]>,
) {
  let lib: CanvasLib;
  try {
    lib = (await import(CANVAS_LIB)) as CanvasLib;
  } catch {
    return;
  }
  /** The page as a canvas and as pixels. Pages are kept as PNG between the two passes, not as bitmaps. */
  const open = async (png: Buffer, layout: PageLayout) => {
    const image = await lib.loadImage(png);
    const canvas = lib.createCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels: PagePixels = {
      width: image.width,
      height: image.height,
      data: ctx.getImageData(0, 0, image.width, image.height).data,
      scale: image.width / layout.width,
    };
    return { canvas, pixels };
  };

  // first every page says which side of their captions the paper's figures and tables are on ...
  const pages = new Map<number, Buffer>();
  const votes: SideVotes[] = [];
  for (const [pageNumber, layout] of layouts) {
    try {
      const scale = Math.min(FIGURE_SCALE, 3200 / Math.max(layout.width, layout.height));
      const png = Buffer.from(await renderPageAsImage(pdf, pageNumber, { canvasImport: (async () => lib) as never, scale }));
      votes.push(sideVotes(layout, (await open(png, layout)).pixels));
      pages.set(pageNumber, png);
    } catch {
      /* a page that cannot be rendered leaves its figures without an image */
    }
  }
  // ... then each caption takes what is drawn on that side
  const prefer = preferredSides(votes);
  const dir = join(destDir, 'figures');
  for (const [pageNumber, png] of pages) {
    const layout = layouts.get(pageNumber)!;
    try {
      const { canvas, pixels } = await open(png, layout);
      const runs = await runsOn(pageNumber);
      for (const [id, rect] of chooseRegions(layout, pixels, prefer)) {
        const fig = figures.find((f) => f.id === id);
        if (!fig) continue;
        const cut = pixelRect(pixels, rect, layout.height);
        const sw = cut.right - cut.left;
        const sh = cut.bottomRow - cut.topRow;
        if (sw < 8 || sh < 8) continue;
        const crop = lib.createCanvas(sw, sh);
        crop.getContext('2d').drawImage(canvas, cut.left, cut.topRow, sw, sh, 0, 0, sw, sh);
        await mkdir(dir, { recursive: true });
        const path = join(dir, `${fig.id}.png`);
        await writeFile(path, crop.toBuffer('image/png'));
        fig.imagePath = path;
        fig.cropRect = { x: rect.x0 / layout.width, y: 1 - rect.y1 / layout.height, w: (rect.x1 - rect.x0) / layout.width, h: (rect.y1 - rect.y0) / layout.height };
        fig.printedText = printedText(runs, rect, fig.kind);
      }
    } catch {
      /* as above */
    }
  }
}
