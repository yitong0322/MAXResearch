// Full-text search (⌘K) over everything that is written in the document: its blocks, the original English of the
// cards and what was noted on it, whatever the view shows of them, and this paper's dictionary. Pure functions; the
// GlobalSearchModal renders the hits.
import { isOnPage } from '../../shared/cardText';
import type { CanvasBox, PaperDictionaryItem, Quote, SearchField, SearchHit } from '../../shared/types';

const FIELD_SCORE: Record<SearchField, number> = {
  title: 10,
  takeaway: 7,
  key: 6,
  full: 4,
  highlight: 5,
  underline: 5,
  note: 6,
  qa: 5,
  caption: 5,
  citation: 5,
  interactive: 5,
  dictionary: 7,
};

const SNIPPET_RADIUS = 28;

export function normalizeQuery(query: string): string {
  return query.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** On one line, without the signs a PDF has no letter for (they come out of it as codes for private use). */
const flatten = (text: string): string => text.replace(/[\uE000-\uF8FF]/g, '').replace(/\s+/g, ' ');

/** A formula in Markdown. */
export const FORMULA = /\$\$[^$]+\$\$|\$[^$\n]+\$/g;

/** A short excerpt around a match, with ellipses where it is cut; never in the middle of a formula. */
function excerpt(flat: string, at: number, length: number): string {
  let start = Math.max(0, at - SNIPPET_RADIUS);
  let end = Math.min(flat.length, at + length + SNIPPET_RADIUS);
  for (const { 0: formula, index } of flat.matchAll(FORMULA)) {
    if (index < start && start < index + formula.length) start = index;
    if (index < end && end < index + formula.length) end = index + formula.length;
  }
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

interface Candidate {
  field: SearchField;
  text: string;
  paragraphIndex: number | null;
  pageNumber: number | null;
}

function candidatesOf(box: CanvasBox): Candidate[] {
  const c = (field: SearchField, text: string | null | undefined, paragraphIndex: number | null = null, pageNumber: number | null = null): Candidate[] =>
    text ? [{ field, text, paragraphIndex, pageNumber }] : [];
  const about = (field: SearchField, quote: Quote | undefined) => (quote ? c(field, quote.text, null, isOnPage(quote) ? quote.page : null) : []);
  switch (box.type) {
    case 'fold': {
      const p = box.payload;
      return [
        ...c('title', p.title),
        ...c('takeaway', p.levels.takeaway),
        ...c('key', p.levels.key.join('\n')),
        ...p.paragraphs.flatMap((para, i) => c('full', para.text, i, para.pageNumber)),
        ...p.paragraphs.flatMap((para, i) => c('full', para.sentences.map((s) => s.zhAssist ?? '').join(' ').trim(), i, para.pageNumber)),
      ];
    }
    case 'figure_table': {
      const { label, caption, keyTakeawayZh, pageNumber } = box.payload;
      const onItsPage = (field: SearchField, text: string | null) => c(field, text, null, pageNumber);
      return [...onItsPage('title', label), ...onItsPage('caption', caption), ...onItsPage('caption', keyTakeawayZh)];
    }
    case 'citation': {
      const { paper, abstract, comparisonWithCurrentZh } = box.payload;
      return [...c('title', paper.meta.title), ...c('citation', paper.meta.authors.join(', ')), ...c('citation', abstract), ...c('citation', comparisonWithCurrentZh)];
    }
    case 'note':
      return [...c('note', box.payload.markdownContent), ...about('note', box.payload.quote), ...c('note', box.payload.tags.map((t) => `#${t}`).join(' '))];
    case 'qa':
      return [
        ...about('qa', box.payload.quote),
        ...box.payload.messages.flatMap((m) => c('qa', m.content)),
        ...c('qa', box.payload.foldSummary),
      ];
    case 'interactive':
      return [...c('title', box.payload.title), ...c('interactive', box.payload.prompt), ...c('interactive', box.payload.sourceFormulaOrText)];
    case 'highlight':
      return about(box.payload.style ?? 'highlight', box.payload.quote);
  }
}

function entryTexts(item: PaperDictionaryItem): string[] {
  const e = item.entry;
  if (e.kind === 'language_vocab') return [e.lemma, e.contextualMeaningZh, ...e.collocations, ...e.examples.map((x) => x.sentence)];
  if (e.kind === 'domain_term') return [e.canonicalTerm, ...e.aliases, e.intuitionZh, ...e.paperRoles.map((r) => r.roleZh)];
  return [e.latexSymbol, e.meaningZh, e.dimensionsOrType ?? ''];
}

/** Display name of a dictionary entry. */
export function entryLabel(item: PaperDictionaryItem | PaperDictionaryItem['entry']): string {
  const e = 'entry' in item ? item.entry : item;
  return e.kind === 'language_vocab' ? e.lemma : e.kind === 'domain_term' ? e.canonicalTerm : e.latexSymbol;
}

/**
 * Case-insensitive substring search across everything that is written in the document, and its dictionary.
 * One hit per matching field (per paragraph for `full`), best score first; ties keep the order of the document.
 */
export function searchWorkspace(boxes: CanvasBox[], query: string, dictionary: PaperDictionaryItem[] = []): SearchHit[] {
  const q = normalizeQuery(query);
  if (!q) return [];
  const hits: (SearchHit & { order: number })[] = [];
  let order = 0;
  /** Where the words are in a text, and how good a hit that is; null where they are not. */
  const find = (field: SearchField, text: string) => {
    const flat = flatten(text);
    const hay = flat.toLowerCase();
    const at = hay.indexOf(q);
    return at < 0 ? null : { snippet: excerpt(flat, at, q.length), score: FIELD_SCORE[field] + (hay === q ? 3 : 0) + (at === 0 ? 1 : 0) };
  };
  for (const box of boxes) {
    const seen = new Set<string>();
    for (const { field, text, paragraphIndex, pageNumber } of candidatesOf(box)) {
      const found = find(field, text);
      const key = `${field}|${paragraphIndex}`;
      if (!found || seen.has(key)) continue; // English and its translation in the same paragraph count once
      seen.add(key);
      hits.push({ boxId: box.id, boxType: box.type, entryId: null, field, paragraphIndex, pageNumber, ...found, order: order++ });
    }
  }
  for (const item of dictionary) {
    for (const text of entryTexts(item)) {
      const found = find('dictionary', text);
      if (!found) continue;
      const label = entryLabel(item);
      hits.push({
        boxId: null,
        boxType: null,
        entryId: item.entry.id,
        field: 'dictionary',
        paragraphIndex: null,
        pageNumber: null,
        ...found,
        snippet: text === label ? text : `${label} · ${found.snippet}`,
        order: order++,
      });
      break;
    }
  }
  hits.sort((a, b) => b.score - a.score || a.order - b.order);
  return hits.map(({ order: _order, ...hit }) => hit);
}
