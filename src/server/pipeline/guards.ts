// Code-side checks that back up the prompt rules: micro explanation limits, domain terms kept in English
// in translations, no numbers that the source material does not contain, term occurrence search.
import { MICRO_EXPLAIN_MAX_CHARS, MICRO_EXPLAIN_MAX_SENTENCES } from '../../shared/api';
import { countSentences } from '../../shared/text';

// ---------------------------------------------------------------------------
// Micro explanation
// ---------------------------------------------------------------------------

export const charCount = (s: string) => [...s].length;

export function isMicroCompliant(text: string): boolean {
  const t = text.trim();
  return (
    t.length > 0 && charCount(t) <= MICRO_EXPLAIN_MAX_CHARS && countSentences(t) <= MICRO_EXPLAIN_MAX_SENTENCES
  );
}

/**
 * True when the text reads as Chinese. English terms inside a Chinese sentence are expected; an answer written in
 * English is not Chinese. Counted in units of one Chinese character or one English word: Chinese has to make up at
 * least 30% of them (term-heavy Chinese stays above 40%, English with a quoted Chinese word stays below 25%).
 */
export function isWrittenInChinese(text: string): boolean {
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const words = text.match(/[A-Za-z][A-Za-z'’-]*/g)?.length ?? 0;
  return han > 0 && han / (han + words) >= 0.3;
}

/** Model text → plain single-paragraph text (drops markdown emphasis, quotes and line breaks). */
export function cleanMicroText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s*\n+\s*/g, '')
    .replace(/^["“'「]+|["”'」]+$/g, '')
    .trim();
}

/** Sentence chunks with their terminators kept ("A。B！" → ["A。", "B！"]). */
function sentenceChunks(text: string): string[] {
  return text.match(/[^。！？!?]+(?:[。！？!?]+|\.(?=\s|$)|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];
}

/**
 * Shorten an over-long micro text: keep whole leading sentences that fit; when even the first sentence is too
 * long, cut it at the limit and end it with "…". Returns null if nothing compliant can be made.
 */
export function shortenMicro(text: string): string | null {
  const t = cleanMicroText(text);
  if (!t) return null;
  if (isMicroCompliant(t)) return t;
  const chunks = sentenceChunks(t).slice(0, MICRO_EXPLAIN_MAX_SENTENCES);
  for (let n = chunks.length; n >= 1; n--) {
    const candidate = chunks.slice(0, n).join('');
    if (isMicroCompliant(candidate)) return candidate;
  }
  const first = [...chunks[0]].slice(0, MICRO_EXPLAIN_MAX_CHARS - 1).join('').replace(/[，,；;：:\s]+$/, '');
  const cut = `${first}…`;
  return isMicroCompliant(cut) ? cut : null;
}

// ---------------------------------------------------------------------------
// Domain terms
// ---------------------------------------------------------------------------

export interface TermForms {
  entryId: string;
  forms: string[]; // canonical term + aliases
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Word-boundary regex for a term form; case-insensitive unless the form is an all-caps acronym. */
function termRegex(form: string): RegExp {
  const acronym = /^[A-Z0-9-]{2,}$/.test(form) && /[A-Z]/.test(form);
  return new RegExp(`(?<![A-Za-z0-9])${escapeRe(form)}(?![A-Za-z0-9])`, acronym ? 'g' : 'gi');
}

/** Character ranges of inline math `$...$` so terms are not matched inside formulas. */
function mathRanges(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let open = -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '$' && text[i - 1] !== '\\') {
      if (open < 0) open = i;
      else {
        out.push([open, i + 1]);
        open = -1;
      }
    }
  }
  return out;
}

/**
 * Find term occurrences in one text. Longer forms win; occurrences never overlap and never fall inside inline math.
 */
export function findTermMatches(text: string, terms: TermForms[]): Array<{ entryId: string; start: number; end: number }> {
  const forms = terms
    .flatMap((t) => t.forms.filter((f) => f.trim().length >= 2).map((f) => ({ entryId: t.entryId, form: f.trim() })))
    .sort((a, b) => b.form.length - a.form.length);
  const taken: Array<[number, number]> = mathRanges(text);
  const out: Array<{ entryId: string; start: number; end: number }> = [];
  for (const { entryId, form } of forms) {
    for (const m of text.matchAll(termRegex(form))) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (taken.some(([a, b]) => start < b && end > a)) continue;
      taken.push([start, end]);
      out.push({ entryId, start, end });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Terms (any form) present in the English sentence but absent from the Chinese text, i.e. translated away.
 * Returns the canonical form of each missing term.
 */
export function missingTerms(en: string, zh: string, terms: TermForms[]): string[] {
  const zhLower = zh.toLowerCase();
  const missing: string[] = [];
  for (const t of terms) {
    const present = t.forms.filter((f) => f.trim().length >= 2 && termRegex(f.trim()).test(en));
    if (!present.length) continue;
    if (!t.forms.some((f) => f.trim().length >= 2 && zhLower.includes(f.trim().toLowerCase()))) missing.push(t.forms[0]);
  }
  return missing;
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** Numbers that carry information: decimals, percentages, or integers ≥ 10 ("2 点" style counts are ignored). */
export function significantNumbers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*(?:\s?%)?/g)) {
    const raw = m[0].replace(/\s/g, '');
    const plain = raw.replace(/%$/, '').replace(/,/g, '');
    const isDecimal = plain.includes('.');
    if (raw.endsWith('%') || isDecimal || Number(plain) >= 10) out.push(raw);
  }
  return out;
}

/** Numbers in `text` that appear nowhere in the source material. */
export function unsupportedNumbers(text: string, material: string): string[] {
  const mat = material.replace(/,(?=\d{3})/g, '').replace(/\s+%/g, '%');
  return significantNumbers(text).filter((n) => {
    const bare = n.replace(/,(?=\d{3})/g, '');
    const core = bare.replace(/%$/, '');
    return !mat.includes(bare) && !new RegExp(`(?<![0-9.])${escapeRe(core)}(?![0-9])`).test(mat);
  });
}

/** Drop lines / sentences of a markdown text that contain unsupported numbers. */
export function stripUnsupportedNumbers(text: string, material: string): string {
  return text
    .split('\n')
    .map((line) => {
      if (!unsupportedNumbers(line, material).length) return line;
      const kept = (line.match(/[^。！？!?]+[。！？!?]*/g) ?? []).filter((s) => !unsupportedNumbers(s, material).length);
      return kept.join('').trim();
    })
    .filter((line, i, arr) => line.trim() || (i > 0 && arr[i - 1].trim()))
    .join('\n')
    .trim();
}
