// MaxResearch shared protocol. Imported by the server (src/server) and the web app (src/web).

import type { AskAnswer, AskRecord } from './ask';
import type { FilterKind } from './outline';

/** Three views of one paper: the whole file from top to bottom, boxes in boxes, a tree. */
export type PaperView = 'read' | 'nested' | 'tree';
/** As the bar has them, left to right: the whole first, then the boxes, then the reading. */
export const PAPER_VIEWS: readonly PaperView[] = ['tree', 'nested', 'read'] as const;

/** How much text a view shows; `full` goes together with the original pages. */
export type TextLevel = 'full' | 'takeaway' | 'topic';
export const TEXT_LEVELS: readonly TextLevel[] = ['full', 'takeaway', 'topic'] as const;

/** fold: a card of the paper. figure_table: a figure or a table of it. The others are what the user adds to it: blocks, and
 * highlights in its words. */
export const BOX_TYPES = ['fold', 'figure_table', 'citation', 'qa', 'note', 'interactive', 'highlight'] as const;
export type BoxType = (typeof BOX_TYPES)[number];

/** SmartKit color families (SmartDict.Family). */
export type ColorFamily = 'gray' | 'blue' | 'teal' | 'green' | 'yellow' | 'orange' | 'red' | 'pink' | 'purple';
export const COLOR_FAMILIES: readonly ColorFamily[] = [
  'gray', 'blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple',
] as const;

/** what marked words can mean. Their colour says it: each has one of its own, and pink and purple mean nothing. */
export type HighlightSemantic = 'claim' | 'method' | 'evidence' | 'critique';
export const HIGHLIGHT_SEMANTICS: readonly HighlightSemantic[] = ['claim', 'method', 'evidence', 'critique'] as const;
export const HIGHLIGHT_SEMANTIC_COLORS: Record<HighlightSemantic, ColorFamily> = {
  claim: 'yellow',
  method: 'blue',
  evidence: 'green',
  critique: 'red',
};

/** the five argumentation stages, in reading order. */
export type ArgumentStage = 'problem' | 'claims' | 'method' | 'evidence' | 'limitations';
export const ARGUMENT_STAGES: readonly ArgumentStage[] = ['problem', 'claims', 'method', 'evidence', 'limitations'] as const;
export const ARGUMENT_STAGE_LABELS: Record<ArgumentStage, string> = {
  problem: '研究问题与动机',
  claims: '核心主张与贡献',
  method: '方法架构与推导',
  evidence: '实验证据与消融',
  limitations: '局限性与边界',
};

/**
 * What a line says.
 * - supports_claim / ablation_proof / unverified_assumption: what a figure or table proves.
 * - citation_ref: a card and the card of a paper it cites. custom: a line the user named.
 */
export const RELATION_TYPES = ['supports_claim', 'ablation_proof', 'unverified_assumption', 'citation_ref', 'custom'] as const;
export type RelationType = (typeof RELATION_TYPES)[number];
export const EVIDENCE_RELATIONS = ['supports_claim', 'ablation_proof', 'unverified_assumption'] as const satisfies readonly RelationType[];

export type BilingualMode = 'en_only' | 'compare';

export interface XY { x: number; y: number }
export interface Size { w: number; h: number }
export interface Viewport { x: number; y: number; zoom: number }

// ---------------------------------------------------------------------------
// Papers, workspaces, argumentation tree, sources
// ---------------------------------------------------------------------------

/** Bibliographic metadata of a paper (the one being read, or a cited one). */
export interface PaperMeta {
  title: string;
  authors: string[];
  year: number | null;
  venue: string | null;
  doi: string | null; // lower-case, without "https://doi.org/"
  arxivId: string | null; // e.g. "2205.14135" (no version suffix)
  url: string | null;
  abstract: string | null;
}

export type VerificationStatus = 'verified' | 'unverified_context_only';
export type ScholarSourceId = 'semantic_scholar' | 'crossref' | 'arxiv';

/**
 * Metadata checked against public scholarly sources. Never invented by a model:
 * when no external record matches (or offline), status is 'unverified_context_only' and `meta` holds only what the
 * citing paper's own reference list says.
 */
export interface VerifiedPaper {
  meta: PaperMeta;
  verificationStatus: VerificationStatus;
  retracted: boolean;
  correctionNotice: string | null; // erratum / correction text when a source reports one
  matchedBy: ScholarSourceId | null; // which source produced the match; null when unverified
  citationCount: number | null;
  fetchedAt: string; // ISO 8601
}

/** What each view remembers for itself. */
export interface ViewState {
  level: TextLevel;
  /** Where the window stood; null until the view was first open. */
  viewport: Viewport | null;
  /** 嵌套框 only: how its boxes stood. */
  arranged?: Arrangement | null;
}

/** How the boxes of 嵌套框 stood when they were last drawn. They keep to it after a change and the next time the document
 * is opened, until 整理 arranges them anew: for each section, card or note (by its key in nestedLayout) the one it stood in,
 * where, and how wide it was if it was a box. */
export interface Arrangement {
  /** Which sections and cards there were, in which order, in short. */
  order: string;
  at: Record<string, [parent: string | null, x: number, y: number, w: number | null]>;
}


/** One workspace = one paper being read closely. */
export interface Workspace {
  id: string;
  title: string;
  paper: PaperMeta | null; // filled once a source is imported
  view: PaperView;
  views: Record<PaperView, ViewState>;
  /** 档位 C: global bilingual compare switch. */
  bilingualGlobal: boolean;
  /** The user gave this document its name: importing a paper into it keeps the name instead of taking the paper's title. */
  titleSetByUser?: boolean;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

// The document sidebar: folders and documents (a document is a workspace) in the order the user arranged them.
/** What is stored: the arrangement alone. Titles stay on the workspaces. */
export interface LibraryDocumentRef { kind: 'document'; id: string } // id = workspace id
export interface LibraryFolderLayout { kind: 'folder'; id: string; name: string; children: LibraryLayoutNode[] }
export type LibraryLayoutNode = LibraryFolderLayout | LibraryDocumentRef;

/** What the web gets: the same tree with each document's title and last change. */
export interface LibraryDocument { kind: 'document'; id: string; title: string; updatedAt: string }
export interface LibraryFolder { kind: 'folder'; id: string; name: string; children: LibraryNode[] }
export type LibraryNode = LibraryFolder | LibraryDocument;

/** argumentation tree node. At the top are the five stages; in them the sections of the paper, to any depth. */
export interface ArgumentTreeNode {
  id: string;
  workspaceId: string;
  parentId: string | null;
  /** Which of the five it is; null for what is in one. */
  stage: ArgumentStage | null;
  title: string;
  order: number;
  /** One sentence for a section that has others in it (a card says it for its own). */
  takeaway?: string;
}

export type SourceKind = 'arxiv' | 'pdf';

export interface SourceDocument {
  id: string;
  workspaceId: string;
  kind: SourceKind;
  title: string;
  fileName: string | null; // uploaded file name; null for arXiv imports
  mimeType: string; // of the stored original (application/pdf)
  url: string | null; // arXiv abs URL or DOI URL for identifier imports
  arxivId: string | null;
  doi: string | null;
  /** Server-side path of the stored original PDF. Never sent to the web as a path to read; use apiPaths.sourceRaw. */
  storagePath: string | null;
  pageCount: number | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Parsed paper (output of PaperParserAdapter, cached by StorageAdapter)
// ---------------------------------------------------------------------------

export type ParagraphKind = 'text' | 'heading' | 'equation' | 'caption';

/**
 * One block of the paper in reading order. `text` is the verbatim English; inline math is kept as LaTeX between
 * `$...$`, display equations are `kind: 'equation'` with `latex` set.
 */
export interface ParsedParagraph {
  index: number; // 0-based order within the paper
  kind: ParagraphKind;
  text: string;
  latex?: string; // display equation source, when kind === 'equation'
  pageNumber: number | null;
  sectionPath: string[]; // e.g. ["3 Method", "3.2 Tiling"]
  headingLevel?: number; // 1..6 when kind === 'heading'
}

export interface TableData {
  columns: string[];
  rows: string[][];
}

export interface CropRect { x: number; y: number; w: number; h: number } // fractions of the page, 0..1

export interface ParsedFigure {
  id: string; // stable within the source, e.g. "fig-2", "tab-3"
  kind: 'figure' | 'table';
  label: string; // "Figure 2", "Table 3"
  caption: string;
  pageNumber: number | null;
  /** Server-side image path (never sent to the web); served by apiPaths.figureImage. */
  imagePath: string | null;
  structuredData: TableData | null;
  cropRect: CropRect | null;
  /**
   * PDF route: the words printed inside the figure or table, read off the page line by line (the cells of a table
   * row separated by " | "). Material for the model that writes the card's takeaway; it is not the paper's running
   * text and is never shown as original text.
   */
  printedText?: string | null;
}

/** One entry of the reference list ([1]..[N]). */
export interface ParsedReference {
  index: number; // 1-based number as printed, or the order in an author-year list
  key: string; // stable id within the paper: "ref-14" or the BibTeX key
  rawText: string;
  title: string | null;
  authors: string[];
  year: number | null;
  doi: string | null;
  arxivId: string | null;
}

/** A citation marker inside the text, e.g. "[14]" or "Dao et al., 2023". */
export interface CitationMention {
  paragraphIndex: number;
  start: number; // char offset into ParsedParagraph.text (inclusive)
  end: number; // exclusive
  referenceIndexes: number[]; // "[3, 7]" → [3, 7]
}

export interface ParsedPaper {
  meta: PaperMeta;
  origin: 'arxiv_html' | 'pdf';
  pageCount: number | null;
  paragraphs: ParsedParagraph[];
  figures: ParsedFigure[];
  references: ParsedReference[];
  citationMentions: CitationMention[];
  /** How the pages were looked for, where the text came without them (see PAGES_FOUND_BY); papers read before have none. */
  pagesFoundBy?: number;
}

/** Result of resolving what the user pasted (arXiv URL / ID, DOI). */
export interface ResolvedPaperInput {
  arxivId: string | null;
  doi: string | null;
  absUrl: string | null;
  pdfUrl: string | null;
}

// ---------------------------------------------------------------------------
// Box payloads
// ---------------------------------------------------------------------------

export type BoxStatus = 'pending' | 'ready' | 'error';

/** one aligned sentence pair. Offsets are into FoldParagraph.text. */
export interface SentencePair {
  start: number;
  end: number;
  en: string;
  /** Chinese assist translation that keeps every domain term in English. null until requested. */
  zhAssist: string | null;
}

/** One original paragraph inside a FoldBox (the `full` layer). `text` is copied verbatim from ParsedParagraph. */
export interface FoldParagraph {
  sourceParagraphIndex: number | null; // null for user-written paragraphs
  kind: ParagraphKind;
  text: string;
  latex?: string;
  pageNumber: number | null;
  /** Sentence split of `text` (see splitSentences in ./text). zhAssist is filled on demand. */
  sentences: SentencePair[];
}

export interface FoldLevelsText {
  takeaway: string; // one sentence
  key: string[]; // key points
}

export interface TextRange {
  paragraphIndex: number; // index into the box's paragraphs (FoldBox) or 0 for a single text field (caption)
  start: number; // char offset (inclusive)
  end: number; // char offset (exclusive)
}

/** a domain-term occurrence inside a FoldBox. */
export interface TermOccurrence {
  entryId: string; // DomainTermEntry.id
  paragraphIndex: number;
  start: number;
  end: number;
  /** True only for the first occurrence in the whole paper (reading order). Only that one may show a micro note. */
  isFirstInPaper: boolean;
}

/** A citation marker inside a FoldBox paragraph (offsets into FoldParagraph.text). */
export interface BoxCitationMention {
  paragraphIndex: number;
  start: number;
  end: number;
  referenceIndexes: number[];
}

export interface InteractiveSuggestion {
  reason: string; // why this formula / mechanism suits an interactive demo
  prompt: string; // default prompt to generate the InteractiveBox
  sourceFormulaOrText: string;
}

export interface FoldBoxPayload {
  title: string;
  sourceId: string | null;
  levels: FoldLevelsText;
  bilingualMode: BilingualMode;
  paragraphs: FoldParagraph[];
  termOccurrences: TermOccurrence[];
  citationMentions: BoxCitationMention[];
  /** Set when the user edits text; AI regeneration then refuses unless forced (USER_EDITED_PROTECTED). */
  userEdited: boolean;
  status: BoxStatus;
  errorMessage?: string;
  interactiveSuggestion: InteractiveSuggestion | null;
  /** The pages a card of the user's own was made for; an imported card has those of its paragraphs. */
  pages?: PageRange;
  /** How wide the user made it in 嵌套框, by dragging its corner; none: as wide as cards are. */
  width?: number;
}

/** What the model writes into a card, or that it could not. All else in it comes from the paper or is the user's. */
export type CardWriting = Partial<Pick<FoldBoxPayload, 'levels' | 'termOccurrences' | 'interactiveSuggestion' | 'userEdited' | 'status' | 'errorMessage'>>;
/** The same for a figure or table. */
export type FigureWriting = Partial<Pick<FigureTableBoxPayload, 'keyTakeawayZh' | 'status' | 'errorMessage'>>;

export type PageRange = [first: number, last: number];

/** Words on a page, with a rectangle for each line of them; none while nobody knows where they are: they are found there.
 * `before` and `after` tell them from the same words elsewhere on it. `region`: a piece of the page the user framed, with
 * what stands in it as its words. `onDark`: light words on a dark ground, where a mark has to be lighter than that. */
export interface PageQuote { text: string; sourceId: string; page: number; rects: CropRect[]; before?: string; after?: string; region?: boolean; onDark?: boolean }
/** Words in what a block says: a range in each paragraph of the original words of a card, or in the caption of a figure;
 * none where they are elsewhere in it. `written`: in what the card says instead, its sentence (paragraph 0) and its points
 * (1, 2, …), counted in the letters as they are shown; when the card is written anew they are looked for by `text`
 * (cardText.ts findWritten). */
export interface TextQuote { text: string; boxId: string; ranges: TextRange[]; written?: true }
/** Words of the paper that something of the user's is about. */
export type Quote = PageQuote | TextQuote;

/** How words are marked: with a highlighter, or with a line under them. */
export type MarkStyle = 'highlight' | 'underline';

export interface HighlightBoxPayload {
  quote: Quote;
  color: ColorFamily;
  /** None: highlighted (all marks made before there were underlines). */
  style?: MarkStyle;
}

export interface FigureTableBoxPayload {
  kind: 'figure' | 'table';
  label: string;
  sourceId: string | null;
  figureId: string | null; // ParsedFigure.id
  imageUrl: string | null; // apiPaths.figureImage(...) or a data: URL in exports
  structuredData: TableData | null;
  caption: string;
  keyTakeawayZh: string; // Chinese one-liner, domain terms in English
  pageNumber: number | null;
  cropRect: CropRect | null;
  status: BoxStatus;
  errorMessage?: string;
}

export interface CitationCardBoxPayload {
  citationKey: string; // ParsedReference.key, or a paperKey() for papers not in the reference list
  referenceIndex: number | null;
  paper: VerifiedPaper;
  abstract: string | null; // official abstract from the scholarly source; never generated
  comparisonWithCurrentZh: string; // "本文 vs Baseline" comparison, markdown; '' until generated
  status: BoxStatus;
  errorMessage?: string;
}

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface QAMessage extends ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  createdAt: string;
  /** An answer of 问 AI pinned to the canvas: its sentences with their pages (`content` is the same as text). */
  asked?: AskAnswer;
}

export interface QABoxPayload {
  /** The words it asks about. */
  quote?: Quote;
  parentQABoxId: string | null;
  messages: QAMessage[];
  /** The next question, written but not answered yet. */
  draft?: string;
  foldSummary: string | null;
  status: BoxStatus;
  errorMessage?: string;
}

export interface NoteBoxPayload {
  /** The words it is written to: it is an annotation then, and its colour is theirs. */
  quote?: Quote;
  markdownContent: string;
  colorTheme: ColorFamily;
  wikilinks: string[]; // parsed from markdownContent with parseWikilinks
  tags: string[];
}

export type InteractiveStatus = 'idle' | 'generating' | 'ready' | 'error';

export interface InteractiveRevision {
  id: string;
  instruction: string; // what the user / auto-fix asked for
  htmlBundle: string;
  createdAt: string;
}

export interface InteractiveBoxPayload {
  title: string;
  sourceFormulaOrText: string;
  prompt: string;
  htmlBundle: string; // raw self-contained HTML from the model (error bridge injected at render time)
  revisionHistory: InteractiveRevision[];
  status: InteractiveStatus;
  lastRuntimeError: string | null;
  contextBoxId: string | null; // the FoldBox it was generated from
}

export interface BoxPayloadMap {
  fold: FoldBoxPayload;
  figure_table: FigureTableBoxPayload;
  citation: CitationCardBoxPayload;
  qa: QABoxPayload;
  note: NoteBoxPayload;
  interactive: InteractiveBoxPayload;
  highlight: HighlightBoxPayload;
}

// Where a box stands is never stored: the views work it out from the argument (src/web/views).
interface BoxBase<T extends BoxType> {
  id: string;
  workspaceId: string;
  type: T;
  payload: BoxPayloadMap[T];
}

export interface FoldBox extends BoxBase<'fold'> {
  /** The section it is the card of. */
  treeNodeId: string | null;
}

/** A page of a file, and how far down it, as a fraction of its height. */
export interface PageSpot { sourceId: string; page: number; y: number }

interface AddedBox<T extends BoxType> extends BoxBase<T> {
  /** The card it was put to, or the figure or cited paper it was asked about; null when that is left to its page, or it
   * belongs to none. */
  homeId: string | null;
  /** Beside this page it stands in 通读; null when it stands with its card there too. (A figure of the paper has the page
   * it is on in its payload.) */
  page: PageSpot | null;
}
export type FigureTableBox = AddedBox<'figure_table'>;
export type CitationCardBox = AddedBox<'citation'>;
export type QABox = AddedBox<'qa'>;
export type NoteBox = AddedBox<'note'>;
export type InteractiveBox = AddedBox<'interactive'>;
/** What stands as a block of its own. */
export type ExtraBox = FigureTableBox | CitationCardBox | QABox | NoteBox | InteractiveBox;
/** It is where its words are. */
export type HighlightBox = BoxBase<'highlight'>;

/** Discriminated union over `type` & `payload`. */
export type CanvasBox = FoldBox | ExtraBox | HighlightBox;
export type BoxOfType<T extends BoxType> = Extract<CanvasBox, { type: T }>;

/** A line between two cards, or between a figure and what it proves. */
export interface CanvasEdge {
  id: string;
  workspaceId: string;
  sourceBoxId: string;
  targetBoxId: string;
  relationType: RelationType;
  label: string | null;
}

/** Everything needed to render and persist one paper canvas. */
export interface WorkspaceSnapshot {
  workspace: Workspace;
  treeNodes: ArgumentTreeNode[];
  boxes: CanvasBox[];
  edges: CanvasEdge[];
  sources: SourceDocument[];
  /** Questions asked about the paper with 问 AI (问答记录), oldest first; none where there are none. Nothing to undo. */
  asked?: AskRecord[];
}

// ---------------------------------------------------------------------------
// Dictionary: global entries + per-paper links; math symbols are per paper
// ---------------------------------------------------------------------------

export type DictionaryKind = 'language_vocab' | 'domain_term' | 'math_symbol';
export const DICTIONARY_KINDS: readonly DictionaryKind[] = ['language_vocab', 'domain_term', 'math_symbol'] as const;
export type MasteryStatus = 'new' | 'learning' | 'mastered';
/** What a mastery state is called wherever a person reads it: the app, the offline page, the Markdown export. */
export const MASTERY_LABELS: Record<MasteryStatus, string> = { new: '未掌握', learning: '学习中', mastered: '已掌握' };

/** Where in a paper something was seen or defined. */
export interface PaperAnchor {
  workspaceId: string;
  boxId: string | null;
  paragraphIndex: number | null; // index into the box's paragraphs
  sourceParagraphIndex: number | null; // index into ParsedPaper.paragraphs
  pageNumber: number | null;
  quote: string | null; // short excerpt around it
}

export interface VocabExample {
  sentence: string; // original English sentence
  workspaceId: string;
  paperTitle: string;
  pageNumber: number | null;
}

export interface LanguageVocabEntry {
  id: string;
  kind: 'language_vocab';
  lemma: string; // dictionary form; merge key (lower-cased)
  phonetic: string | null;
  contextualMeaningZh: string;
  collocations: string[];
  examples: VocabExample[];
  masteryStatus: MasteryStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PaperRole {
  workspaceId: string;
  paperTitle: string;
  roleZh: string; // the role this concept plays in that paper
}

export interface DomainTermEntry {
  id: string;
  kind: 'domain_term';
  canonicalTerm: string; // standard English name, never translated; merge key (lower-cased)
  aliases: string[]; // abbreviations, alternative spellings
  intuitionZh: string; // 1–2 sentence plain-language intuition
  paperRoles: PaperRole[];
  firstAnchor: PaperAnchor | null; // first time the user met it, across all papers
  masteryStatus: MasteryStatus;
  createdAt: string;
  updatedAt: string;
}

export interface MathSymbolEntry {
  id: string;
  kind: 'math_symbol';
  workspaceId: string; // symbols are bound to one paper
  latexSymbol: string; // e.g. "\\mathcal{L}_{aux}"
  meaningZh: string;
  dimensionsOrType: string | null; // e.g. "\\mathbb{R}^{B \\times d}"
  definedAtAnchor: PaperAnchor | null;
  createdAt: string;
  updatedAt: string;
}

export type DictionaryEntry = LanguageVocabEntry | DomainTermEntry | MathSymbolEntry;

/** Link between a global entry (vocab / term) and one paper. Math symbols need no link (they carry workspaceId). */
export interface PaperDictionaryLink {
  workspaceId: string;
  entryId: string;
  firstAnchor: PaperAnchor | null; // first occurrence in this paper (reading order)
  addedBy: 'ai' | 'user';
  createdAt: string;
}

/** An entry as shown in a paper's dictionary drawer. */
export interface PaperDictionaryItem {
  entry: DictionaryEntry;
  link: PaperDictionaryLink | null; // null for math symbols
}

export interface DictionaryFilter {
  kind?: DictionaryKind;
  workspaceId?: string; // only entries linked to (or, for symbols, owned by) this paper
  query?: string; // case-insensitive match on lemma / term / aliases / meaning
  mastery?: MasteryStatus;
}

// ---------------------------------------------------------------------------
// Read-next queue
// ---------------------------------------------------------------------------

export type ReadNextKind = 'paper' | 'concept';

export interface ReadNextItem {
  id: string;
  workspaceId: string; // the paper being read when it was queued
  kind: ReadNextKind;
  label: string; // paper title or concept text
  reason: string | null; // optional "why expand this"
  /** For kind 'paper'. */
  referenceIndex: number | null;
  paper: VerifiedPaper | null;
  /** For kind 'concept'. */
  conceptText: string | null;
  anchor: PaperAnchor | null; // where it was queued from
  status: 'pending' | 'done';
  /** Set when the user opened it as a new reading workspace. */
  openedWorkspaceId: string | null;
  createdAt: string;
  doneAt: string | null;
}

// ---------------------------------------------------------------------------
// Paper relations and the relation graph
// ---------------------------------------------------------------------------

export type PaperRelationKind = 'improves_on' | 'compares_baseline' | 'cites';

/** A relation from a read paper (workspace) to another paper, identified by paperKey(). */
export interface PaperRelation {
  workspaceId: string;
  targetKey: string; // paperKey(meta) of the target
  targetMeta: PaperMeta;
  relation: PaperRelationKind;
  referenceIndex: number | null;
}

export type GraphNodeKind = 'read_paper' | 'ghost_paper' | 'domain_concept';

export interface GraphNode {
  id: string; // "paper:<paperKey>" | "concept:<entryId>"
  kind: GraphNodeKind;
  label: string;
  workspaceId: string | null; // read_paper only
  paperKey: string | null; // papers
  entryId: string | null; // domain_concept only
  paper: PaperMeta | null;
  degree: number;
  /** ghost_paper: how many read papers link to it (cite / queue). Shown as "N 篇共引". */
  linkedReadPaperCount: number;
  queuedForReading: boolean; // ghost_paper marked "+ 读后拓展"
}

export type GraphEdgeKind = 'paper_relation' | 'explore_queue' | 'shares_concept' | 'wikilink';

export interface GraphEdge {
  id: string;
  source: string; // GraphNode.id
  target: string;
  kind: GraphEdgeKind;
  relation: PaperRelationKind | null; // paper_relation only
}

export interface RelationGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

// ---------------------------------------------------------------------------
// Ingest pipeline events (SSE) and streamed text
// ---------------------------------------------------------------------------

export type IngestSseEvent =
  | { type: 'parse_done'; sourceId: string; paragraphCount: number; figureCount: number; referenceCount: number; pageCount: number | null }
  | { type: 'paper_meta'; workspace: Workspace }
  | { type: 'skeleton_ready'; treeNodes: ArgumentTreeNode[]; boxes: CanvasBox[]; edges: CanvasEdge[] }
  /** Stage 1 dictionary: core domain terms (linked to this paper) and the math symbol table. */
  | { type: 'dictionary_ready'; items: PaperDictionaryItem[] }
  /** Into a card: where the terms stand in it, its text (or status 'error'), the demo it suggests. */
  | { type: 'card_written'; boxId: string; writing: CardWriting }
  /** A figure or table, with the card that speaks of it. */
  | { type: 'figure_added'; box: FigureTableBox }
  | { type: 'edges_added'; edges: CanvasEdge[] }
  | { type: 'suggestions_ready'; boxIds: string[] }
  /** The links the model found between the cards of the paper; errorMessage says why there are none when that failed. */
  | { type: 'links_ready'; edges: CanvasEdge[]; errorMessage?: string }
  | { type: 'done'; workspaceId: string }
  | { type: 'error'; code: string; message: string };

/** Streaming text events used by QA and other streamed generations. */
export type TextStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; text: string }
  | { type: 'error'; code: string; message: string };

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export type ModelTier = 'fast' | 'strong';

export type ProviderId =
  | 'claude-cli'
  | 'codex-cli'
  | 'antigravity-cli'
  | 'openrouter'
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'deepseek'
  | 'ollama';

export type ProviderChannel = 'local-subscription' | 'openrouter' | 'api-key';

/** One model a provider can run, as offered in the settings dialog. */
export interface ModelOption {
  id: string; // what is sent to the provider; '' means the provider's own default
  label: string;
}

export interface ModelProviderStatus {
  id: ProviderId;
  channel: ProviderChannel;
  label: string;
  available: boolean;
  configured: boolean;
  detail?: string; // e.g. CLI version or why it is unavailable
  /** Local sign-in CLIs that can tell: false when the CLI is installed but nobody is signed in (then not available). */
  signedIn?: boolean;
  /** Settings dialog only (GET /api/models/status), for usable providers: the models to choose from. */
  models?: ModelOption[];
  /** The model each tier runs when its route names none. */
  defaultModels?: Record<ModelTier, string>;
  /** Whether it is sent pictures (a message of the chat with images attached). */
  images?: boolean;
}

export interface TierRoute {
  provider: ProviderId;
  model: string; // provider-specific model id; '' means the provider default
}

export interface ProviderCredential {
  apiKey?: string; // full key on the server; redacted ("****abcd") whenever sent to the web
  baseUrl?: string; // custom endpoint (Ollama, proxies)
}

export interface ModelSettings {
  tiers: Record<ModelTier, TierRoute | null>;
  /** What the chat (问 AI) answers and changes the canvas with; null (or missing, in files from before 2026-12-21): the
   * strong tier's (追问与图解). */
  chat?: TierRoute | null;
  providers: Partial<Record<ProviderId, ProviderCredential>>;
}

/** A route of its own beside the tiers: a strong-tier call made for it goes where it says. */
export type ModelRoute = 'chat';

/** A picture sent with a message, as a file of the data folder. */
export interface ChatImage {
  path: string;
  mime: string;
}

export interface GenerateTextRequest {
  tier: ModelTier;
  /** A strong-tier call for the chat goes the chat's way (ModelSettings.chat). */
  route?: ModelRoute;
  /** Pictures for the last user message; an account that takes none refuses with IMAGES_UNSUPPORTED. */
  images?: ChatImage[];
  messages: ChatMessage[];
  system?: string;
  maxTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
  signal?: AbortSignal;
}

export interface GenerateTextResult {
  text: string;
  provider: ProviderId;
  model: string;
}

// ---------------------------------------------------------------------------
// Search (⌘K)
// ---------------------------------------------------------------------------

export type SearchField = 'title' | 'full' | 'key' | 'takeaway' | 'caption' | 'note' | 'qa' | 'highlight' | 'dictionary' | 'citation' | 'interactive' | 'underline';

export interface SearchHit {
  boxId: string | null; // null for dictionary hits
  boxType: BoxType | null;
  entryId: string | null; // dictionary hits
  field: SearchField;
  /** Where words of the original are: in which paragraph of the card, and on which page when it has pages. */
  paragraphIndex: number | null;
  pageNumber: number | null;
  snippet: string;
  score: number;
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export type ExportFormat = 'html' | 'pdf';

export interface ExportOptions {
  format: ExportFormat;
  /** What the web page opens with, or what is printed. */
  view: PaperView;
  level: TextLevel;
  /** Only these cards, with what stands with them and the sections they are in; everything when it is left out. */
  cardIds?: string[];
  /** The kinds of marks and meanings a filter hides, left out of those cards as well. */
  hidden?: FilterKind[];
}

export type DictionaryExportFormat = 'markdown' | 'csv';
