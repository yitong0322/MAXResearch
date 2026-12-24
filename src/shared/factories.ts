// Default constructors shared by the server pipeline, the web store and tests. Always create records with these.
import { nanoid } from 'nanoid';
import type {
  BoxOfType,
  BoxPayloadMap,
  BoxType,
  CanvasEdge,
  DomainTermEntry,
  LanguageVocabEntry,
  MathSymbolEntry,
  PageSpot,
  PaperMeta,
  PaperView,
  ReadNextItem,
  RelationType,
  VerifiedPaper,
  ViewState,
  Workspace,
  WorkspaceSnapshot,
} from './types';

export const newId = (prefix = ''): string => (prefix ? `${prefix}_${nanoid(12)}` : nanoid(16));
export const nowIso = (): string => new Date().toISOString();

export function emptyPaperMeta(title = ''): PaperMeta {
  return { title, authors: [], year: null, venue: null, doi: null, arxivId: null, url: null, abstract: null };
}

/** Metadata known only from the citing paper's reference list (offline / no match). */
export function unverifiedPaper(meta: PaperMeta): VerifiedPaper {
  return {
    meta,
    verificationStatus: 'unverified_context_only',
    retracted: false,
    correctionNotice: null,
    matchedBy: null,
    citationCount: null,
    fetchedAt: nowIso(),
  };
}

export function defaultPayload<T extends BoxType>(type: T): BoxPayloadMap[T] {
  const payloads: { [K in BoxType]: () => BoxPayloadMap[K] } = {
    fold: () => ({
      title: '',
      sourceId: null,
      levels: { takeaway: '', key: [] },
      bilingualMode: 'en_only',
      paragraphs: [],
      termOccurrences: [],
      citationMentions: [],
      userEdited: false,
      status: 'pending',
      interactiveSuggestion: null,
    }),
    figure_table: () => ({
      kind: 'figure',
      label: '',
      sourceId: null,
      figureId: null,
      imageUrl: null,
      structuredData: null,
      caption: '',
      keyTakeawayZh: '',
      pageNumber: null,
      cropRect: null,
      status: 'pending',
    }),
    citation: () => ({
      citationKey: '',
      referenceIndex: null,
      paper: unverifiedPaper(emptyPaperMeta()),
      abstract: null,
      comparisonWithCurrentZh: '',
      status: 'pending',
    }),
    qa: () => ({ parentQABoxId: null, messages: [], foldSummary: null, status: 'ready' }),
    note: () => ({ markdownContent: '', colorTheme: 'yellow', wikilinks: [], tags: [] }),
    interactive: () => ({
      title: '',
      sourceFormulaOrText: '',
      prompt: '',
      htmlBundle: '',
      revisionHistory: [],
      status: 'idle',
      lastRuntimeError: null,
      contextBoxId: null,
    }),
    highlight: () => ({ quote: { text: '', boxId: '', ranges: [] }, color: 'yellow' }),
  };
  return payloads[type]() as BoxPayloadMap[T];
}

export interface CreateBoxInput<T extends BoxType> {
  type: T;
  workspaceId: string;
  id?: string;
  /** The section a card belongs to. */
  treeNodeId?: T extends 'fold' ? string | null : never;
  /** The card, figure or cited paper that a block stands with. */
  homeId?: T extends 'fold' | 'highlight' ? never : string | null;
  /** The page it was made for. */
  page?: T extends 'fold' | 'highlight' ? never : PageSpot | null;
  payload?: Partial<BoxPayloadMap[T]>;
}

export function createBox<T extends BoxType>(input: CreateBoxInput<T>): BoxOfType<T> {
  const place = input.type === 'fold' ? { treeNodeId: input.treeNodeId ?? null } : input.type === 'highlight' ? {} : { homeId: input.homeId ?? null, page: input.page ?? null };
  return {
    id: input.id ?? newId(input.type),
    workspaceId: input.workspaceId,
    type: input.type,
    ...place,
    payload: { ...defaultPayload(input.type), ...(input.payload ?? {}) },
  } as unknown as BoxOfType<T>;
}

export function createEdge(input: {
  workspaceId: string;
  sourceBoxId: string;
  targetBoxId: string;
  relationType: RelationType;
  label?: string | null;
  id?: string;
}): CanvasEdge {
  return {
    id: input.id ?? newId('edge'),
    workspaceId: input.workspaceId,
    sourceBoxId: input.sourceBoxId,
    targetBoxId: input.targetBoxId,
    relationType: input.relationType,
    label: input.label ?? null,
  };
}

/** How a document opens the first time: the paper itself, with each view showing as much text as suits it. */
export const freshViews = (): Record<PaperView, ViewState> => ({
  read: { level: 'full', viewport: null },
  nested: { level: 'takeaway', viewport: null },
  tree: { level: 'topic', viewport: null },
});

export function createWorkspace(title: string, id = newId('ws'), paper: PaperMeta | null = null): Workspace {
  const now = nowIso();
  return {
    id,
    title,
    paper,
    view: 'read',
    views: freshViews(),
    bilingualGlobal: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function emptySnapshot(workspace: Workspace): WorkspaceSnapshot {
  return { workspace, treeNodes: [], boxes: [], edges: [], sources: [] };
}

export function createVocabEntry(input: Pick<LanguageVocabEntry, 'lemma' | 'contextualMeaningZh'> & Partial<LanguageVocabEntry>): LanguageVocabEntry {
  const now = nowIso();
  return {
    phonetic: null,
    collocations: [],
    examples: [],
    masteryStatus: 'new',
    ...input,
    id: input.id ?? newId('vocab'),
    kind: 'language_vocab',
    createdAt: input.createdAt ?? now,
    updatedAt: now,
  };
}

export function createTermEntry(input: Pick<DomainTermEntry, 'canonicalTerm' | 'intuitionZh'> & Partial<DomainTermEntry>): DomainTermEntry {
  const now = nowIso();
  return {
    aliases: [],
    paperRoles: [],
    firstAnchor: null,
    masteryStatus: 'new',
    ...input,
    id: input.id ?? newId('term'),
    kind: 'domain_term',
    createdAt: input.createdAt ?? now,
    updatedAt: now,
  };
}

export function createSymbolEntry(
  input: Pick<MathSymbolEntry, 'workspaceId' | 'latexSymbol' | 'meaningZh'> & Partial<MathSymbolEntry>,
): MathSymbolEntry {
  const now = nowIso();
  return {
    dimensionsOrType: null,
    definedAtAnchor: null,
    ...input,
    id: input.id ?? newId('sym'),
    kind: 'math_symbol',
    createdAt: input.createdAt ?? now,
    updatedAt: now,
  };
}

export function createReadNextItem(
  input: Pick<ReadNextItem, 'workspaceId' | 'kind' | 'label'> & Partial<ReadNextItem>,
): ReadNextItem {
  return {
    reason: null,
    referenceIndex: null,
    paper: null,
    conceptText: null,
    anchor: null,
    status: 'pending',
    openedWorkspaceId: null,
    doneAt: null,
    ...input,
    id: input.id ?? newId('rn'),
    createdAt: input.createdAt ?? nowIso(),
  };
}

/** "sk-abc...wxyz" → "****wxyz". Keys of 4 chars or fewer become "****". */
export function redactKey(key: string | undefined | null): string | undefined {
  if (!key) return undefined;
  return key.length <= 4 ? '****' : `****${key.slice(-4)}`;
}
