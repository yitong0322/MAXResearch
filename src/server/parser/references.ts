// Reference-list entries and in-text citation markers from plain text (PDF path; the HTML path has explicit links).
import type { CitationMention, ParsedParagraph, ParsedReference } from '../../shared/types';

const YEAR_RE = /\b(19[5-9]\d|20[0-4]\d)[a-z]?\b/g;
const ARXIV_RE = /(?:arxiv(?:\s+preprint)?\s*:?\s*(?:abs\/)?|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5})(?:v\d+)?/i;
const DOI_RE = /\b(10\.\d{4,9}\/[^\s"<>]+)/i;

export function extractYear(text: string): number | null {
  const years = [...text.matchAll(YEAR_RE)].map((m) => Number(m[1]));
  return years.length ? years[years.length - 1] : null;
}

export function extractArxivId(text: string): string | null {
  return ARXIV_RE.exec(text)?.[1] ?? null;
}

export function extractDoi(text: string): string | null {
  const m = DOI_RE.exec(text);
  if (!m) return null;
  return m[1].replace(/[.,;:)\]]+$/, '').toLowerCase();
}

/** "A. B. Smith, C. Doe, and E. Roe" / "Smith, A. and Doe, C." → names (best effort, "et al." dropped). */
export function splitAuthors(text: string): string[] {
  const cleaned = text.replace(/\bet\s+al\.?/gi, '').replace(/\s+/g, ' ').trim().replace(/[.,;]+$/, '');
  if (!cleaned) return [];
  let parts = cleaned.split(/\s*,\s*and\s+|\s+and\s+|\s*;\s*|\s*&\s*/);
  // "A. Smith, B. Doe" → split on commas too, unless the list is in "Last, First" form
  parts = parts.flatMap((p) => {
    const pieces = p.split(/\s*,\s*/).filter(Boolean);
    const lastFirst = pieces.length === 2 && /^[A-Z][\w'\-]+$/.test(pieces[0]) && /^([A-Z]\.?\s*)+$/.test(pieces[1]);
    return lastFirst ? [`${pieces[1]} ${pieces[0]}`] : pieces;
  });
  return parts.map((p) => p.trim()).filter((p) => p && p.length <= 80 && /[A-Za-z]/.test(p));
}

/**
 * Split one reference string into sentences ("Authors. Title. Venue, year."). A period after a single initial
 * ("J. S. Vitter") does not end a segment.
 */
function segments(raw: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== '.' && raw[i] !== '?' && raw[i] !== '!') continue;
    if (!/\s/.test(raw[i + 1] ?? ' ')) continue;
    const before = raw.slice(start, i);
    if (raw[i] === '.' && /(?:^|[\s.\-])[A-Z]$/.test(before)) continue; // initial
    if (raw[i] === '.' && /(?:^|\s)(?:al|vs|Proc|Conf|Vol|No|pp|Jr|Sr|St|Int|Trans)$/i.test(before)) continue;
    out.push(raw.slice(start, i + 1).trim());
    start = i + 1;
  }
  const tail = raw.slice(start).trim();
  if (tail) out.push(tail);
  return out.filter(Boolean);
}

/** Heuristic parse of a printed reference. Fields that cannot be found stay null (never guessed). */
export function parseReferenceText(rawText: string, index: number, key = `ref-${index}`): ParsedReference {
  const raw = rawText.replace(/\s+/g, ' ').trim().replace(/^\[\d+\]\s*|^\d+\.\s+/, '');
  const segs = segments(raw);
  let authors: string[] = [];
  let title: string | null = null;
  if (segs.length >= 2) {
    // author-year style: "Smith, J. (2020). Title." → authors up to "(year)"
    const ay = /^(.*?)\s*\((\d{4})[a-z]?\)\.?$/.exec(segs[0]);
    authors = splitAuthors(ay ? ay[1] : segs[0].replace(/[.,]$/, ''));
    const rest = segs.slice(1).filter((seg) => !/^\(?(19|20)\d{2}[a-z]?\)?[.,]?$/.test(seg));
    title = (rest[0] ?? '').replace(/[.?!]$/, '').replace(/^["“]|["”]$/g, '').trim() || null;
    if (title && /^(In|arXiv|Proceedings|Advances)\b/.test(title)) title = null;
  }
  return {
    index,
    key,
    rawText: raw,
    title,
    authors,
    year: extractYear(raw),
    doi: extractDoi(raw),
    arxivId: extractArxivId(raw),
  };
}

/** "3, 7-9" → [3, 7, 8, 9]. */
function expandNumbers(list: string): number[] {
  const out: number[] = [];
  for (const part of list.split(/\s*[,;]\s*/)) {
    const range = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(part);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (b >= a && b - a < 50) for (let n = a; n <= b; n++) out.push(n);
    } else if (/^\d+$/.test(part)) out.push(Number(part));
  }
  return out;
}

function lastName(author: string): string {
  const a = author.trim();
  if (a.includes(',')) return a.split(',')[0].trim();
  const words = a.split(/\s+/);
  return words[words.length - 1] ?? '';
}

/**
 * Citation markers in plain paragraph text: numeric "[3]", "[3, 7–9]" (only numbers that exist in the reference
 * list), and author-year "Smith et al., 2020" / "Smith et al. (2020)" / "Smith and Doe, 2020" when a reference
 * with that first-author surname and year exists. Offsets are into ParsedParagraph.text.
 */
export function findCitationMentions(paragraphs: ParsedParagraph[], references: ParsedReference[]): CitationMention[] {
  if (!references.length) return [];
  const numbers = new Set(references.map((r) => r.index));
  const byAuthorYear = new Map<string, number>();
  for (const r of references) {
    if (!r.authors.length || r.year == null) continue;
    const k = `${lastName(r.authors[0]).toLowerCase()}|${r.year}`;
    if (!byAuthorYear.has(k)) byAuthorYear.set(k, r.index);
  }
  const out: CitationMention[] = [];
  for (const p of paragraphs) {
    if (p.kind !== 'text' && p.kind !== 'caption') continue;
    const text = p.text;
    for (const m of text.matchAll(/\[(\d+(?:\s*[-–—,;]\s*\d+)*)\]/g)) {
      const refs = expandNumbers(m[1]).filter((n) => numbers.has(n));
      if (refs.length) out.push({ paragraphIndex: p.index, start: m.index!, end: m.index! + m[0].length, referenceIndexes: refs });
    }
    if (!byAuthorYear.size) continue;
    const ay = /\b([A-Z][A-Za-z'\-]+)(?:\s+et\s+al\.?|\s+(?:and|&)\s+[A-Z][A-Za-z'\-]+)?(?:,\s*|\s+\()((?:19|20)\d{2})[a-z]?\)?/g;
    for (const m of text.matchAll(ay)) {
      const idx = byAuthorYear.get(`${m[1].toLowerCase()}|${m[2]}`);
      if (idx == null) continue;
      out.push({ paragraphIndex: p.index, start: m.index!, end: m.index! + m[0].length, referenceIndexes: [idx] });
    }
  }
  return out.sort((a, b) => a.paragraphIndex - b.paragraphIndex || a.start - b.start);
}
