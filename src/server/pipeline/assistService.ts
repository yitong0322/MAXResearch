// Reading assists: micro explanation, sentence-aligned translation, single-sentence
// assist, "收词典" and CitationCardBox. Citation metadata only ever comes from ScholarMetadataAdapter or the
// paper's own reference list; without a scholar adapter everything is treated as offline (unverifiedPaper).
import type { ModelGatewayAdapter, ScholarMetadataAdapter, StorageAdapter } from '../../shared/adapters';
import type {
  CitationCardResponse,
  CollectDictionaryResponse,
  MicroExplainResponse,
  TranslateResponse,
} from '../../shared/api';
import { translated } from '../../shared/cardText';
import { unverifiedPaper } from '../../shared/factories';
import {
  CollectClassificationSchema,
  TranslationOutputSchema,
  type CitationCardBodySchema,
  type CollectDictionaryBodySchema,
  type MicroExplainBodySchema,
  type TranslateBodySchema,
} from '../../shared/schemas';
import { paperKey } from '../../shared/text';
import type { CitationCardBoxPayload, PaperMeta, ParsedPaper, ParsedReference, SentencePair, VerifiedPaper } from '../../shared/types';
import type { z } from 'zod';
import { ApiError } from '../http';
import { paperTerms, storeCollected, termForms } from './dictionaryService';
import {
  cleanMicroText,
  isMicroCompliant,
  isWrittenInChinese,
  missingTerms,
  shortenMicro,
  stripUnsupportedNumbers,
  unsupportedNumbers,
} from './guards';
import { generateJson, generatePlain, truncate } from './llm';
import {
  citationContexts,
  findWorkspacePaper,
  paperFullText,
  paperTitleOf,
  referenceMeta,
  requireSnapshot,
} from './paperContext';
import {
  CITATION_CARD_SYSTEM_PROMPT,
  COLLECT_SYSTEM_PROMPT,
  MICRO_SYSTEM_PROMPT,
  SENTENCE_SYSTEM_PROMPT,
  TRANSLATE_SYSTEM_PROMPT,
} from './prompts';

export interface AssistDeps {
  storage: StorageAdapter;
  gateway: ModelGatewayAdapter;
  scholar?: ScholarMetadataAdapter;
}

/** Verify a cited paper; offline / no adapter / adapter failure → unverified with the reference-list metadata. */
export async function verifyCitation(scholar: ScholarMetadataAdapter | undefined, fallback: PaperMeta): Promise<VerifiedPaper> {
  if (!scholar) return unverifiedPaper(fallback);
  try {
    return await scholar.verify(
      { doi: fallback.doi, arxivId: fallback.arxivId, title: fallback.title, authors: fallback.authors, year: fallback.year },
      fallback,
    );
  } catch {
    return unverifiedPaper(fallback);
  }
}

function termRuleLine(terms: string[]): string {
  return terms.length ? `Domain terms of this paper (keep them in English): ${terms.join(', ')}\n` : '';
}

export function createAssistService(deps: AssistDeps) {
  const { storage, gateway, scholar } = deps;

  async function paperOf(workspaceId: string) {
    const snapshot = await requireSnapshot(storage, workspaceId);
    const paper = await findWorkspacePaper(storage, snapshot);
    return { snapshot, parsed: paper?.parsed ?? null, sourceId: paper?.sourceId ?? null };
  }

  function findReference(parsed: ParsedPaper | null, referenceIndex: number): ParsedReference {
    const ref = parsed?.references.find((r) => r.index === referenceIndex);
    if (!ref) throw new ApiError('NOT_FOUND', `Reference [${referenceIndex}] not found in this paper`);
    return ref;
  }

  // ---- micro -----------------------------------------------------------------

  async function microExplain(workspaceId: string, body: z.infer<typeof MicroExplainBodySchema>): Promise<MicroExplainResponse> {
    const { snapshot, parsed } = await paperOf(workspaceId);
    const terms = (await paperTerms(storage, workspaceId)).map((t) => t.canonicalTerm);
    let citation: VerifiedPaper | null = null;
    let user: string;
    if (body.kind === 'citation') {
      const ref = findReference(parsed, body.referenceIndex);
      citation = await verifyCitation(scholar, referenceMeta(ref));
      user = [
        `Paper being read: ${paperTitleOf(snapshot)}`,
        `Explain citation [${ref.index}]. Reference entry: ${truncate(ref.rawText, 500)}`,
        citation.verificationStatus === 'verified' && citation.meta.abstract
          ? `Official abstract (verified): ${truncate(citation.meta.abstract, 1500)}`
          : 'No verified external record: rely only on the reference entry and the citing context.',
        `Citing context: ${truncate(body.contextText, 2000)}`,
        termRuleLine(terms),
      ].join('\n');
    } else {
      user = [
        `Paper being read: ${paperTitleOf(snapshot)}`,
        `Explain this side concept: ${body.text}`,
        `Context: ${truncate(body.contextText, 2000)}`,
        termRuleLine(terms),
      ].join('\n');
    }

    // up to two generations; an over-long or English answer is retried once, telling the model what was wrong. A
    // Chinese answer that is still too long is shortened; an answer that is not in Chinese is never returned.
    const limits = 'At most 2 sentences and 80 characters in total.';
    let chinese = '';
    let problem = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const prompt = attempt === 0 ? user : `${user}\n${problem}`;
      const text = cleanMicroText(await generatePlain(gateway, { tier: 'fast', system: MICRO_SYSTEM_PROMPT, user: prompt, maxTokens: 300 }));
      const inChinese = isWrittenInChinese(text);
      if (inChinese && isMicroCompliant(text)) return { text, citation };
      if (inChinese) chinese = text;
      problem = inChinese
        ? `Your previous answer was too long. ${limits}`
        : `Your previous answer was not in Chinese. Write it in Chinese and keep only the domain terms in English. ${limits}`;
    }
    const shortened = chinese ? shortenMicro(chinese) : null;
    if (!shortened) throw new ApiError('MODEL_ERROR', 'The model did not produce a compliant micro explanation');
    return { text: shortened, citation };
  }

  // ---- translation -------------------------------------------------------------

  async function translate(workspaceId: string, body: z.infer<typeof TranslateBodySchema>): Promise<TranslateResponse> {
    const snapshot = await requireSnapshot(storage, workspaceId);
    const box = snapshot.boxes.find((b) => b.id === body.boxId);
    if (!box || box.type !== 'fold') throw new ApiError('NOT_FOUND', `FoldBox ${body.boxId} not found`);
    const terms = (await paperTerms(storage, workspaceId)).map(termForms);
    const termNames = terms.map((t) => t.forms[0]);
    const wanted = body.paragraphIndexes ?? box.payload.paragraphs.map((_, i) => i);
    const filled: TranslateResponse['filled'] = [];

    for (const paragraphIndex of [...new Set(wanted)]) {
      const p = box.payload.paragraphs[paragraphIndex];
      if (!p || p.kind === 'equation' || !p.sentences.length) continue;
      const list = p.sentences.map((s, i) => `[${i}] ${s.en}`).join('\n');
      const out = await generateJson(gateway, {
        tier: 'fast',
        system: TRANSLATE_SYSTEM_PROMPT,
        user: `${termRuleLine(termNames)}Sentences:\n${list}`,
        schema: TranslationOutputSchema,
        check: (v) => {
          const byIndex = new Map(v.sentences.map((s) => [s.index, s.zhAssist]));
          const missingIdx = p.sentences.map((_, i) => i).filter((i) => !byIndex.get(i)?.trim());
          if (missingIdx.length) return `sentences ${missingIdx.join(', ')} are missing`;
          const lost = p.sentences.flatMap((s, i) => missingTerms(s.en, byIndex.get(i) ?? '', terms));
          return lost.length ? `these domain terms must stay in English: ${[...new Set(lost)].join(', ')}` : null;
        },
      });
      const byIndex = new Map(out.sentences.map((s) => [s.index, s.zhAssist.trim()]));
      // a sentence whose translation still drops a domain term after the retry is left untranslated
      const sentences: SentencePair[] = p.sentences.map((s, i) => {
        const zh = byIndex.get(i);
        return { ...s, zhAssist: zh && !missingTerms(s.en, zh, terms).length ? zh : s.zhAssist };
      });
      filled.push({ paragraphIndex, sentences });
    }

    await storage.updateBox(workspaceId, box.id, (b) => translated(b, filled));
    return { filled };
  }

  // ---- 档位 A ----------------------------------------------------------------------

  async function sentenceAssist(workspaceId: string, sentence: string, contextText?: string): Promise<string> {
    await requireSnapshot(storage, workspaceId);
    const terms = (await paperTerms(storage, workspaceId)).map(termForms);
    const user = `${termRuleLine(terms.map((t) => t.forms[0]))}${contextText ? `Context: ${truncate(contextText, 2000)}\n` : ''}Sentence: ${sentence}`;
    let text = await generatePlain(gateway, { tier: 'fast', system: SENTENCE_SYSTEM_PROMPT, user, maxTokens: 600 });
    const lost = missingTerms(sentence, text, terms);
    if (lost.length) {
      text = await generatePlain(gateway, {
        tier: 'fast',
        system: SENTENCE_SYSTEM_PROMPT,
        user: `${user}\nKeep these domain terms in English: ${lost.join(', ')}`,
        maxTokens: 600,
      });
    }
    return text;
  }

  // ---- 收词典 ------------------------------------------------------------------------

  async function collect(workspaceId: string, body: z.infer<typeof CollectDictionaryBodySchema>): Promise<CollectDictionaryResponse> {
    const snapshot = await requireSnapshot(storage, workspaceId);
    const hint = body.kindHint ? `The reader thinks it is a ${body.kindHint}; follow that unless clearly wrong.\n` : '';
    const classification = await generateJson(gateway, {
      tier: 'fast',
      system: COLLECT_SYSTEM_PROMPT,
      user: `${hint}Selected: ${body.text}\nSentence: ${truncate(body.contextSentence, 2000)}\nPaper: ${paperTitleOf(snapshot)}`,
      schema: CollectClassificationSchema,
    });
    return storeCollected(storage, {
      workspaceId,
      paperTitle: paperTitleOf(snapshot),
      classification,
      contextSentence: body.contextSentence,
      anchor: { ...body.anchor, workspaceId },
    });
  }

  // ---- CitationCardBox --------------------------------------------------------------

  async function citationCard(workspaceId: string, body: z.infer<typeof CitationCardBodySchema>): Promise<CitationCardResponse> {
    const { snapshot, parsed } = await paperOf(workspaceId);
    const target = body.boxId ? snapshot.boxes.find((b) => b.id === body.boxId) : undefined;
    if (body.boxId && (!target || target.type !== 'citation')) throw new ApiError('NOT_FOUND', `CitationCardBox ${body.boxId} not found`);

    let referenceIndex = body.referenceIndex ?? null;
    let fallback: PaperMeta | null = null;
    if (body.readNextItemId) {
      const item = await storage.getReadNext(body.readNextItemId);
      if (!item || item.workspaceId !== workspaceId) throw new ApiError('NOT_FOUND', `Read-next item ${body.readNextItemId} not found`);
      if (item.kind !== 'paper') throw new ApiError('BAD_REQUEST', 'Only paper items can become a citation card');
      referenceIndex = referenceIndex ?? item.referenceIndex;
      fallback = item.paper?.meta ?? null;
    }
    const ref = referenceIndex != null ? parsed?.references.find((r) => r.index === referenceIndex) ?? null : null;
    if (ref) fallback = referenceMeta(ref);
    if (!fallback) {
      if (target?.type === 'citation') fallback = target.payload.paper.meta;
      else throw new ApiError('BAD_REQUEST', 'Give a referenceIndex, a readNextItemId or an existing citation boxId');
    }

    const paper = await verifyCitation(scholar, fallback);
    const abstract = paper.verificationStatus === 'verified' ? paper.meta.abstract : null;

    const current = parsed ? paperFullText(parsed, 30_000) : '';
    const contexts = parsed && referenceIndex != null ? citationContexts(parsed, referenceIndex) : '';
    const material = [
      `Current paper: ${paperTitleOf(snapshot)}`,
      `Current paper text:\n${current || '(not available)'}`,
      `Where the current paper cites it:\n${contexts || '(no citing sentences found)'}`,
      `Cited paper as listed in the reference list: ${ref?.rawText ?? fallback.title}`,
      abstract ? `Cited paper official abstract (verified source):\n${abstract}` : 'Cited paper abstract: not available (unverified).',
    ].join('\n\n');
    const terms = (await paperTerms(storage, workspaceId)).map((t) => t.canonicalTerm);
    const user = `${material}\n\n${termRuleLine(terms)}`;

    let text = await generatePlain(gateway, { tier: 'strong', system: CITATION_CARD_SYSTEM_PROMPT, user, maxTokens: 1500 });
    const groundTruth = `${material}\n${paper.meta.year ?? ''}`;
    let bad = unsupportedNumbers(text, groundTruth);
    if (bad.length) {
      text = await generatePlain(gateway, {
        tier: 'strong',
        system: CITATION_CARD_SYSTEM_PROMPT,
        user: `${user}\nYour previous answer used numbers that are not in the material (${bad.join(', ')}). Remove them.`,
        maxTokens: 1500,
      });
      bad = unsupportedNumbers(text, groundTruth);
      if (bad.length) text = stripUnsupportedNumbers(text, groundTruth);
    }

    const base: CitationCardBoxPayload | null = target?.type === 'citation' ? target.payload : null;
    const payload: CitationCardBoxPayload = {
      citationKey: ref?.key ?? base?.citationKey ?? paperKey(fallback),
      referenceIndex: ref?.index ?? referenceIndex ?? base?.referenceIndex ?? null,
      paper,
      abstract,
      comparisonWithCurrentZh: text,
      status: 'ready',
    };
    if (target) await storage.updateBox(workspaceId, target.id, (b) => (b.type === 'citation' ? { ...b, payload } : b));
    return { payload };
  }

  return { microExplain, translate, sentenceAssist, collect, citationCard };
}

export type AssistService = ReturnType<typeof createAssistService>;
