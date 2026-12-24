// Two-stage AI ingest of one parsed paper.
//   parse_done → paper_meta
//   Stage 1: the argumentation tree (five stages, in them the sections of the paper as deep as they go) → tree nodes
//            and a pending card for every section with words of its own are saved and sent as skeleton_ready. In
//            parallel the core domain terms and math symbols are extracted and merged into the global dictionary
//            (mastery inherited) → dictionary_ready.
//   Stage 2: the text of the cards, ≤3 in parallel (card_written per card); figures and tables, each with the card that
//            speaks of it, and what they prove (figure_added…, edges_added); 2–3 interactive suggestions
//            (suggestions_ready); paper relations; the links between the cards (links_ready: without them the import is
//            still complete, and says why there are none); done.
// The original text is never model output: FoldParagraph.text is ParsedParagraph.text copied verbatim. Where anything
// stands on the screen is not stored: the views work it out (src/shared/outline.ts).
//
// The user can work in the document while it is filled. So the run adds its cards and figures, and from then on writes
// only what the model made into them (storage.updateBox): a card that was renamed, moved or marked meanwhile stays so,
// and one that was taken away is left out of the rest of the run.
//
// Resume: when the source already has cards (an earlier run was cut off by a closed tab or a server restart, or ingest
// is simply asked again), the run reuses them and only does what is still missing — cards that are not `ready`,
// figures without a box, the dictionary, the paper relations, and the links while no two of its cards are linked. It
// never takes the paper apart a second time.
import { z } from 'zod';
import type { ModelGatewayAdapter, StorageAdapter } from '../../shared/adapters';
import { apiPaths } from '../../shared/api';
import { withoutRepeats, written } from '../../shared/cardText';
import { createBox, createEdge, newId } from '../../shared/factories';
import { homeOfFigure } from '../../shared/figureHome';
import { stagesOf } from '../../shared/outline';
import {
  DictionaryExtractionSchema,
  FigureAnalysisOutputSchema,
  FoldLevelsOutputSchema,
  PaperRelationsOutputSchema,
  SkeletonOutputSchema,
  type DictionaryExtraction,
  type FoldLevelsOutput,
  type SkeletonNode,
} from '../../shared/schemas';
import { paperKey, toSentencePairs } from '../../shared/text';
import type {
  ArgumentTreeNode,
  CanvasBox,
  CanvasEdge,
  CardWriting,
  DomainTermEntry,
  FigureTableBox,
  FigureWriting,
  FoldBox,
  FoldParagraph,
  IngestSseEvent,
  InteractiveSuggestion,
  ParsedFigure,
  ParsedPaper,
  ParsedParagraph,
  PaperRelation,
  WorkspaceSnapshot,
} from '../../shared/types';
import { ApiError } from '../http';
import { mergeExtractedDictionary, paperTerms } from './dictionaryService';
import { findLinks } from './findLinks';
import { errorMessage, generateJson, mapLimit, truncate } from './llm';
import { referenceMeta, requireSnapshot } from './paperContext';
import {
  DICTIONARY_SYSTEM_PROMPT,
  FIGURE_SYSTEM_PROMPT,
  FOLD_SYSTEM_PROMPT,
  RELATIONS_SYSTEM_PROMPT,
  SKELETON_SYSTEM_PROMPT,
  SUGGESTION_PICK_SYSTEM_PROMPT,
} from './prompts';

export interface PipelineDeps {
  storage: StorageAdapter;
  gateway: ModelGatewayAdapter;
  /** Max parallel stage-2 generations. Default 3. */
  concurrency?: number;
}

export interface RunIngestParams {
  workspaceId: string;
  sourceId: string;
  onEvent: (ev: IngestSseEvent) => void;
  signal?: AbortSignal;
}

export interface RegenerateParams {
  workspaceId: string;
  boxId: string;
  forceOverwrite?: boolean;
}

export const EVIDENCE_LABELS: Record<'supports_claim' | 'ablation_proof' | 'unverified_assumption', string> = {
  supports_claim: '实验数据支撑',
  ablation_proof: '消融印证',
  unverified_assumption: '仅作者假设',
};

const SuggestionPickSchema = z.object({ picks: z.array(z.number().int().nonnegative()).min(1) });

const MAX_SKELETON_CHARS = 60_000;
const MAX_DICTIONARY_CHARS = 50_000;
const MAX_FOLD_CHARS = 24_000;
const MAX_SUGGESTIONS = 3;
/** What an ingest ends with when its document was deleted while it ran. */
export const DOCUMENT_DELETED = '这份文档已经删除，拆解已停止。';

// ---------------------------------------------------------------------------
// Prompt inputs
// ---------------------------------------------------------------------------

const paraLine = (p: ParsedParagraph, maxChars: number) => {
  const page = p.pageNumber != null ? ` (p.${p.pageNumber})` : '';
  if (p.kind === 'heading') return `[${p.index}]${page} ${'#'.repeat(p.headingLevel ?? 1)} ${p.text}`;
  const body = p.kind === 'equation' ? `$$ ${p.latex ?? p.text} $$` : p.text;
  return `[${p.index}]${page} ${truncate(body, maxChars)}`;
};

function skeletonUserPrompt(parsed: ParsedPaper, paragraphs: ParsedParagraph[]): string {
  let perPara = 260;
  while (perPara > 40 && paragraphs.length * (perPara + 16) > MAX_SKELETON_CHARS) perPara = Math.floor(perPara * 0.7);
  return [
    `Paper: ${parsed.meta.title}`,
    `Blocks: ${paragraphs.length} (indices ${paragraphs[0].index}–${paragraphs.at(-1)!.index})`,
    '',
    ...paragraphs.map((p) => paraLine(p, perPara)),
  ].join('\n');
}

function dictionaryUserPrompt(parsed: ParsedPaper, paragraphs: ParsedParagraph[]): string {
  let body = '';
  for (const p of paragraphs) {
    const line = `${paraLine(p, 4000)}\n`;
    if (body.length + line.length > MAX_DICTIONARY_CHARS) break;
    body += line;
  }
  return `Paper: ${parsed.meta.title}\n\n${body.trim()}`;
}

function foldUserPrompt(paperTitle: string, path: string[], paragraphs: FoldParagraph[], terms: string[]): string {
  let body = '';
  for (const p of paragraphs) {
    const page = p.pageNumber != null ? `(p.${p.pageNumber}) ` : '';
    const line = `${page}${p.kind === 'equation' ? `$$ ${p.latex ?? p.text} $$` : p.text}\n\n`;
    if (body.length + line.length > MAX_FOLD_CHARS) {
      body += '[…remaining blocks omitted for length…]';
      break;
    }
    body += line;
  }
  const termLine = terms.length ? `\nDomain terms of this paper (keep them in English): ${terms.join(', ')}\n` : '';
  return `Paper: ${paperTitle}\nCard path: ${path.join(' > ')}${termLine}\nOriginal blocks:\n\n${body.trim()}`;
}

/**
 * What the model is given of the inside of a figure or table. A paper that came as HTML brings the cells of its
 * tables; of a PDF there is only the text that was read off the page (FigureTableBox).
 */
function figureContent(fig: ParsedFigure): string {
  if (fig.structuredData) {
    return `\nTable data:\n${[fig.structuredData.columns.join(' | '), ...fig.structuredData.rows.slice(0, 40).map((r) => r.join(' | '))].join('\n')}`;
  }
  const printed = fig.printedText?.trim();
  if (!printed) return '';
  return fig.kind === 'table'
    ? `\nText printed in the table (read off the PDF row by row, cells separated by " | "):\n${printed}`
    : `\nText printed in the figure (labels, legend and axis values read off the PDF, not results):\n${printed}`;
}

function figureUserPrompt(paperTitle: string, fig: ParsedFigure, cards: Card[]): string {
  const list = cards.map(({ box: { payload }, path }, i) =>
    `[${i}] (${path[0]}) ${payload.title}: ${truncate(payload.levels.takeaway || payload.paragraphs.map((p) => p.text).join(' '), 240)}`);
  return `Paper: ${paperTitle}\n${fig.label} (p.${fig.pageNumber ?? '?'}): ${fig.caption}${figureContent(fig)}\n\nCards:\n${list.join('\n')}`;
}

// ---------------------------------------------------------------------------
// The model's tree → sections and their cards
// ---------------------------------------------------------------------------

interface Section {
  node: ArgumentTreeNode;
  /** First and last paragraph, as positions in the paragraphs that have text. */
  range: [number, number];
  path: string[];
  parent: Section | null;
  kids: Section[];
}

interface Card {
  box: FoldBox;
  /** The titles of the stage and the sections it is in. */
  path: string[];
}

const isInside = (a: Section | null, b: Section): boolean => a !== null && (a.parent === b || isInside(a.parent, b));

/**
 * The section each paragraph is in: the smallest around it. A card is one piece of the paper, so what stands between or
 * after the parts of a section goes with the part before; a heading with nothing but parts under it goes with the first.
 */
function ownersOf(paragraphs: ParsedParagraph[], sections: Section[]): Section[] {
  const size = (s: Section) => s.range[1] - s.range[0];
  const owner = paragraphs.map((_, i) => {
    const around = sections.filter((s) => s.range[0] <= i && i <= s.range[1]);
    const smallest = around.reduce<Section | null>((a, b) => (a && (size(a) < size(b) || (size(a) === size(b) && !isInside(b, a))) ? a : b), null);
    return smallest?.kids.some((k) => k.range[1] < i) ? null : smallest;
  });
  const isHeading = (i: number) => paragraphs[i].kind === 'heading';
  for (let i = owner.length - 2; i >= 0; i--) if (!owner[i] && isHeading(i)) owner[i] = owner[i + 1];
  for (let i = 1; i < owner.length; i++) owner[i] ??= owner[i - 1];
  for (let i = owner.length - 2; i >= 0; i--) owner[i] ??= owner[i + 1];
  for (let i = owner.length - 2; i >= 0; i--) if (isHeading(i) && owner[i] && isInside(owner[i + 1], owner[i]!)) owner[i] = owner[i + 1];
  return owner.map((s) => s ?? sections[0]);
}

/** The new nodes of the tree, in the stages that are `there`, and a card for every section with words of its own. */
function buildTree(
  workspaceId: string,
  sourceId: string,
  parsed: ParsedPaper,
  paragraphs: ParsedParagraph[],
  skeleton: z.infer<typeof SkeletonOutputSchema>,
  there: ArgumentTreeNode[],
): { treeNodes: ArgumentTreeNode[]; cards: Card[] } {
  // the model's ranges use ParsedParagraph.index
  const positionOf = (index: number) => Math.max(0, paragraphs.filter((p) => p.index <= index).length - 1);
  const stages = stagesOf({ treeNodes: there, workspace: { id: workspaceId } });
  const sections: Section[] = [];
  const build = (s: SkeletonNode, under: ArgumentTreeNode, parent: Section | null, order: number): Section => {
    const [from, to] = s.paragraphRange.map(positionOf).sort((a, b) => a - b);
    const node: ArgumentTreeNode = { id: newId('tn'), workspaceId, parentId: under.id, stage: null, title: s.title, order };
    const section: Section = { node, range: [from, to], path: [...(parent?.path ?? [under.title]), s.title], parent, kids: [] };
    sections.push(section);
    section.kids = (s.children ?? []).map((c, i) => build(c, node, section, i));
    if (section.kids.length && s.takeaway?.trim()) node.takeaway = s.takeaway.trim();
    return section;
  };
  for (const node of stages) {
    const said = skeleton.stages.filter((s) => s.stage === node.stage);
    const takeaway = said.flatMap((s) => s.takeaway?.trim() || [])[0];
    if (takeaway && !there.includes(node)) node.takeaway = takeaway;
    const before = there.filter((n) => n.parentId === node.id).length;
    said.flatMap((s) => s.nodes).forEach((n, i) => build(n, node, null, before + i));
  }
  // the model gave stages but nothing in them: one card with everything in the first
  if (!sections.length) build({ title: skeleton.title, paragraphRange: [paragraphs[0].index, paragraphs.at(-1)!.index] }, stages[0], null, 0);

  const owners = ownersOf(paragraphs, sections);
  const cards = sections.flatMap((section): Card[] => {
    const own = paragraphs.filter((_, i) => owners[i] === section);
    if (!own.length) return [];
    const box = createBox({
      type: 'fold',
      workspaceId,
      treeNodeId: section.node.id,
      payload: {
        title: section.node.title,
        sourceId,
        status: 'pending',
        paragraphs: own.map((p) => ({
          sourceParagraphIndex: p.index,
          kind: p.kind,
          text: p.text, // verbatim original
          ...(p.latex !== undefined ? { latex: p.latex } : {}),
          pageNumber: p.pageNumber,
          sentences: p.kind === 'equation' ? [] : toSentencePairs(p.text),
        })),
        citationMentions: own.flatMap((p, paragraphIndex) =>
          parsed.citationMentions
            .filter((m) => m.paragraphIndex === p.index)
            .map((m) => ({ paragraphIndex, start: m.start, end: m.end, referenceIndexes: [...m.referenceIndexes] })),
        ),
      },
    });
    return [{ box, path: section.path }];
  });
  return { treeNodes: [...stages.filter((n) => !there.includes(n)), ...sections.map((s) => s.node)], cards };
}

/** A card of the paper as it is stored, with where it stands now. The user's own cards have no words of the paper. */
const isOfPaper = (b: CanvasBox): b is FoldBox => b.type === 'fold' && b.payload.paragraphs.length > 0;
function cardOf(box: FoldBox, treeNodes: ArgumentTreeNode[]): Card {
  const byId = new Map(treeNodes.map((n) => [n.id, n]));
  const way: ArgumentTreeNode[] = [];
  for (let n = byId.get(box.treeNodeId ?? ''); n && !way.includes(n); n = byId.get(n.parentId ?? '')) way.unshift(n);
  return { box, path: way.length ? way.map((n) => n.title) : [box.payload.title] };
}

/** Sources with a run in flight in this process, so two tabs cannot fill the same cards at once. */
const runningIngests = new Set<string>();

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

export function createIngestPipeline(deps: PipelineDeps) {
  const { storage, gateway } = deps;
  const concurrency = deps.concurrency ?? 3;

  async function loadParsed(workspaceId: string, sourceId: string): Promise<ParsedPaper> {
    const source = await storage.getSourceDocument(sourceId);
    if (!source || source.workspaceId !== workspaceId) throw new ApiError('NOT_FOUND', `Source ${sourceId} not found`);
    const parsed = await storage.getParsedPaper(sourceId);
    if (!parsed) throw new ApiError('NOT_FOUND', `Source ${sourceId} has not been parsed`);
    if (!parsed.paragraphs.some((p) => p.text.trim() && p.kind !== 'equation')) {
      throw new ApiError('EMPTY_OR_SCANNED_PDF', 'The paper has no extractable text layer');
    }
    return parsed;
  }

  async function generateLevels(paperTitle: string, path: string[], paragraphs: FoldParagraph[], terms: string[], signal?: AbortSignal) {
    const { takeaway, key, interactiveSuggestion }: FoldLevelsOutput = await generateJson(gateway, {
      tier: 'fast',
      system: FOLD_SYSTEM_PROMPT,
      user: foldUserPrompt(paperTitle, path, paragraphs, terms),
      schema: FoldLevelsOutputSchema,
      signal,
    });
    return { levels: withoutRepeats({ takeaway, key }), suggestion: interactiveSuggestion };
  }

  function analyzeFigure(paperTitle: string, fig: ParsedFigure, cards: Card[], signal?: AbortSignal) {
    return generateJson(gateway, {
      tier: 'fast',
      system: FIGURE_SYSTEM_PROMPT,
      user: figureUserPrompt(paperTitle, fig, cards),
      schema: FigureAnalysisOutputSchema,
      signal,
    });
  }

  async function runIngest(params: RunIngestParams): Promise<void> {
    const key = `${params.workspaceId}/${params.sourceId}`;
    if (runningIngests.has(key)) throw new ApiError('BAD_REQUEST', '这篇论文正在拆解中，等它完成后再试。');
    runningIngests.add(key);
    try {
      await runIngestOnce(params);
    } finally {
      runningIngests.delete(key);
    }
  }

  /**
   * Watches a document for the length of one ingest. The user may delete it in the sidebar meanwhile. From that
   * moment the run asks the model for nothing more (calls under way are cancelled through `signal`) and writes
   * nothing: saving the canvas of a deleted document would bring it back into the list.
   */
  function watchDocument(workspaceId: string, callerSignal?: AbortSignal) {
    const stop = new AbortController();
    if (callerSignal?.aborted) stop.abort();
    else callerSignal?.addEventListener('abort', () => stop.abort(), { once: true });
    let gone = false;
    const lookUp = async (): Promise<WorkspaceSnapshot | null> => {
      // in the trash is gone, too: what is made by now waits there with it, and nothing more is paid for
      const now = gone || (await storage.isInTrash(workspaceId)) ? null : await storage.getWorkspaceSnapshot(workspaceId);
      if (!now && !gone) {
        gone = true;
        stop.abort();
      }
      return now;
    };
    return {
      /** The caller's signal, also aborted once the document is found deleted. */
      signal: stop.signal,
      /** The document as it is stored now. Throws when it was deleted. Ask before a model call and before a write. */
      async now(): Promise<WorkspaceSnapshot> {
        const now = await lookUp();
        if (!now) throw new ApiError('NOT_FOUND', DOCUMENT_DELETED);
        return now;
      },
      isGone: async (): Promise<boolean> => (await lookUp()) === null,
    };
  }
  type DocumentWatch = ReturnType<typeof watchDocument>;

  async function runIngestOnce(params: RunIngestParams): Promise<void> {
    const snapshot = await requireSnapshot(storage, params.workspaceId);
    const document = watchDocument(params.workspaceId, params.signal);
    try {
      await runStages(params, snapshot, document);
    } catch (err) {
      // whatever went wrong in a run whose document was deleted, the deletion is the reason to give
      if (await document.isGone().catch(() => false)) throw new ApiError('NOT_FOUND', DOCUMENT_DELETED);
      throw err;
    }
  }

  async function runStages(params: RunIngestParams, snapshot: WorkspaceSnapshot, document: DocumentWatch): Promise<void> {
    const { workspaceId, sourceId, onEvent } = params;
    const signal = document.signal;
    const parsed = await loadParsed(workspaceId, sourceId);
    const paragraphs = parsed.paragraphs.filter((p) => p.text.trim() || (p.kind === 'equation' && p.latex?.trim()));
    onEvent({
      type: 'parse_done',
      sourceId,
      paragraphCount: paragraphs.length,
      figureCount: parsed.figures.length,
      referenceCount: parsed.references.length,
      pageCount: parsed.pageCount,
    });

    let workspace = snapshot.workspace;
    if (!workspace.paper) workspace = await storage.updateWorkspace(workspaceId, { paper: parsed.meta });
    onEvent({ type: 'paper_meta', workspace });
    const paperTitle = workspace.paper?.title || parsed.meta.title || workspace.title;

    // ---- Stage 1 ------------------------------------------------------------
    const laidFolds = snapshot.boxes.filter(isOfPaper).filter((b) => b.payload.sourceId === sourceId);
    const resuming = laidFolds.length > 0;
    const needDictionary = !resuming || (await storage.listDictionary({ workspaceId })).length === 0;
    const dictionaryP: Promise<DictionaryExtraction | Error> | null = needDictionary
      ? generateJson(gateway, {
          tier: 'fast',
          system: DICTIONARY_SYSTEM_PROMPT,
          user: dictionaryUserPrompt(parsed, paragraphs),
          schema: DictionaryExtractionSchema,
          signal,
        }).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err))))
      : null;

    let cards: Card[];
    if (resuming) {
      cards = laidFolds.map((box) => cardOf(box, snapshot.treeNodes));
      onEvent({ type: 'skeleton_ready', treeNodes: structuredClone(snapshot.treeNodes), boxes: structuredClone(laidFolds), edges: [] });
    } else {
      const skeleton = await generateJson(gateway, {
        tier: 'fast',
        system: SKELETON_SYSTEM_PROMPT,
        user: skeletonUserPrompt(parsed, paragraphs),
        schema: SkeletonOutputSchema,
        signal,
      });
      // the document as it is now (the user may have changed it meanwhile); never the copy read at the start,
      // which would write a deleted document back
      const fresh = await document.now();
      const built = buildTree(workspaceId, sourceId, parsed, paragraphs, skeleton, fresh.treeNodes);
      cards = built.cards;
      const boxes = cards.map((c) => c.box);
      await storage.saveWorkspaceSnapshot({ ...fresh, treeNodes: [...fresh.treeNodes, ...built.treeNodes], boxes: [...fresh.boxes, ...boxes] });
      onEvent({ type: 'skeleton_ready', treeNodes: structuredClone(built.treeNodes), boxes: structuredClone(boxes), edges: [] });
    }
    const folds = cards.map((c) => c.box);

    /** Into the card as the run has it, as it is stored by now, and on the page. One that is gone by now stays away. */
    const write = async (box: FoldBox, writing: CardWriting) => {
      box.payload = { ...box.payload, errorMessage: undefined, ...writing };
      if (await storage.updateBox(workspaceId, box.id, (b) => written(b, writing))) onEvent({ type: 'card_written', boxId: box.id, writing });
    };
    const isThere = ({ boxes }: WorkspaceSnapshot, id: string) => boxes.some((b) => b.id === id);

    // dictionary: merge with the global one, then write where the terms stand into the cards
    let dictionaryItems;
    let areTermsPlaced = false;
    if (dictionaryP) {
      const extraction = await dictionaryP;
      await document.now(); // the terms of a paper that is gone must not reach the global dictionary
      try {
        dictionaryItems = await mergeExtractedDictionary(storage, {
          workspaceId,
          paperTitle,
          extraction: extraction instanceof Error ? { terms: [], symbols: [] } : extraction,
          folds,
        });
        areTermsPlaced = true;
      } catch {
        dictionaryItems = await storage.listDictionary({ workspaceId });
      }
    } else {
      dictionaryItems = await storage.listDictionary({ workspaceId });
    }
    onEvent({ type: 'dictionary_ready', items: dictionaryItems });
    if (areTermsPlaced) for (const box of folds) await write(box, { termOccurrences: box.payload.termOccurrences });
    if (signal.aborted) return;

    // ---- Stage 2A: the text of every card ---------------------------------------
    const termNames = (await paperTerms(storage, workspaceId)).map((t) => t.canonicalTerm);
    const candidates: Array<{ box: FoldBox; suggestion: InteractiveSuggestion; order: number }> = [];
    await mapLimit(
      cards.filter(({ box }) => box.payload.status !== 'ready'),
      concurrency,
      async ({ box, path }, order) => {
        if (!isThere(await document.now(), box.id)) return;
        try {
          const { levels, suggestion } = await generateLevels(paperTitle, path, box.payload.paragraphs, termNames, signal);
          if (suggestion) candidates.push({ box, suggestion, order });
          await write(box, { levels, status: 'ready' });
        } catch (err) {
          if (signal.aborted) return;
          await document.now(); // a card that could not be saved because the document is gone is not a failed card
          await write(box, { status: 'error', errorMessage: errorMessage(err) }).catch(() => undefined); // one card's storage failure must not stop the rest
        }
      },
      signal,
    );
    if (signal.aborted) return;

    // ---- Stage 2B: figures / tables and what they prove -------------------------
    const evidence: CanvasEdge[] = [];
    const laidFigureIds = new Set(
      snapshot.boxes.flatMap((b) => (b.type === 'figure_table' && b.payload.sourceId === sourceId && b.payload.figureId ? [b.payload.figureId] : [])),
    );
    await mapLimit(
      parsed.figures,
      concurrency,
      async (fig) => {
        if (laidFigureIds.has(fig.id)) return;
        const box: FigureTableBox = createBox({
          type: 'figure_table',
          workspaceId,
          payload: {
            kind: fig.kind,
            label: fig.label,
            sourceId,
            figureId: fig.id,
            imageUrl: fig.imagePath ? apiPaths.figureImage(sourceId, fig.id) : null,
            structuredData: fig.structuredData,
            caption: fig.caption, // verbatim
            pageNumber: fig.pageNumber,
            cropRect: fig.cropRect,
            status: 'pending',
          },
        });
        await document.now();
        const seen = new Set<string>();
        try {
          const out = await analyzeFigure(paperTitle, fig, cards, signal);
          box.payload = { ...box.payload, keyTakeawayZh: out.keyTakeawayZh, status: 'ready' };
          for (const link of out.links) {
            const target = folds[link.foldBoxIndex];
            if (!target || seen.has(target.id)) continue;
            seen.add(target.id);
            evidence.push(createEdge({ workspaceId, sourceBoxId: box.id, targetBoxId: target.id, relationType: link.relation, label: EVIDENCE_LABELS[link.relation] }));
          }
        } catch (err) {
          if (signal.aborted) return;
          box.payload = { ...box.payload, status: 'error', errorMessage: errorMessage(err) };
        }
        const now = await document.now(); // not stored, so not announced either
        const left = folds.filter((f) => isThere(now, f.id));
        box.homeId = homeOfFigure(box.payload, left, [...seen].filter((id) => isThere(now, id)));
        await storage.addBox(box).catch(() => undefined);
        onEvent({ type: 'figure_added', box: structuredClone(box) });
      },
      signal,
    );
    if (signal.aborted) return;
    const now = await document.now();
    const edges = evidence.filter((e) => isThere(now, e.sourceBoxId) && isThere(now, e.targetBoxId));
    if (edges.length) {
      await storage.saveWorkspaceSnapshot({ ...now, edges: [...now.edges, ...edges] });
      onEvent({ type: 'edges_added', edges: structuredClone(edges) });
    }

    // ---- Stage 2C: interactive suggestions ----------------------------------------
    candidates.sort((a, b) => a.order - b.order);
    const alreadySuggested = folds.filter((b) => b.payload.interactiveSuggestion);
    let picked = alreadySuggested.length ? [] : candidates;
    if (picked.length > MAX_SUGGESTIONS) {
      await document.now();
      try {
        const list = candidates.map((c, i) => `[${i}] ${c.box.payload.title}: ${c.suggestion.reason}`).join('\n');
        const { picks } = await generateJson(gateway, { tier: 'fast', system: SUGGESTION_PICK_SYSTEM_PROMPT, user: list, schema: SuggestionPickSchema, signal });
        const chosen = [...new Set(picks)].filter((i) => i < candidates.length).slice(0, MAX_SUGGESTIONS);
        picked = chosen.length ? chosen.map((i) => candidates[i]) : candidates.slice(0, MAX_SUGGESTIONS);
      } catch {
        picked = candidates.slice(0, MAX_SUGGESTIONS);
      }
    }
    for (const { box, suggestion } of picked) await write(box, { interactiveSuggestion: suggestion });
    onEvent({ type: 'suggestions_ready', boxIds: [...alreadySuggested.map((b) => b.id), ...picked.map((p) => p.box.id)] });

    // ---- Paper relations ----------------------------------------------------------
    const haveRelations = resuming && (await storage.listPaperRelations()).some((r) => r.workspaceId === workspaceId);
    if (parsed.references.length && !haveRelations) {
      await document.now();
      const relations = await paperRelations(workspaceId, parsed, signal);
      await document.now();
      await storage.setPaperRelations(workspaceId, relations);
    }
    if (signal.aborted) return;

    // ---- Links between the cards ---------------------------------------------------
    const toLink = await document.now();
    const ofPaper = new Set(toLink.boxes.filter(isOfPaper).filter((b) => b.payload.sourceId === sourceId).map((b) => b.id));
    const isLinked = toLink.edges.some((e) => ofPaper.has(e.sourceBoxId) && ofPaper.has(e.targetBoxId));
    let found: CanvasEdge[] = [];
    let failure: string | null = null;
    if (!(resuming && isLinked)) {
      try {
        found = await findLinks(gateway, toLink, { sourceId, signal });
      } catch (err) {
        failure = errorMessage(err);
      }
    }
    if (signal.aborted) return;
    await document.now(); // links into a document that is gone are neither stored nor sent
    const links = found.length ? await storage.addLinks(workspaceId, found) : [];
    onEvent({ type: 'links_ready', edges: structuredClone(links), ...(failure ? { errorMessage: failure } : {}) });
    onEvent({ type: 'done', workspaceId });
  }

  /** improves_on / compares_baseline from the model; every other reference is 'cites'. Model failure → all 'cites'. Stores nothing. */
  async function paperRelations(workspaceId: string, parsed: ParsedPaper, signal?: AbortSignal): Promise<PaperRelation[]> {
    const kinds = new Map<number, PaperRelation['relation']>();
    try {
      const refs = parsed.references.map((r) => `[${r.index}] ${truncate(r.rawText, 200)}`).join('\n');
      const contexts = parsed.paragraphs
        .filter((p) => parsed.citationMentions.some((m) => m.paragraphIndex === p.index))
        .map((p) => `- ${truncate(p.text, 600)}`)
        .join('\n');
      const out = await generateJson(gateway, {
        tier: 'fast',
        system: RELATIONS_SYSTEM_PROMPT,
        user: `Paper: ${parsed.meta.title}\n\nReference list:\n${truncate(refs, 20_000)}\n\nCiting sentences:\n${truncate(contexts, 20_000)}`,
        schema: PaperRelationsOutputSchema,
        signal,
      });
      for (const r of out.relations) if (r.relation !== 'cites') kinds.set(r.referenceIndex, r.relation);
    } catch {
      /* relations are best-effort */
    }
    const byKey = new Map<string, PaperRelation>();
    for (const ref of parsed.references) {
      const meta = referenceMeta(ref);
      const targetKey = paperKey(meta);
      const relation = kinds.get(ref.index) ?? 'cites';
      const prev = byKey.get(targetKey);
      if (prev && prev.relation !== 'cites') continue;
      byKey.set(targetKey, { workspaceId, targetKey, targetMeta: meta, relation, referenceIndex: ref.index });
    }
    return [...byKey.values()];
  }

  /**
   * Has the model write the text of one FoldBox (levels) or FigureTableBox (keyTakeawayZh) again: just that is written,
   * and returned. A FoldBox whose text the user changed is refused with USER_EDITED_PROTECTED unless forceOverwrite is
   * set; then it is the model's text again.
   */
  async function regenerateBox(params: RegenerateParams): Promise<CardWriting | FigureWriting> {
    const snapshot = await requireSnapshot(storage, params.workspaceId);
    const box = snapshot.boxes.find((b) => b.id === params.boxId);
    if (!box) throw new ApiError('NOT_FOUND', `Box ${params.boxId} not found`);
    const paperTitle = snapshot.workspace.paper?.title || snapshot.workspace.title;
    const write = async <W extends CardWriting | FigureWriting>(writing: W): Promise<W> => {
      if (!(await storage.updateBox(params.workspaceId, box.id, (b) => written(b, writing)))) throw new ApiError('NOT_FOUND', `Box ${box.id} not found`);
      return writing;
    };

    if (box.type === 'fold') {
      if (box.payload.userEdited && !params.forceOverwrite) {
        throw new ApiError('USER_EDITED_PROTECTED', 'This card was edited by the user; confirm forceOverwrite to replace it');
      }
      if (!box.payload.paragraphs.some((p) => p.text.trim())) throw new ApiError('BAD_REQUEST', 'This card has no original text');
      const terms = (await paperTerms(storage, params.workspaceId)).map((t: DomainTermEntry) => t.canonicalTerm);
      const { levels } = await generateLevels(paperTitle, cardOf(box, snapshot.treeNodes).path, box.payload.paragraphs, terms);
      return write({ levels, status: 'ready', userEdited: false });
    }

    if (box.type === 'figure_table') {
      // the card does not carry the text printed in its figure: that is with the parsed paper
      const parsed = box.payload.sourceId ? await storage.getParsedPaper(box.payload.sourceId) : null;
      const fig: ParsedFigure = {
        id: box.payload.figureId ?? box.id,
        kind: box.payload.kind,
        label: box.payload.label,
        caption: box.payload.caption,
        pageNumber: box.payload.pageNumber,
        imagePath: null,
        structuredData: box.payload.structuredData,
        cropRect: box.payload.cropRect,
        printedText: parsed?.figures.find((f) => f.id === box.payload.figureId)?.printedText ?? null,
      };
      const out = await analyzeFigure(paperTitle, fig, snapshot.boxes.filter(isOfPaper).map((b) => cardOf(b, snapshot.treeNodes)));
      return write({ keyTakeawayZh: out.keyTakeawayZh, status: 'ready' });
    }

    throw new ApiError('BAD_REQUEST', 'Only FoldBoxes and FigureTableBoxes can be regenerated');
  }

  return { runIngest, regenerateBox };
}

export type IngestPipeline = ReturnType<typeof createIngestPipeline>;
