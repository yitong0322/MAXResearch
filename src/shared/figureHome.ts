// The card a figure or a table stands with: the one whose words speak of it most.
import type { FigureTableBoxPayload, FoldBoxPayload } from './types';

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50 };

/** "II" → "2", "S2" → "S2", "3(a)" → "3". */
function numberOf(written: string): string {
  const n = written.toUpperCase();
  if (!/^[IVXL]+$/.test(n)) return /^[A-Z]?\.?\d+/.exec(n)?.[0].replace('.', '') ?? n;
  return String([...n].reduce((sum, c, i) => sum + (ROMAN[c] < (ROMAN[n[i + 1]] ?? 0) ? -ROMAN[c] : ROMAN[c]), 0));
}

const NUMBER = String.raw`(?:[A-Z]?\.?\d+(?:\([a-z]\)|[a-z]\b)?|[IVXL]+\b)`;
const SPOKEN_OF = new RegExp(String.raw`\b(fig|tab)(?:ure|le)?s?\b\.?\s*(${NUMBER}(?:\s*(?:,\s*and|,|and|&|or|to|[-–—])\s*${NUMBER})*)`, 'gi');

/** Every figure and table a text speaks of, as "fig 3" or "tab 2", once for each time. */
function spokenOf(text: string): string[] {
  return [...text.matchAll(SPOKEN_OF)].flatMap(([, kind, list]) => {
    const numbers: string[] = [];
    for (const [, between, written] of list.matchAll(new RegExp(`([^A-Za-z0-9(]*|\\s*(?:,\\s*and|and|or|to)\\s*)(${NUMBER})`, 'gi'))) {
      const [from, to] = [Number(numbers[numbers.length - 1]), Number(numberOf(written))];
      if (/[-–—]|to/.test(between) && from < to && to - from < 30) for (let n = from + 1; n < to; n++) numbers.push(String(n));
      numbers.push(numberOf(written));
    }
    return numbers.map((n) => `${kind.toLowerCase()} ${n}`);
  });
}

/** "TABLE II" → a table with the number 2. */
export function figureNumber(label: string): { kind: 'fig' | 'tab'; number: string } | null {
  const [kind, number] = spokenOf(label)[0]?.split(' ') ?? [];
  return number ? { kind: kind as 'fig' | 'tab', number } : null;
}

/** Figures as they come in the paper: by page, on one page by their numbers; those whose page is not known last. */
export const byPlace = (a: FigureTableBoxPayload, b: FigureTableBoxPayload): number =>
  (a.pageNumber ?? LAST) - (b.pageNumber ?? LAST) || countOf(a.label) - countOf(b.label);
const LAST = Number.MAX_SAFE_INTEGER;
/** "Fig. S2" → 2; 0 for one without a number. */
export const countOf = (label: string): number => parseInt(figureNumber(label)?.number.replace(/\D/g, '') || '0', 10);

/** Of those that speak of it as often: one that `linked` names, then the nearest to its page. Null when nothing tells. */
export function homeOfFigure(
  figure: { label: string; pageNumber: number | null; sourceId: string | null },
  cards: ReadonlyArray<{ id: string; payload: Pick<FoldBoxPayload, 'sourceId' | 'paragraphs'> }>,
  linked: readonly string[] = [],
): string | null {
  const name = spokenOf(figure.label)[0];
  const known = cards
    .filter((c) => c.payload.sourceId === figure.sourceId)
    .map((c) => {
      const pages = c.payload.paragraphs.flatMap((p) => p.pageNumber ?? []);
      const far = figure.pageNumber === null || !pages.length ? Infinity : Math.max(Math.min(...pages) - figure.pageNumber, figure.pageNumber - Math.max(...pages), 0);
      return { id: c.id, far, linked: linked.includes(c.id), times: name ? c.payload.paragraphs.flatMap((p) => spokenOf(p.text)).filter((n) => n === name).length : 0 };
    })
    .filter((c) => c.times || c.linked || c.far < Infinity);
  const [best] = known.sort((a, b) => b.times - a.times || Number(b.linked) - Number(a.linked) || (a.far === b.far ? 0 : a.far - b.far));
  return best?.id ?? null;
}
