// Zod schemas for canvas data, dictionary / read-next records, model output and REST request bodies,
// plus the dirty-JSON cleaner used on every model response.
import { z, type ZodType } from 'zod';
import { AskAnswerSchema, AskRecordSchema } from './askSchemas';
import { FILTER_KINDS } from './outline';
import { EVIDENCE_RELATIONS, PAPER_VIEWS, RELATION_TYPES, TEXT_LEVELS } from './types';
import type {
  ArgumentTreeNode,
  BoxType,
  CanvasBox,
  CanvasEdge,
  DictionaryEntry,
  LibraryLayoutNode,
  ReadNextItem,
  VerifiedPaper,
  Workspace,
  WorkspaceSnapshot,
} from './types';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const PaperViewSchema = z.enum(PAPER_VIEWS);
export const TextLevelSchema = z.enum(TEXT_LEVELS);
export const ColorFamilySchema = z.enum(['gray', 'blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple']);
export const ArgumentStageSchema = z.enum(['problem', 'claims', 'method', 'evidence', 'limitations']);
export const RelationTypeSchema = z.enum(RELATION_TYPES);
export const EvidenceRelationSchema = z.enum(EVIDENCE_RELATIONS);
export const ModelTierSchema = z.enum(['fast', 'strong']);
export const ProviderIdSchema = z.enum([
  'claude-cli', 'codex-cli', 'antigravity-cli', 'openrouter', 'anthropic', 'openai', 'gemini', 'deepseek', 'ollama',
]);
export const BoxStatusSchema = z.enum(['pending', 'ready', 'error']);
export const ParagraphKindSchema = z.enum(['text', 'heading', 'equation', 'caption']);
export const DictionaryKindSchema = z.enum(['language_vocab', 'domain_term', 'math_symbol']);
export const MasteryStatusSchema = z.enum(['new', 'learning', 'mastered']);
export const PaperRelationKindSchema = z.enum(['improves_on', 'compares_baseline', 'cites']);

const ViewStateSchema = z.object({
  level: TextLevelSchema,
  viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() }).nullable(),
  arranged: z.object({ order: z.string(), at: z.record(z.string(), z.tuple([z.string().nullable(), z.number(), z.number(), z.number().nullable()])) }).nullable().optional(),
});
const CropRectSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const TableDataSchema = z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())) });

export const PaperMetaSchema = z.object({
  title: z.string(),
  authors: z.array(z.string()),
  year: z.number().int().nullable(),
  venue: z.string().nullable(),
  doi: z.string().nullable(),
  arxivId: z.string().nullable(),
  url: z.string().nullable(),
  abstract: z.string().nullable(),
});

export const VerifiedPaperSchema: ZodType<VerifiedPaper> = z.object({
  meta: PaperMetaSchema,
  verificationStatus: z.enum(['verified', 'unverified_context_only']),
  retracted: z.boolean(),
  correctionNotice: z.string().nullable(),
  matchedBy: z.enum(['semantic_scholar', 'crossref', 'arxiv']).nullable(),
  citationCount: z.number().int().nullable(),
  fetchedAt: z.string(),
});

export const PaperAnchorSchema = z.object({
  workspaceId: z.string(),
  boxId: z.string().nullable(),
  paragraphIndex: z.number().int().nullable(),
  sourceParagraphIndex: z.number().int().nullable(),
  pageNumber: z.number().int().nullable(),
  quote: z.string().nullable(),
});

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------

const TextRangeSchema = z.object({
  paragraphIndex: z.number().int().nonnegative(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
});

const QuoteSchema = z.union([
  z.object({
    text: z.string(), sourceId: z.string(), page: z.number().int().positive(), rects: z.array(CropRectSchema),
    before: z.string().optional(), after: z.string().optional(), region: z.boolean().optional(), onDark: z.boolean().optional(),
  }),
  z.object({ text: z.string(), boxId: z.string(), ranges: z.array(TextRangeSchema), written: z.literal(true).optional() }),
]);

const InteractiveSuggestionSchema = z.object({
  reason: z.string(),
  prompt: z.string(),
  sourceFormulaOrText: z.string(),
});

export const FoldBoxPayloadSchema = z.object({
  title: z.string(),
  sourceId: z.string().nullable(),
  levels: z.object({ takeaway: z.string(), key: z.array(z.string()) }),
  bilingualMode: z.enum(['en_only', 'compare']),
  paragraphs: z.array(
    z.object({
      sourceParagraphIndex: z.number().int().nullable(),
      kind: ParagraphKindSchema,
      text: z.string(),
      latex: z.string().optional(),
      pageNumber: z.number().int().positive().nullable(),
      sentences: z.array(
        z.object({ start: z.number().int(), end: z.number().int(), en: z.string(), zhAssist: z.string().nullable() }),
      ),
    }),
  ),
  termOccurrences: z.array(
    z.object({
      entryId: z.string(),
      paragraphIndex: z.number().int().nonnegative(),
      start: z.number().int().nonnegative(),
      end: z.number().int().nonnegative(),
      isFirstInPaper: z.boolean(),
    }),
  ),
  citationMentions: z.array(
    z.object({
      paragraphIndex: z.number().int().nonnegative(),
      start: z.number().int().nonnegative(),
      end: z.number().int().nonnegative(),
      referenceIndexes: z.array(z.number().int()),
    }),
  ),
  userEdited: z.boolean(),
  status: BoxStatusSchema,
  errorMessage: z.string().optional(),
  interactiveSuggestion: InteractiveSuggestionSchema.nullable(),
  pages: z.tuple([z.number().int().positive(), z.number().int().positive()]).optional(),
  width: z.number().int().positive().optional(),
});

export const FigureTableBoxPayloadSchema = z.object({
  kind: z.enum(['figure', 'table']),
  label: z.string(),
  sourceId: z.string().nullable(),
  figureId: z.string().nullable(),
  imageUrl: z.string().nullable(),
  structuredData: TableDataSchema.nullable(),
  caption: z.string(),
  keyTakeawayZh: z.string(),
  pageNumber: z.number().int().positive().nullable(),
  cropRect: CropRectSchema.nullable(),
  status: BoxStatusSchema,
  errorMessage: z.string().optional(),
});

export const CitationCardBoxPayloadSchema = z.object({
  citationKey: z.string(),
  referenceIndex: z.number().int().nullable(),
  paper: VerifiedPaperSchema,
  abstract: z.string().nullable(),
  comparisonWithCurrentZh: z.string(),
  status: BoxStatusSchema,
  errorMessage: z.string().optional(),
});

const QAMessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  createdAt: z.string(),
  asked: AskAnswerSchema.optional(),
});

export const QABoxPayloadSchema = z.object({
  quote: QuoteSchema.optional(),
  parentQABoxId: z.string().nullable(),
  messages: z.array(QAMessageSchema),
  draft: z.string().optional(),
  foldSummary: z.string().nullable(),
  status: BoxStatusSchema,
  errorMessage: z.string().optional(),
});

export const NoteBoxPayloadSchema = z.object({
  quote: QuoteSchema.optional(),
  markdownContent: z.string(),
  colorTheme: ColorFamilySchema,
  wikilinks: z.array(z.string()),
  tags: z.array(z.string()),
});

export const InteractiveBoxPayloadSchema = z.object({
  title: z.string(),
  sourceFormulaOrText: z.string(),
  prompt: z.string(),
  htmlBundle: z.string(),
  revisionHistory: z.array(
    z.object({ id: z.string(), instruction: z.string(), htmlBundle: z.string(), createdAt: z.string() }),
  ),
  status: z.enum(['idle', 'generating', 'ready', 'error']),
  lastRuntimeError: z.string().nullable(),
  contextBoxId: z.string().nullable(),
});

export const HighlightBoxPayloadSchema = z.object({ quote: QuoteSchema, color: ColorFamilySchema, style: z.enum(['highlight', 'underline']).optional() });

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

const boxBase = { id: z.string().min(1), workspaceId: z.string().min(1) };
const PageSpotSchema = z.object({ sourceId: z.string(), page: z.number().int().positive(), y: z.number() });
const addedBase = { ...boxBase, homeId: z.string().nullable(), page: PageSpotSchema.nullable() };

export const CanvasBoxSchema: ZodType<CanvasBox> = z.discriminatedUnion('type', [
  z.object({ ...boxBase, type: z.literal('fold'), treeNodeId: z.string().nullable(), payload: FoldBoxPayloadSchema }),
  z.object({ ...addedBase, type: z.literal('figure_table'), payload: FigureTableBoxPayloadSchema }),
  z.object({ ...addedBase, type: z.literal('citation'), payload: CitationCardBoxPayloadSchema }),
  z.object({ ...addedBase, type: z.literal('qa'), payload: QABoxPayloadSchema }),
  z.object({ ...addedBase, type: z.literal('note'), payload: NoteBoxPayloadSchema }),
  z.object({ ...addedBase, type: z.literal('interactive'), payload: InteractiveBoxPayloadSchema }),
  z.object({ ...boxBase, type: z.literal('highlight'), payload: HighlightBoxPayloadSchema }),
]);

export const CanvasEdgeSchema: ZodType<CanvasEdge> = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  sourceBoxId: z.string().min(1),
  targetBoxId: z.string().min(1),
  relationType: RelationTypeSchema,
  label: z.string().nullable(),
});

export const ArgumentTreeNodeSchema: ZodType<ArgumentTreeNode> = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  parentId: z.string().nullable(),
  stage: ArgumentStageSchema.nullable(),
  title: z.string(),
  order: z.number().int(),
  takeaway: z.string().optional(),
});

export const WorkspaceSchema: ZodType<Workspace> = z.object({
  id: z.string().min(1),
  title: z.string(),
  paper: PaperMetaSchema.nullable(),
  view: PaperViewSchema,
  views: z.object({ read: ViewStateSchema, nested: ViewStateSchema, tree: ViewStateSchema }),
  bilingualGlobal: z.boolean(),
  titleSetByUser: z.boolean().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/** The stored arrangement of the document sidebar: folders (any depth) and document ids, in the user's order. */
export const LibraryLayoutNodeSchema: ZodType<LibraryLayoutNode> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('document'), id: z.string().min(1) }),
    z.object({
      kind: z.literal('folder'),
      id: z.string().min(1),
      name: z.string().trim().min(1).max(200),
      children: z.array(LibraryLayoutNodeSchema),
    }),
  ]),
);
export const LibraryLayoutSchema = z.array(LibraryLayoutNodeSchema);

export const SourceDocumentSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  kind: z.enum(['arxiv', 'pdf']),
  title: z.string(),
  fileName: z.string().nullable(),
  mimeType: z.string(),
  url: z.string().nullable(),
  arxivId: z.string().nullable(),
  doi: z.string().nullable(),
  storagePath: z.string().nullable(),
  pageCount: z.number().int().nullable(),
  createdAt: z.string(),
});

export const WorkspaceSnapshotSchema: ZodType<WorkspaceSnapshot> = z.object({
  workspace: WorkspaceSchema,
  treeNodes: z.array(ArgumentTreeNodeSchema),
  boxes: z.array(CanvasBoxSchema),
  edges: z.array(CanvasEdgeSchema),
  sources: z.array(SourceDocumentSchema),
  asked: z.array(AskRecordSchema).optional(),
});

// ---------------------------------------------------------------------------
// Dictionary and read-next records
// ---------------------------------------------------------------------------

const entryTimes = { id: z.string().min(1), createdAt: z.string(), updatedAt: z.string() };

export const DictionaryEntrySchema = z.discriminatedUnion('kind', [
  z.object({
    ...entryTimes,
    kind: z.literal('language_vocab'),
    lemma: z.string().min(1),
    phonetic: z.string().nullable(),
    contextualMeaningZh: z.string(),
    collocations: z.array(z.string()),
    examples: z.array(
      z.object({ sentence: z.string(), workspaceId: z.string(), paperTitle: z.string(), pageNumber: z.number().int().nullable() }),
    ),
    masteryStatus: MasteryStatusSchema,
  }),
  z.object({
    ...entryTimes,
    kind: z.literal('domain_term'),
    canonicalTerm: z.string().min(1),
    aliases: z.array(z.string()),
    intuitionZh: z.string(),
    paperRoles: z.array(z.object({ workspaceId: z.string(), paperTitle: z.string(), roleZh: z.string() })),
    firstAnchor: PaperAnchorSchema.nullable(),
    masteryStatus: MasteryStatusSchema,
  }),
  z.object({
    ...entryTimes,
    kind: z.literal('math_symbol'),
    workspaceId: z.string().min(1),
    latexSymbol: z.string().min(1),
    meaningZh: z.string(),
    dimensionsOrType: z.string().nullable(),
    definedAtAnchor: PaperAnchorSchema.nullable(),
  }),
]) as unknown as ZodType<DictionaryEntry>;

export const ReadNextItemSchema: ZodType<ReadNextItem> = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  kind: z.enum(['paper', 'concept']),
  label: z.string(),
  reason: z.string().nullable(),
  referenceIndex: z.number().int().nullable(),
  paper: VerifiedPaperSchema.nullable(),
  conceptText: z.string().nullable(),
  anchor: PaperAnchorSchema.nullable(),
  status: z.enum(['pending', 'done']),
  openedWorkspaceId: z.string().nullable(),
  createdAt: z.string(),
  doneAt: z.string().nullable(),
});

// ---------------------------------------------------------------------------
// AI output schemas (validate every model response with extractAndValidateJson)
// ---------------------------------------------------------------------------

/** Stage 1 skeleton node. Paragraph range is inclusive, 0-based, into ParsedPaper.paragraphs. */
export interface SkeletonNode {
  title: string;
  paragraphRange: [number, number];
  /** One sentence for a node with children. */
  takeaway?: string | null;
  children?: SkeletonNode[];
}

export const SkeletonNodeSchema: ZodType<SkeletonNode> = z.lazy(() =>
  z.object({
    title: z.string().min(1),
    paragraphRange: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
    takeaway: z.string().nullable().optional(),
    children: z.array(SkeletonNodeSchema).optional(),
  }),
);

/** Stage 1: the argumentation tree, one entry per stage (stages may have no nodes). */
export const SkeletonOutputSchema = z.object({
  title: z.string().min(1),
  stages: z
    .array(z.object({ stage: ArgumentStageSchema, takeaway: z.string().nullable().optional(), nodes: z.array(SkeletonNodeSchema) }))
    .min(1),
});
export type SkeletonOutput = z.infer<typeof SkeletonOutputSchema>;

/** Stage 1: core domain terms and the math symbol table. */
export const DictionaryExtractionSchema = z.object({
  terms: z.array(
    z.object({
      canonicalTerm: z.string().min(1),
      aliases: z.array(z.string()).default([]),
      intuitionZh: z.string().min(1),
      roleInPaperZh: z.string().min(1),
    }),
  ),
  symbols: z.array(
    z.object({
      latexSymbol: z.string().min(1),
      meaningZh: z.string().min(1),
      dimensionsOrType: z.string().nullable().optional(),
      definedAtParagraph: z.number().int().nonnegative().nullable().optional(),
    }),
  ),
});
export type DictionaryExtraction = z.infer<typeof DictionaryExtractionSchema>;

/** Stage 2A: the sentence and the points of one card (domain terms stay English). */
export const FoldLevelsOutputSchema = z.object({
  takeaway: z.string().min(1),
  key: z.array(z.string().min(1)).default([]), // none when there is nothing to add
  interactiveSuggestion: InteractiveSuggestionSchema.nullable().optional(),
});
export type FoldLevelsOutput = z.infer<typeof FoldLevelsOutputSchema>;

/** Stage 2B: one figure / table analysed, with evidence links to claims. */
export const FigureAnalysisOutputSchema = z.object({
  keyTakeawayZh: z.string().min(1),
  links: z.array(
    z.object({
      foldBoxIndex: z.number().int().nonnegative(), // index into the list of FoldBoxes given in the prompt
      relation: EvidenceRelationSchema,
    }),
  ),
});
export type FigureAnalysisOutput = z.infer<typeof FigureAnalysisOutputSchema>;

/** Relations of the paper to its references (improves_on / compares_baseline; the rest are 'cites'). */
export const PaperRelationsOutputSchema = z.object({
  relations: z.array(z.object({ referenceIndex: z.number().int(), relation: PaperRelationKindSchema })),
});

/** Sentence-aligned Chinese assist translation of one paragraph. */
export const TranslationOutputSchema = z.object({
  sentences: z.array(z.object({ index: z.number().int().nonnegative(), zhAssist: z.string() })),
});

/** "收词典": AI decides vocab vs domain term and fills the entry fields. */
export const CollectClassificationSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('language_vocab'),
    lemma: z.string().min(1),
    phonetic: z.string().nullable().optional(),
    contextualMeaningZh: z.string().min(1),
    collocations: z.array(z.string()).default([]),
  }),
  z.object({
    kind: z.literal('domain_term'),
    canonicalTerm: z.string().min(1),
    aliases: z.array(z.string()).default([]),
    intuitionZh: z.string().min(1),
    roleInPaperZh: z.string().min(1),
  }),
]);
export type CollectClassification = z.infer<typeof CollectClassificationSchema>;

// ---------------------------------------------------------------------------
// Dirty JSON cleaning
// ---------------------------------------------------------------------------

export class JsonExtractionError extends Error {
  readonly code = 'INVALID_MODEL_JSON' as const;
  constructor(message: string, readonly rawText: string, readonly issues?: unknown) {
    super(message);
    this.name = 'JsonExtractionError';
  }
}

/** Find the first balanced JSON object/array in `text`, respecting strings and escapes. */
function findBalancedJson(text: string): string | null {
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']');
    else if (ch === '}' || ch === ']') {
      if (stack.pop() !== ch) return null;
      if (stack.length === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Parse model output that may be wrapped in ```json fences and surrounded by prose,
 * then validate it with `schema`. Throws JsonExtractionError on any failure.
 */
export function extractAndValidateJson<T>(rawText: string, schema: ZodType<T>): T {
  const candidates: string[] = [];
  const fenceRe = /```(?:json|JSON)?\s*\n?([\s\S]*?)```/g;
  for (const m of rawText.matchAll(fenceRe)) candidates.push(m[1].trim());
  candidates.push(rawText.trim());

  let lastIssues: unknown;
  for (const candidate of candidates) {
    const jsonText = findBalancedJson(candidate);
    if (!jsonText) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      // tolerate trailing commas, a frequent model mistake
      try {
        parsed = JSON.parse(jsonText.replace(/,\s*([}\]])/g, '$1'));
      } catch {
        continue;
      }
    }
    const result = schema.safeParse(parsed);
    if (result.success) return result.data;
    lastIssues = result.error.issues;
  }
  throw new JsonExtractionError(
    lastIssues ? 'Model JSON failed schema validation' : 'No JSON found in model output',
    rawText,
    lastIssues,
  );
}

// ---------------------------------------------------------------------------
// REST request bodies (validated by the server routes)
// ---------------------------------------------------------------------------

/** A document's name as the user types it. Paper titles can be long, so longer than a folder name may be. */
const TitleSchema = z.string().trim().min(1).max(300);
/** `parentFolderId`: the sidebar folder the new document goes into, at its end (null or absent: the top level). */
const ParentFolderIdSchema = z.string().min(1).nullable().optional();

/** `guide`: the app's first document. Someone who never had a document gets the guide in this language, under its own
 * title; for everyone else it is an empty document called `title`. */
export const GuideLanguageSchema = z.enum(['zh', 'en']);
export const CreateWorkspaceBodySchema = z.object({ title: TitleSchema, parentFolderId: ParentFolderIdSchema, guide: GuideLanguageSchema.optional() });
export const RenameWorkspaceBodySchema = z.object({ title: TitleSchema });
export const SaveLibraryBodySchema = z.object({ layout: LibraryLayoutSchema });
export const SaveSnapshotBodySchema = WorkspaceSnapshotSchema;
/** arXiv URL / arXiv ID / DOI pasted by the user. */
export const SourceIdentifierBodySchema = z.object({ input: z.string().min(1).max(500) });
/** One call that creates a workspace and imports a paper (read-next "open", ghost node "open"). */
export const OpenPaperBodySchema = z.object({
  input: z.string().min(1).max(500),
  fromReadNextItemId: z.string().optional(),
  parentFolderId: ParentFolderIdSchema,
});

export const UpdateModelSettingsBodySchema = z.object({
  tiers: z
    .object({
      fast: z.object({ provider: ProviderIdSchema, model: z.string() }).nullable().optional(),
      strong: z.object({ provider: ProviderIdSchema, model: z.string() }).nullable().optional(),
    })
    .optional(),
  /** 问 AI 用的模型; null: follow 追问与图解. */
  chat: z.object({ provider: ProviderIdSchema, model: z.string() }).nullable().optional(),
  providers: z
    .partialRecord(
      ProviderIdSchema,
      z.object({ apiKey: z.string().optional(), baseUrl: z.string().optional() }).nullable(),
    )
    .optional(),
});
export const OpenRouterExchangeBodySchema = z.object({ code: z.string().min(1), codeVerifier: z.string().min(1) });
export const ModelTestBodySchema = z.object({ tier: ModelTierSchema.default('fast'), route: z.literal('chat').optional(), prompt: z.string().optional() });

export const RegenerateBodySchema = z.object({ forceOverwrite: z.boolean().optional() });

/** Minimal micro explanation: a citation marker or a side concept. */
export const MicroExplainBodySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('citation'), referenceIndex: z.number().int(), contextText: z.string().max(4000) }),
  z.object({ kind: z.literal('concept'), text: z.string().min(1).max(300), contextText: z.string().max(4000) }),
]);
/** 档位 B/C: fill zhAssist for paragraphs of a FoldBox (server reads the saved box). */
export const TranslateBodySchema = z.object({
  boxId: z.string().min(1),
  paragraphIndexes: z.array(z.number().int().nonnegative()).optional(), // default: all
});
/** 档位 A: one sentence assist. */
export const SentenceAssistBodySchema = z.object({
  sentence: z.string().min(1).max(4000),
  contextText: z.string().max(4000).optional(),
});
/** "收词典": classify and store a selected word / phrase. */
export const CollectDictionaryBodySchema = z.object({
  text: z.string().min(1).max(300),
  contextSentence: z.string().max(4000),
  anchor: PaperAnchorSchema,
  kindHint: z.enum(['language_vocab', 'domain_term']).optional(),
});
/** : build a CitationCardBox (verified metadata + 本文 vs Baseline comparison). */
export const CitationCardBodySchema = z.object({
  referenceIndex: z.number().int().optional(),
  readNextItemId: z.string().optional(),
  boxId: z.string().optional(), // existing CitationCardBox to fill; omitted → server returns a fresh payload only
});

export const QaStreamBodySchema = z.object({ qaBoxId: z.string().min(1), question: z.string().min(1) });
export const InteractiveGenerateBodySchema = z.object({
  boxId: z.string().min(1), // the InteractiveBox to fill
  topic: z.string().min(1),
  sourceFormulaOrText: z.string(),
  prompt: z.string().min(1),
});
export const InteractiveReviseBodySchema = z.object({
  boxId: z.string().min(1),
  instruction: z.string().optional(),
  runtimeError: z.string().optional(),
});

export const UpdateDictionaryEntryBodySchema = z.object({
  /** Partial fields of the entry; `kind` switches vocab ⇄ term (server maps the fields). */
  patch: z.record(z.string(), z.unknown()),
});
export const ReadNextCreateBodySchema = z.object({
  kind: z.enum(['paper', 'concept']),
  label: z.string().min(1),
  reason: z.string().nullable().optional(),
  referenceIndex: z.number().int().nullable().optional(),
  paper: VerifiedPaperSchema.nullable().optional(),
  conceptText: z.string().nullable().optional(),
  anchor: PaperAnchorSchema.nullable().optional(),
});
export const ReadNextUpdateBodySchema = z.object({
  status: z.enum(['pending', 'done']).optional(),
  reason: z.string().nullable().optional(),
  openedWorkspaceId: z.string().nullable().optional(),
});
export const ScholarLookupBodySchema = z.object({
  doi: z.string().optional(),
  arxivId: z.string().optional(),
  title: z.string().optional(),
  authors: z.array(z.string()).optional(),
  year: z.number().int().optional(),
});

export const ExportBodySchema = z.object({
  view: PaperViewSchema,
  level: TextLevelSchema,
  cardIds: z.array(z.string()).optional(),
  hidden: z.array(z.enum(FILTER_KINDS)).max(FILTER_KINDS.length).optional(),
});

/** Helper so callers can narrow a CanvasBox by type. */
export function isBoxType<T extends BoxType>(box: CanvasBox, type: T): box is Extract<CanvasBox, { type: T }> {
  return box.type === type;
}
