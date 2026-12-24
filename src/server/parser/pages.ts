// The web page of an arXiv paper has no page numbers: its paragraphs and figures are looked for in the text of the PDF.
import type { ParsedPaper, ParsedParagraph } from '../../shared/types';
import { figureNumber } from '../../shared/figureHome';

/** Goes up when they are looked for in a better way: papers read before are then looked through once more. */
export const PAGES_FOUND_BY = 1;

/** What a web page and a PDF write the same way: letters and digits, without accents, joined letters and line breaks. */
const letters = (s: string): string => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Fewer letters than this could stand anywhere. */
const ENOUGH = 12;
const PIECE = 24;
const OPENING = 40;

/** The stretches of a text between its formulas and citations. */
const stretches = (text: string): string[] => text.split(/\$[^$]*\$|\[[\d,\s–-]+\]/).map(letters).filter((s) => s.length >= ENOUGH);
const opening = (text: string): string => {
  const all = stretches(text);
  return (all.find((s) => s.length >= PIECE) ?? all[0] ?? '').slice(0, OPENING);
};

/** "III-A 3D Field" → "3D Field": the PDF may number its headings in another way. */
const NUMBER = /^(?:[-.]?(?:[IVXLC]+|[A-Z]|\d+)\d*[-.]?)+\s+/;
const wordsOf = (p: ParsedParagraph): string => (p.kind === 'equation' ? '' : p.kind === 'heading' ? p.text.replace(NUMBER, '') : p.text);

interface Step { index: number; page: number; weight: number; before: Step | null }

/** For every paragraph, the pages that have its opening words; of those the ones that go through the paper in order and
 * together say the most. Words that are said again elsewhere drop out, however far the next page is. */
function openingsInOrder(texts: string[], pages: string[]): Map<number, number> {
  const best: Array<Step | null> = pages.map(() => null);
  texts.forEach((text, index) => {
    const key = opening(text);
    if (!key) return;
    for (let page = pages.length - 1; page >= 0; page--) {
      if (!pages[page].includes(key)) continue;
      const before = best.slice(0, page + 1).reduce<Step | null>((a, b) => ((b?.weight ?? 0) > (a?.weight ?? 0) ? b : a), null);
      best[page] = { index, page, weight: (before?.weight ?? 0) + key.length, before };
    }
  });
  const found = new Map<number, number>();
  for (let s = best.reduce((a, b) => ((b?.weight ?? 0) > (a?.weight ?? 0) ? b : a), null); s; s = s.before) found.set(s.index, s.page);
  return found;
}

/** The first page from `from` to `to` that has any later words of it, piece by piece. */
function laterWords(text: string, pages: string[], from: number, to: number): number | undefined {
  for (const stretch of stretches(text)) {
    for (let at = 0; at < Math.min(stretch.length, 240); at += PIECE) {
      const piece = stretch.slice(at, at + PIECE);
      if (piece.length < ENOUGH) break;
      for (let page = from; page <= to; page++) if (pages[page].includes(piece)) return page;
    }
  }
  return undefined;
}

const roman = (n: number): string => {
  let left = n;
  return ([[50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']] as const).map(([value, sign]) => {
    const times = Math.floor(left / value);
    left -= times * value;
    return sign.repeat(times);
  }).join('');
};

/** The page with the caption, best with its label before it. */
function pageOfCaption(label: string, caption: string, pages: string[]): number | undefined {
  const words = opening(caption) || letters(caption);
  if (!words) return undefined;
  const name = figureNumber(label);
  const n = Number(name?.number);
  const written = name ? [name.number.toLowerCase(), ...(n > 0 && n < 90 ? [roman(n)] : [])] : [];
  const labels = written.flatMap((w) => (name!.kind === 'tab' ? ['table', 'tab'] : ['figure', 'fig']).map((k) => k + w));
  const named = pages.findIndex((t) => labels.some((l) => t.includes(l + words)));
  const page = named >= 0 || words.length < ENOUGH ? named : pages.findIndex((t) => t.includes(words));
  return page >= 0 ? page : undefined;
}

/** A paragraph that cannot be found is on the page of the one before it, a heading on that of the words under it. */
export function assignPageNumbers(parsed: ParsedPaper, pageTexts: string[]) {
  parsed.pagesFoundBy = PAGES_FOUND_BY;
  if (!pageTexts.length) return;
  const pages = pageTexts.map(letters);
  const texts = parsed.paragraphs.map(wordsOf);
  const found = openingsInOrder(texts, pages);

  let before = 0;
  texts.forEach((text, i) => {
    if (!found.has(i)) {
      let next = i + 1;
      while (next < texts.length && !found.has(next)) next += 1;
      const page = laterWords(text, pages, before, found.get(next) ?? pages.length - 1);
      if (page !== undefined) found.set(i, page);
    }
    before = found.get(i) ?? before;
  });

  const after: Array<number | undefined> = [];
  for (let i = texts.length - 1; i >= 0; i--) after[i] = found.get(i) ?? after[i + 1];
  let last: number | undefined;
  parsed.paragraphs.forEach((p, i) => {
    const page = found.get(i) ?? (p.kind === 'heading' ? (after[i] ?? last) : (last ?? after[i]));
    last = page;
    p.pageNumber = page === undefined ? null : page + 1;
  });
  for (const f of parsed.figures) {
    const page = pageOfCaption(f.label, f.caption, pages);
    if (page !== undefined) f.pageNumber = page + 1;
  }
}
