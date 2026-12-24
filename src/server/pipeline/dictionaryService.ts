// Dictionary side of the AI layer: merge stage-1 extraction into the global dictionary, compute term
// occurrences in reading order ("首现微注"), and classify / merge a user's "收词典" selection.
import type { StorageAdapter } from '../../shared/adapters';
import { createSymbolEntry, createTermEntry, createVocabEntry, nowIso } from '../../shared/factories';
import type { CollectClassification, DictionaryExtraction } from '../../shared/schemas';
import { dictionaryKey } from '../../shared/text';
import type {
  DomainTermEntry,
  FoldBox,
  LanguageVocabEntry,
  MathSymbolEntry,
  PaperAnchor,
  PaperDictionaryItem,
  PaperDictionaryLink,
  TermOccurrence,
} from '../../shared/types';
import { findTermMatches, type TermForms } from './guards';

export const termForms = (e: DomainTermEntry): TermForms => ({
  entryId: e.id,
  forms: [e.canonicalTerm, ...e.aliases.filter((a) => dictionaryKey(a) !== dictionaryKey(e.canonicalTerm))],
});

/** Domain terms linked to a paper (used to tell the model which words must stay English). */
export async function paperTerms(storage: StorageAdapter, workspaceId: string): Promise<DomainTermEntry[]> {
  const items = await storage.listDictionary({ workspaceId, kind: 'domain_term' });
  return items.map((i) => i.entry).filter((e): e is DomainTermEntry => e.kind === 'domain_term');
}

/**
 * Term occurrences for every FoldBox, in reading order (FoldBoxes sorted by their first source paragraph).
 * Only the first occurrence of each term in the whole paper gets isFirstInPaper. Mutates the boxes' payloads
 * and returns the first anchor of each term.
 */
export function assignTermOccurrences(folds: FoldBox[], terms: TermForms[], workspaceId: string): Map<string, PaperAnchor> {
  const firstSeen = new Map<string, PaperAnchor>();
  const ordered = [...folds].sort((a, b) => firstSourceIndex(a) - firstSourceIndex(b));
  for (const box of ordered) {
    const occurrences: TermOccurrence[] = [];
    box.payload.paragraphs.forEach((p, paragraphIndex) => {
      if (p.kind === 'equation') return;
      for (const m of findTermMatches(p.text, terms)) {
        const first = !firstSeen.has(m.entryId);
        if (first) {
          firstSeen.set(m.entryId, {
            workspaceId,
            boxId: box.id,
            paragraphIndex,
            sourceParagraphIndex: p.sourceParagraphIndex,
            pageNumber: p.pageNumber,
            quote: p.text.slice(Math.max(0, m.start - 60), Math.min(p.text.length, m.end + 60)),
          });
        }
        occurrences.push({ entryId: m.entryId, paragraphIndex, start: m.start, end: m.end, isFirstInPaper: first });
      }
    });
    box.payload.termOccurrences = occurrences;
  }
  return firstSeen;
}

function firstSourceIndex(box: FoldBox): number {
  const idx = box.payload.paragraphs.map((p) => p.sourceParagraphIndex).filter((i): i is number => i != null);
  return idx.length ? Math.min(...idx) : Number.MAX_SAFE_INTEGER;
}

/** Locate a source paragraph inside the FoldBoxes (for symbol definition anchors). */
function anchorForSourceParagraph(folds: FoldBox[], workspaceId: string, sourceIndex: number | null | undefined): PaperAnchor | null {
  if (sourceIndex == null) return null;
  for (const box of folds) {
    const i = box.payload.paragraphs.findIndex((p) => p.sourceParagraphIndex === sourceIndex);
    if (i >= 0) {
      const p = box.payload.paragraphs[i];
      return { workspaceId, boxId: box.id, paragraphIndex: i, sourceParagraphIndex: sourceIndex, pageNumber: p.pageNumber, quote: null };
    }
  }
  return { workspaceId, boxId: null, paragraphIndex: null, sourceParagraphIndex: sourceIndex, pageNumber: null, quote: null };
}

/**
 * Stage 1 dictionary merge. Terms merge with the global dictionary by dictionaryKey: an existing entry keeps its
 * masteryStatus (a term mastered in an earlier paper stays mastered here) and gets this paper's role appended.
 * Symbols are per paper (re-ingest updates them by latexSymbol). Every term is linked to the paper.
 * Then term occurrences are written into the FoldBoxes.
 */
export async function mergeExtractedDictionary(
  storage: StorageAdapter,
  params: { workspaceId: string; paperTitle: string; extraction: DictionaryExtraction; folds: FoldBox[] },
): Promise<PaperDictionaryItem[]> {
  const { workspaceId, paperTitle, extraction, folds } = params;
  const terms: DomainTermEntry[] = [];
  const seenKeys = new Set<string>();
  for (const t of extraction.terms) {
    const key = dictionaryKey(t.canonicalTerm);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const existing = await storage.findDictionaryEntryByKey('domain_term', t.canonicalTerm);
    let entry: DomainTermEntry;
    if (existing && existing.kind === 'domain_term') {
      const aliases = [...existing.aliases];
      for (const a of t.aliases) if (!aliases.some((x) => dictionaryKey(x) === dictionaryKey(a))) aliases.push(a);
      const paperRoles = existing.paperRoles.some((r) => r.workspaceId === workspaceId)
        ? existing.paperRoles.map((r) => (r.workspaceId === workspaceId ? { ...r, roleZh: t.roleInPaperZh } : r))
        : [...existing.paperRoles, { workspaceId, paperTitle, roleZh: t.roleInPaperZh }];
      entry = { ...existing, aliases, paperRoles }; // masteryStatus and intuitionZh inherited
    } else {
      entry = createTermEntry({
        canonicalTerm: t.canonicalTerm.trim(),
        aliases: t.aliases,
        intuitionZh: t.intuitionZh,
        paperRoles: [{ workspaceId, paperTitle, roleZh: t.roleInPaperZh }],
      });
    }
    terms.push(entry);
  }

  // also mark terms the paper was already linked to (re-ingest, user-collected terms)
  const linkedItems = await storage.listDictionary({ workspaceId, kind: 'domain_term' });
  for (const { entry: e } of linkedItems) {
    if (e.kind === 'domain_term' && !terms.some((t) => t.id === e.id)) terms.push(e);
  }

  const firstAnchors = assignTermOccurrences(folds, terms.map(termForms), workspaceId);
  for (const entry of terms) {
    const anchor = firstAnchors.get(entry.id) ?? null;
    if (!entry.firstAnchor && anchor) entry.firstAnchor = anchor;
    await storage.upsertDictionaryEntry(entry);
    const existingLink = linkedItems.find((i) => i.entry.id === entry.id)?.link;
    const link: PaperDictionaryLink = {
      workspaceId,
      entryId: entry.id,
      firstAnchor: anchor ?? existingLink?.firstAnchor ?? null,
      addedBy: existingLink?.addedBy ?? 'ai',
      createdAt: existingLink?.createdAt ?? nowIso(),
    };
    await storage.linkDictionaryEntry(link);
  }

  const existingSymbols = (await storage.listDictionary({ workspaceId, kind: 'math_symbol' }))
    .map((i) => i.entry)
    .filter((e): e is MathSymbolEntry => e.kind === 'math_symbol');
  for (const s of extraction.symbols) {
    const latex = s.latexSymbol.trim().replace(/^\$+|\$+$/g, '');
    if (!latex) continue;
    const prev = existingSymbols.find((e) => e.latexSymbol === latex);
    const definedAtAnchor = anchorForSourceParagraph(folds, workspaceId, s.definedAtParagraph);
    const entry = prev
      ? { ...prev, meaningZh: s.meaningZh, dimensionsOrType: s.dimensionsOrType ?? prev.dimensionsOrType, definedAtAnchor: definedAtAnchor ?? prev.definedAtAnchor }
      : createSymbolEntry({ workspaceId, latexSymbol: latex, meaningZh: s.meaningZh, dimensionsOrType: s.dimensionsOrType ?? null, definedAtAnchor });
    await storage.upsertDictionaryEntry(entry);
    if (!prev) existingSymbols.push(entry);
  }

  return storage.listDictionary({ workspaceId });
}

/**
 * "收词典": store a classified selection. Merges with an existing global entry of the same kind and key (adds the
 * example sentence / paper role, keeps masteryStatus) and links it to the paper.
 */
export async function storeCollected(
  storage: StorageAdapter,
  params: {
    workspaceId: string;
    paperTitle: string;
    classification: CollectClassification;
    contextSentence: string;
    anchor: PaperAnchor;
  },
): Promise<{ item: PaperDictionaryItem; merged: boolean }> {
  const { workspaceId, paperTitle, classification: c, contextSentence, anchor } = params;
  const key = c.kind === 'language_vocab' ? c.lemma : c.canonicalTerm;
  const existing = await storage.findDictionaryEntryByKey(c.kind, key);
  let entry: LanguageVocabEntry | DomainTermEntry;
  if (c.kind === 'language_vocab') {
    const example = contextSentence.trim()
      ? [{ sentence: contextSentence.trim(), workspaceId, paperTitle, pageNumber: anchor.pageNumber }]
      : [];
    if (existing && existing.kind === 'language_vocab') {
      const examples = [...existing.examples];
      for (const ex of example) if (!examples.some((x) => x.sentence === ex.sentence)) examples.push(ex);
      const collocations = [...existing.collocations];
      for (const col of c.collocations) if (!collocations.includes(col)) collocations.push(col);
      entry = { ...existing, examples, collocations, phonetic: existing.phonetic ?? c.phonetic ?? null };
    } else {
      entry = createVocabEntry({
        lemma: c.lemma.trim(),
        phonetic: c.phonetic ?? null,
        contextualMeaningZh: c.contextualMeaningZh,
        collocations: c.collocations,
        examples: example,
      });
    }
  } else if (existing && existing.kind === 'domain_term') {
    const aliases = [...existing.aliases];
    for (const a of c.aliases) if (!aliases.some((x) => dictionaryKey(x) === dictionaryKey(a))) aliases.push(a);
    const paperRoles = existing.paperRoles.some((r) => r.workspaceId === workspaceId)
      ? existing.paperRoles
      : [...existing.paperRoles, { workspaceId, paperTitle, roleZh: c.roleInPaperZh }];
    entry = { ...existing, aliases, paperRoles, firstAnchor: existing.firstAnchor ?? anchor };
  } else {
    entry = createTermEntry({
      canonicalTerm: c.canonicalTerm.trim(),
      aliases: c.aliases,
      intuitionZh: c.intuitionZh,
      paperRoles: [{ workspaceId, paperTitle, roleZh: c.roleInPaperZh }],
      firstAnchor: anchor,
    });
  }
  const saved = (await storage.upsertDictionaryEntry(entry)) as LanguageVocabEntry | DomainTermEntry;
  const prevLink = (await storage.listDictionary({ workspaceId, kind: saved.kind })).find((i) => i.entry.id === saved.id)?.link;
  const link: PaperDictionaryLink = prevLink ?? { workspaceId, entryId: saved.id, firstAnchor: anchor, addedBy: 'user', createdAt: nowIso() };
  if (!prevLink) await storage.linkDictionaryEntry(link);
  return { item: { entry: saved, link }, merged: Boolean(existing && existing.kind === c.kind) };
}
