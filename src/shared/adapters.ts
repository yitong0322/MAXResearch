// The four adapter interfaces that isolate the backend implementation (route A local, route B cloud).
// The web app never talks to these directly; it uses the REST/SSE API in ./api.ts.
import type { StoredTrashItem } from './safety';
import type {
  CanvasBox,
  CanvasEdge,
  DictionaryEntry,
  DictionaryFilter,
  GenerateTextRequest,
  GenerateTextResult,
  LibraryLayoutNode,
  ModelProviderStatus,
  ModelSettings,
  PaperDictionaryItem,
  PaperDictionaryLink,
  PaperMeta,
  PaperRelation,
  ParsedPaper,
  ReadNextItem,
  ResolvedPaperInput,
  SourceDocument,
  VerifiedPaper,
  Workspace,
  WorkspaceSnapshot,
  ProviderId,
  TierRoute,
} from './types';

// ---------------------------------------------------------------------------
// StorageAdapter (A: SQLite + originals dir under data/; B: cloud DB + object storage)
// ---------------------------------------------------------------------------

export interface StorageAdapter {
  // Workspaces ---------------------------------------------------------------
  createWorkspace(input: { title: string; paper?: PaperMeta | null }): Promise<Workspace>;
  /** Leaves out the papers in the trash (see addToTrash). */
  listWorkspaces(): Promise<Workspace[]>;
  /** Returns null when the workspace does not exist. */
  getWorkspaceSnapshot(workspaceId: string): Promise<WorkspaceSnapshot | null>;
  /**
   * Atomically replaces tree nodes, boxes and edges and updates the workspace row (refreshes updatedAt).
   * Sources are not touched (managed by saveSourceDocument).
   */
  saveWorkspaceSnapshot(snapshot: WorkspaceSnapshot): Promise<WorkspaceSnapshot>;
  /** Adds one box after the others (a figure, while a paper is taken apart). Throws code NOT_FOUND if the workspace is missing. */
  addBox(box: CanvasBox): Promise<void>;
  /** Changes one box as it is stored by now (what the model writes takes a while). Returns null when it is gone. */
  updateBox(workspaceId: string, boxId: string, change: (box: CanvasBox) => CanvasBox): Promise<CanvasBox | null>;
  /** Links cards as they are stored by now (framework.addLinks), after the links there are. Returns those that were added. */
  addLinks(workspaceId: string, links: CanvasEdge[]): Promise<CanvasEdge[]>;
  /**
   * Patch workspace fields (e.g. `paper` after import; `title` with `titleSetByUser` when the user renames a
   * document in the sidebar). Throws code NOT_FOUND if missing.
   */
  updateWorkspace(workspaceId: string, patch: Partial<Pick<Workspace, 'title' | 'paper' | 'titleSetByUser'>>): Promise<Workspace>;
  /**
   * Deletes the workspace for good and cascades to tree nodes, boxes, edges, pdf marks, sources, parsed papers,
   * paper dictionary links, math symbols, read-next items and paper relations of that workspace,
   * and its place in the trash.
   * Global dictionary entries survive (their paperRoles / examples for this workspace are removed).
   */
  deleteWorkspace(workspaceId: string): Promise<void>;

  // The trash (src/server/library/trash.ts) ----------------------------------------
  /** Most recently deleted first. */
  listTrash(): Promise<StoredTrashItem[]>;
  /**
   * Puts an item in the trash. Nothing of its papers is removed; they are left out of listWorkspaces and of what the
   * dictionary and the reading queue of all papers list (listDictionary, listReadNext without a workspace).
   */
  addToTrash(item: StoredTrashItem): Promise<void>;
  /** Takes an item out of the trash, and its papers back into the lists. Null when there is no such item. */
  removeFromTrash(id: string): Promise<StoredTrashItem | null>;
  isInTrash(workspaceId: string): Promise<boolean>;

  // Document sidebar ---------------------------------------------------------------
  /**
   * The stored arrangement of folders and documents, as it was saved: it may name documents that are gone and
   * miss ones that exist (shared/library.ts normalizeLibrary repairs that). Null when nothing readable is stored.
   */
  getLibraryLayout(): Promise<LibraryLayoutNode[] | null>;
  saveLibraryLayout(layout: LibraryLayoutNode[]): Promise<void>;

  // Sources and parsed papers -----------------------------------------------------
  saveSourceDocument(doc: SourceDocument): Promise<SourceDocument>;
  getSourceDocument(sourceId: string): Promise<SourceDocument | null>;
  /** Cached parse result of a source, so ingest does not re-parse. */
  saveParsedPaper(sourceId: string, parsed: ParsedPaper): Promise<void>;
  getParsedPaper(sourceId: string): Promise<ParsedPaper | null>;
  /** Every parsed paper with its workspace (graph building: references of all read papers). */
  listParsedPapers(): Promise<Array<{ workspaceId: string; sourceId: string; parsed: ParsedPaper }>>;

  // Dictionary --------------------------------------------------------------
  /** Entries matching the filter. With filter.workspaceId, `link` is that paper's link (null for math symbols). */
  listDictionary(filter?: DictionaryFilter): Promise<PaperDictionaryItem[]>;
  getDictionaryEntry(entryId: string): Promise<DictionaryEntry | null>;
  /**
   * Global entries are unique per kind by merge key (vocab: lemma, term: canonicalTerm; both lower-cased and trimmed).
   * Returns the existing entry with that key, or null.
   */
  findDictionaryEntryByKey(kind: 'language_vocab' | 'domain_term', key: string): Promise<DictionaryEntry | null>;
  /** Insert or replace by id; refreshes updatedAt. */
  upsertDictionaryEntry(entry: DictionaryEntry): Promise<DictionaryEntry>;
  /** Deletes the entry and all its paper links. */
  deleteDictionaryEntry(entryId: string): Promise<void>;
  /** Insert or replace the (workspaceId, entryId) link. */
  linkDictionaryEntry(link: PaperDictionaryLink): Promise<void>;
  unlinkDictionaryEntry(workspaceId: string, entryId: string): Promise<void>;

  // Read-next queue -------------------------------------------------------
  /** All items, or those queued from one workspace; newest first. */
  listReadNext(workspaceId?: string): Promise<ReadNextItem[]>;
  getReadNext(itemId: string): Promise<ReadNextItem | null>;
  upsertReadNext(item: ReadNextItem): Promise<ReadNextItem>;
  deleteReadNext(itemId: string): Promise<void>;

  // Paper relations (paper_relation edges) ----------------------------------
  /** Replaces all relations of one workspace. */
  setPaperRelations(workspaceId: string, relations: PaperRelation[]): Promise<void>;
  listPaperRelations(): Promise<PaperRelation[]>;

  // Scholar metadata cache (ScholarMetadataAdapter local cache) ---------------
  getScholarCache(key: string): Promise<VerifiedPaper | null>;
  putScholarCache(key: string, value: VerifiedPaper): Promise<void>;
}

// ---------------------------------------------------------------------------
// PaperParserAdapter (A: arXiv HTML first + local two-column PDF reflow; B: cloud parsing service)
// ---------------------------------------------------------------------------

export type PaperParseErrorCode =
  | 'EMPTY_OR_SCANNED_PDF' // no usable text layer: refuse instead of feeding blank text to the model
  | 'UNSUPPORTED_FORMAT'
  | 'INVALID_IDENTIFIER' // not an arXiv URL / ID / DOI
  | 'NOT_ON_ARXIV' // DOI resolved but no arXiv version and no open PDF
  | 'FETCH_FAILED';

export interface PaperImportResult {
  resolved: ResolvedPaperInput;
  parsed: ParsedPaper;
  /** Path of the downloaded original PDF inside destDir, or null when none could be fetched. */
  pdfPath: string | null;
  pageCount: number | null;
}

export interface PaperParserAdapter {
  /** Normalise an arXiv URL / arXiv ID / DOI. Throws PaperParseError('INVALID_IDENTIFIER'). Does no network I/O. */
  resolveIdentifier(input: string): ResolvedPaperInput;
  /**
   * Import by identifier: fetch arXiv HTML (arxiv.org/html, falling back to ar5iv) for structure, LaTeX, figures and
   * references, and download the original PDF into destDir in parallel. For a DOI, look up its arXiv version first.
   * Figure images are written under destDir and referenced by ParsedFigure.imagePath.
   */
  importByIdentifier(input: string, destDir: string): Promise<PaperImportResult>;
  /** Parse an uploaded PDF (two-column reflow by text-block X/Y). Throws PaperParseError('EMPTY_OR_SCANNED_PDF'). */
  parsePdf(filePath: string, destDir: string): Promise<ParsedPaper>;
  /** The paper with its pages looked for in its stored PDF; null when it has them already (ParsedPaper.pagesFoundBy). */
  findPages?(pdfPath: string, parsed: ParsedPaper): Promise<ParsedPaper | null>;
}

// ---------------------------------------------------------------------------
// ScholarMetadataAdapter (Semantic Scholar / Crossref / arXiv with local SQLite cache and offline fallback)
// ---------------------------------------------------------------------------

export interface ScholarQuery {
  doi?: string | null;
  arxivId?: string | null;
  title?: string | null;
  authors?: string[];
  year?: number | null;
}

export interface ScholarMetadataAdapter {
  /**
   * Never throws for "not found" or offline: returns verificationStatus 'unverified_context_only' with `fallback`
   * (what the citing paper says) as meta. Results (including misses) are cached through StorageAdapter.
   */
  verify(query: ScholarQuery, fallback: PaperMeta): Promise<VerifiedPaper>;
  verifyMany(items: Array<{ query: ScholarQuery; fallback: PaperMeta }>): Promise<VerifiedPaper[]>;
}

// ---------------------------------------------------------------------------
// ModelGatewayAdapter (A: local Claude / Codex subscription bridge, OpenRouter, API key; B: OpenRouter, API key)
// ---------------------------------------------------------------------------

export interface ModelGatewayAdapter {
  detectAvailableProviders(): Promise<ModelProviderStatus[]>;
  /**
   * Detection plus, for each usable provider, the models to choose from (may ask the providers, so slower).
   * Listed in the order automatic routing tries them. Optional: without it the dialog gets plain detection.
   */
  describeProviders?(): Promise<ModelProviderStatus[]>;
  /** Settings with every apiKey redacted to "****" + last 4 chars. */
  getSettingsRedacted(): Promise<ModelSettings>;
  /** Merge a patch into the stored settings. A provider set to null is removed. Returns redacted settings. */
  updateSettings(patch: ModelSettingsPatch): Promise<ModelSettings>;
  generateText(req: GenerateTextRequest): Promise<GenerateTextResult>;
  /** Yields text deltas in order. */
  streamText(req: GenerateTextRequest): AsyncIterable<string>;
  /** Where the chat's calls go now: the route chosen for it, else the strong tier's; `fellBack` when the chosen one's
   * account cannot be used. Optional: without it the chat is the strong tier. */
  chatRoute?(): Promise<ChatRouteNow>;
}

export interface ChatRouteNow {
  provider: ProviderId;
  model: string;
  /** What was chosen for the chat; null where it follows 追问与图解. */
  chosen: TierRoute | null;
  fellBack: boolean;
}

export interface ModelSettingsPatch {
  tiers?: Partial<ModelSettings['tiers']>;
  /** null: the chat follows the strong tier again. */
  chat?: ModelSettings['chat'];
  providers?: Partial<Record<keyof ModelSettings['providers'], { apiKey?: string; baseUrl?: string } | null>>;
}

/** Placeholder for the OCR plugin slot reserved for v2. */
export interface OcrPluginAdapter {
  recognizePage(filePath: string, pageNumber: number): Promise<string>;
}
