// Pure text helpers shared by the server pipeline, the web boxes and the HTML export.
// No Node or DOM APIs here.
import type {
  ArgumentStage,
  MasteryStatus,
  PaperMeta,
  SentencePair,
  TermOccurrence,
} from './types';

// ---------------------------------------------------------------------------
// Sentences (sentence-sync highlight)
// ---------------------------------------------------------------------------

const ABBREVIATIONS = [
  'e.g', 'i.e', 'et al', 'etc', 'Fig', 'Figs', 'Eq', 'Eqs', 'Sec', 'Secs', 'Tab', 'Ref', 'Refs', 'vs', 'cf', 'resp',
  'approx', 'Dr', 'Mr', 'Ms', 'No', 'Vol', 'pp', 'al', 'Appx', 'App', 'Thm', 'Def', 'Prop', 'Lem', 'Cor',
];
const ABBR_RE = new RegExp(`(?:^|[\\s(])(?:${ABBREVIATIONS.map((a) => a.replace('.', '\\.')).join('|')})$`, 'i');

/**
 * Split a paragraph into sentences. Never splits inside inline math `$...$`, after common academic abbreviations
 * ("et al.", "Fig.", "e.g."), or inside decimals ("0.5"). Offsets cover the trimmed sentence text.
 * Every workstream must use this function so that sentence indexes agree between server and web.
 */
export function splitSentences(text: string): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  let inMath = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '$' && text[i - 1] !== '\\') {
      inMath = !inMath;
      continue;
    }
    if (inMath || (ch !== '.' && ch !== '?' && ch !== '!')) continue;
    // sentence end needs whitespace (or end of text) next, possibly after closing quotes / brackets
    let j = i + 1;
    while (j < text.length && /["')\]]/.test(text[j])) j++;
    if (j < text.length && !/\s/.test(text[j])) continue;
    if (ch === '.') {
      const before = text.slice(Math.max(0, i - 8), i);
      if (ABBR_RE.test(before)) continue;
      if (/\d$/.test(before) && /^\s*\d/.test(text.slice(j))) continue;
      // next sentence should start with an upper-case letter, digit, quote, bracket or math
      const next = text.slice(j).trimStart()[0];
      if (next && !/[A-Z0-9"'([$\\]/.test(next)) continue;
    }
    pushTrimmed(text, start, j, out);
    start = j;
  }
  pushTrimmed(text, start, text.length, out);
  return out;
}

function pushTrimmed(text: string, from: number, to: number, out: Array<{ start: number; end: number }>) {
  let s = from;
  let e = to;
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  if (e > s) out.push({ start: s, end: e });
}

/** Sentence pairs for a paragraph with no translation yet. */
export function toSentencePairs(text: string): SentencePair[] {
  return splitSentences(text).map(({ start, end }) => ({ start, end, en: text.slice(start, end), zhAssist: null }));
}

/** `$…$` and `$$…$$` spans (offsets include the dollars). Unescaped `$` only, like splitSentences. */
export function findMathSpans(text: string): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '$' && text[i - 1] !== '\\') {
      const double = text[i + 1] === '$';
      const open = double ? 2 : 1;
      let j = i + open;
      let found = -1;
      while (j < text.length) {
        if (text[j] === '$' && text[j - 1] !== '\\' && (!double || text[j + 1] === '$')) {
          found = j;
          break;
        }
        j++;
      }
      if (found < 0) break;
      const end = found + open;
      if (end - i > open * 2) out.push({ start: i, end });
      i = end;
      continue;
    }
    i++;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Wikilinks (NoteBox, wikilink edges)
// ---------------------------------------------------------------------------

/** "[[FlashAttention]] and [[KV-Cache|cache]]" → ["FlashAttention", "KV-Cache"] (unique, trimmed, in order). */
export function parseWikilinks(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\[\[([^\[\]\n]+?)\]\]/g)) {
    const target = m[1].split('|')[0].trim();
    if (target && !out.includes(target)) out.push(target);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Paper identity (graph nodes are merged by this key)
// ---------------------------------------------------------------------------

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeDoi(doi: string): string {
  return doi.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '');
}

export function normalizeArxivId(id: string): string {
  return id.trim().replace(/^arxiv:\s*/i, '').replace(/v\d+$/, '');
}

/** Stable identity of a paper: "arxiv:<id>" > "doi:<doi>" > "title:<normalized title>". */
export function paperKey(meta: Pick<PaperMeta, 'arxivId' | 'doi' | 'title'>): string {
  if (meta.arxivId) return `arxiv:${normalizeArxivId(meta.arxivId)}`;
  if (meta.doi) return `doi:${normalizeDoi(meta.doi)}`;
  return `title:${normalizeTitle(meta.title)}`;
}

// ---------------------------------------------------------------------------
// Domain-term micro notes ("首现微注，后文纯英文")
// ---------------------------------------------------------------------------

/** Only the first occurrence in the paper of a term that is not mastered shows the inline micro note. */
export function shouldShowTermNote(occurrence: Pick<TermOccurrence, 'isFirstInPaper'>, mastery: MasteryStatus | undefined): boolean {
  return occurrence.isFirstInPaper && mastery !== 'mastered';
}

/** Merge key of a global dictionary entry (lemma / canonicalTerm). */
export function dictionaryKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

// ---------------------------------------------------------------------------
// Micro explanation limits
// ---------------------------------------------------------------------------

/** Count sentences in a Chinese / English short text (。！？.!? as terminators). */
export function countSentences(text: string): number {
  return text.split(/[。！？!?]|\.(?=\s|$)/).filter((s) => s.trim()).length;
}

/** Group colours of the five stages (GroupFrame default colours). */
export const STAGE_COLORS: Record<ArgumentStage, 'purple' | 'blue' | 'teal' | 'green' | 'orange'> = {
  problem: 'purple',
  claims: 'blue',
  method: 'teal',
  evidence: 'green',
  limitations: 'orange',
};
