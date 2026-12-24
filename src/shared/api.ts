// REST/SSE contract between the web app and the server. Both sides import from here.
//
// Conventions
// - All JSON. Errors are returned as `ApiErrorBody` with the HTTP status listed per endpoint.
// - SSE endpoints are POST requests answered with `content-type: text/event-stream`; every event is one
//   line `data: <JSON>\n\n` whose JSON is the endpoint's event type. The stream ends after a `done` or `error` event.
// - Source of truth for the canvas: the web store owns it and saves it with PUT /snapshot (debounced). Server-side AI
//   work (ingest, regenerate, translate, citation card) writes what it made into the boxes as they are stored by then
//   AND returns/streams it; the web must put it into its store as well (store/fromServer.ts) so the next snapshot save
//   keeps it. Before calling any endpoint that reads the canvas (qa, interactive, translate, citation card, export),
//   the web awaits flushSave().
// - Dictionary and read-next records are NOT part of the snapshot: they have their own endpoints and are written
//   immediately (the web keeps a copy in knowledgeStore).
import type { AskStreamBodySchema, ChatStreamBodySchema } from './askSchemas';
import type { BackupInfo, BackupPlace, TrashItem } from './safety';
import type { z } from 'zod';
import type {
  CanvasEdge,
  CardWriting,
  CitationCardBoxPayload,
  DictionaryEntry,
  DictionaryExportFormat,
  DictionaryKind,
  ExportOptions,
  FigureWriting,
  IngestSseEvent,
  LibraryNode,
  MasteryStatus,
  ModelProviderStatus,
  ModelSettings,
  ModelTier,
  PaperDictionaryItem,
  PaperMeta,
  ParsedFigure,
  ParsedReference,
  ProviderId,
  ReadNextItem,
  RelationGraph,
  SentencePair,
  SourceDocument,
  TextStreamEvent,
  VerifiedPaper,
  Workspace,
  WorkspaceSnapshot,
} from './types';
import type {
  CitationCardBodySchema,
  CollectDictionaryBodySchema,
  CreateWorkspaceBodySchema,
  GuideLanguageSchema,
  InteractiveGenerateBodySchema,
  InteractiveReviseBodySchema,
  MicroExplainBodySchema,
  ModelTestBodySchema,
  OpenPaperBodySchema,
  OpenRouterExchangeBodySchema,
  QaStreamBodySchema,
  ReadNextCreateBodySchema,
  ReadNextUpdateBodySchema,
  RegenerateBodySchema,
  RenameWorkspaceBodySchema,
  SaveLibraryBodySchema,
  ScholarLookupBodySchema,
  SentenceAssistBodySchema,
  SourceIdentifierBodySchema,
  TranslateBodySchema,
  UpdateModelSettingsBodySchema,
} from './schemas';

export const API_PORT = 3030;
export const API_HOST = '127.0.0.1';

/** Micro explanation hard limits. */
export const MICRO_EXPLAIN_MAX_CHARS = 80;
export const MICRO_EXPLAIN_MAX_SENTENCES = 2;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type ApiErrorCode =
  | 'BAD_REQUEST' // 400, body failed validation
  | 'FORBIDDEN' // 403, desktop app: the request did not come from the app's own window
  | 'NOT_FOUND' // 404
  | 'NOT_IMPLEMENTED' // 501, placeholder routes
  | 'EMPTY_OR_SCANNED_PDF' // 422, PDF without a usable text layer
  | 'UNSUPPORTED_FORMAT' // 415
  | 'INVALID_IDENTIFIER' // 422, not an arXiv URL / ID / DOI
  | 'NOT_ON_ARXIV' // 422, DOI without an arXiv version or open PDF
  | 'FETCH_FAILED' // 502, remote fetch failed
  | 'USER_EDITED_PROTECTED' // 409, box was edited by the user and forceOverwrite was not set
  | 'NO_MODEL_CONFIGURED' // 412, no provider is set for the requested tier
  | 'MODEL_ERROR' // 502, provider call failed
  | 'IMAGES_UNSUPPORTED' // 422, pictures were sent to an account that takes none
  | 'INVALID_MODEL_JSON' // 502, model output failed schema validation
  | 'BUSY' // 409, a backup or a restore is under way
  | 'BACKUP_DAMAGED' // 422, a backup that cannot be restored (a file missing or unreadable)
  | 'RESTORING' // 503, data cannot change while a backup is being restored
  | 'INTERNAL'; // 500

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string; details?: unknown };
}

export const API_ERROR_STATUS: Record<ApiErrorCode, number> = {
  BAD_REQUEST: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  NOT_IMPLEMENTED: 501,
  EMPTY_OR_SCANNED_PDF: 422,
  UNSUPPORTED_FORMAT: 415,
  INVALID_IDENTIFIER: 422,
  NOT_ON_ARXIV: 422,
  FETCH_FAILED: 502,
  USER_EDITED_PROTECTED: 409,
  NO_MODEL_CONFIGURED: 412,
  MODEL_ERROR: 502,
  IMAGES_UNSUPPORTED: 422,
  INVALID_MODEL_JSON: 502,
  BUSY: 409,
  BACKUP_DAMAGED: 422,
  RESTORING: 503,
  INTERNAL: 500,
};

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const e = encodeURIComponent;

export const apiPaths = {
  // workspaces (W1)
  workspaces: () => '/api/workspaces',
  workspace: (id: string) => `/api/workspaces/${e(id)}`,
  snapshot: (id: string) => `/api/workspaces/${e(id)}/snapshot`,
  // document sidebar: folders and the order of documents
  library: () => '/api/library',
  libraryFolder: (folderId: string) => `/api/library/folders/${e(folderId)}`,
  trash: () => '/api/library/trash',
  trashRestore: (itemId: string) => `/api/library/trash/${e(itemId)}/restore`,
  backups: () => '/api/backups',
  backupRestore: (backupId: string) => `/api/backups/${e(backupId)}/restore`,
  // sources and papers (W1)
  sourceUpload: (id: string) => `/api/workspaces/${e(id)}/sources/upload`,
  sourceIdentifier: (id: string) => `/api/workspaces/${e(id)}/sources/identifier`,
  sourceRaw: (sourceId: string) => `/api/sources/${e(sourceId)}/raw`,
  sourceParsed: (sourceId: string) => `/api/sources/${e(sourceId)}/parsed`,
  figureImage: (sourceId: string, figureId: string) => `/api/sources/${e(sourceId)}/figures/${e(figureId)}`,
  openPaper: () => '/api/papers/open',
  // scholar (W1)
  scholarLookup: () => '/api/scholar/lookup',
  // dictionary (W1)
  paperDictionary: (id: string) => `/api/workspaces/${e(id)}/dictionary`,
  globalDictionary: () => '/api/dictionary',
  dictionaryEntry: (entryId: string) => `/api/dictionary/${e(entryId)}`,
  dictionaryExport: () => '/api/dictionary/export',
  // read-next (W1)
  readNextList: (id: string) => `/api/workspaces/${e(id)}/read-next`,
  readNextAll: () => '/api/read-next',
  readNextItem: (itemId: string) => `/api/read-next/${e(itemId)}`,
  // graph (W1)
  globalGraph: () => '/api/graph',
  localGraph: (id: string) => `/api/workspaces/${e(id)}/graph`,
  // models (W2)
  modelStatus: () => '/api/models/status',
  modelSettings: () => '/api/models/settings',
  openRouterExchange: () => '/api/models/openrouter/exchange',
  modelTest: () => '/api/models/test',
  // AI (W2)
  ingest: (id: string, sourceId: string) => `/api/workspaces/${e(id)}/ingest/${e(sourceId)}`,
  regenerate: (id: string, boxId: string) => `/api/workspaces/${e(id)}/boxes/${e(boxId)}/regenerate`,
  findLinks: (id: string) => `/api/workspaces/${e(id)}/links/find`,
  microExplain: (id: string) => `/api/workspaces/${e(id)}/assist/micro`,
  translate: (id: string) => `/api/workspaces/${e(id)}/assist/translate`,
  sentenceAssist: (id: string) => `/api/workspaces/${e(id)}/assist/sentence`,
  collectDictionary: (id: string) => `/api/workspaces/${e(id)}/assist/collect`,
  citationCard: (id: string) => `/api/workspaces/${e(id)}/assist/citation-card`,
  qaStream: (id: string) => `/api/workspaces/${e(id)}/qa/stream`,
  askStream: () => '/api/ask/stream',
  chatStream: () => '/api/chat/stream',
  chatFiles: (workspaceId: string) => `/api/workspaces/${e(workspaceId)}/chat-files`,
  chatFile: (workspaceId: string, fileId: string) => `/api/workspaces/${e(workspaceId)}/chat-files/${e(fileId)}`,
  interactiveGenerate: (id: string) => `/api/workspaces/${e(id)}/interactive/generate`,
  interactiveRevise: (id: string) => `/api/workspaces/${e(id)}/interactive/revise`,
  // export (W4)
  exportHtml: (id: string) => `/api/workspaces/${e(id)}/export/html`,
  exportPdf: (id: string) => `/api/workspaces/${e(id)}/export/pdf`,
} as const;

/** Fastify route patterns matching apiPaths (for the server). */
export const routePatterns = {
  workspaces: '/api/workspaces',
  workspace: '/api/workspaces/:id',
  snapshot: '/api/workspaces/:id/snapshot',
  library: '/api/library',
  libraryFolder: '/api/library/folders/:folderId',
  trash: '/api/library/trash',
  trashRestore: '/api/library/trash/:itemId/restore',
  backups: '/api/backups',
  backupRestore: '/api/backups/:backupId/restore',
  sourceUpload: '/api/workspaces/:id/sources/upload',
  sourceIdentifier: '/api/workspaces/:id/sources/identifier',
  sourceRaw: '/api/sources/:sourceId/raw',
  sourceParsed: '/api/sources/:sourceId/parsed',
  figureImage: '/api/sources/:sourceId/figures/:figureId',
  openPaper: '/api/papers/open',
  scholarLookup: '/api/scholar/lookup',
  paperDictionary: '/api/workspaces/:id/dictionary',
  globalDictionary: '/api/dictionary',
  dictionaryEntry: '/api/dictionary/:entryId',
  dictionaryExport: '/api/dictionary/export',
  readNextList: '/api/workspaces/:id/read-next',
  readNextAll: '/api/read-next',
  readNextItem: '/api/read-next/:itemId',
  globalGraph: '/api/graph',
  localGraph: '/api/workspaces/:id/graph',
  modelStatus: '/api/models/status',
  modelSettings: '/api/models/settings',
  openRouterExchange: '/api/models/openrouter/exchange',
  modelTest: '/api/models/test',
  ingest: '/api/workspaces/:id/ingest/:sourceId',
  regenerate: '/api/workspaces/:id/boxes/:boxId/regenerate',
  findLinks: '/api/workspaces/:id/links/find',
  microExplain: '/api/workspaces/:id/assist/micro',
  translate: '/api/workspaces/:id/assist/translate',
  sentenceAssist: '/api/workspaces/:id/assist/sentence',
  collectDictionary: '/api/workspaces/:id/assist/collect',
  citationCard: '/api/workspaces/:id/assist/citation-card',
  qaStream: '/api/workspaces/:id/qa/stream',
  askStream: '/api/ask/stream',
  chatStream: '/api/chat/stream',
  chatFiles: '/api/workspaces/:id/chat-files',
  chatFile: '/api/workspaces/:id/chat-files/:fileId',
  interactiveGenerate: '/api/workspaces/:id/interactive/generate',
  interactiveRevise: '/api/workspaces/:id/interactive/revise',
  exportHtml: '/api/workspaces/:id/export/html',
  exportPdf: '/api/workspaces/:id/export/pdf',
} as const;

// ---------------------------------------------------------------------------
// Workspaces (routes/workspaces.ts)
// ---------------------------------------------------------------------------

// GET /api/workspaces → 200
export interface ListWorkspacesResponse { workspaces: Workspace[] }
// POST /api/workspaces → 201
export type GuideLanguage = z.infer<typeof GuideLanguageSchema>;
export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceBodySchema>;
export interface CreateWorkspaceResponse { workspace: Workspace; snapshot: WorkspaceSnapshot }
// GET /api/workspaces/:id → 200 | 404
export interface GetWorkspaceResponse { snapshot: WorkspaceSnapshot }
// PUT /api/workspaces/:id/snapshot (body: WorkspaceSnapshot) → 200 | 400 | 404
export type SaveSnapshotRequest = WorkspaceSnapshot;
export interface SaveSnapshotResponse { workspace: Workspace } // updatedAt refreshed
// PATCH /api/workspaces/:id → 200 | 400 | 404: the user renames a document (marks it titleSetByUser)
export type RenameWorkspaceRequest = z.infer<typeof RenameWorkspaceBodySchema>;
export interface RenameWorkspaceResponse { workspace: Workspace }
// DELETE /api/workspaces/:id → 204. Into the trash (below); a document that does not exist or is in it already: 204 too.

// ---------------------------------------------------------------------------
// Document sidebar (routes/library.ts)
// ---------------------------------------------------------------------------

// GET /api/library → 200: every document, in folders, in the user's order
export interface LibraryResponse { library: LibraryNode[] }
// PUT /api/library → 200 | 400: store an arrangement; answers what was stored after repair
export type SaveLibraryRequest = z.infer<typeof SaveLibraryBodySchema>;
// DELETE /api/library/folders/:folderId → 200 | 404: the folder and every document in it, at any depth, into the trash
export interface DeleteFolderResponse { library: LibraryNode[]; deletedWorkspaceIds: string[] }

// The trash (src/server/library/trash.ts): what was deleted waits there TRASH_DAYS days, then goes for good.
// GET /api/library/trash → 200, most recently deleted first
export interface TrashResponse { items: TrashItem[] }
// POST /api/library/trash/:itemId/restore → 200 | 404. Back where it was: its folder at its place; the end of the top
// level when that folder is gone.
export interface RestoreTrashResponse { library: LibraryNode[]; items: TrashItem[] }
// DELETE /api/library/trash → 200 TrashResponse (empty): everything in it goes for good.

// Backups (src/server/backup/): one a day, kept 7 days one a day and 4 weeks one a week.
// GET /api/backups → 200
export interface BackupsResponse {
  place: BackupPlace;
  backups: BackupInfo[];
  /** A backup or a restore is under way. */
  busy: boolean;
  /** The last backup that failed, when it failed after the newest one that worked. */
  failed: { at: string; message: string; /** The system's error code, such as ENOSPC, when there is one. */ code?: string } | null;
  /** What all the backups take together (each imported file counts once). */
  totalBytes: number;
}
// POST /api/backups (立即备份) → 201 { backup } | 409 BUSY | 500
export interface CreateBackupResponse { backup: BackupInfo }
// POST /api/backups/:backupId/restore → 200 | 404 | 409 BUSY | 422 BACKUP_DAMAGED. The state just before is backed up
// first (`safety`); the window reloads after it. While a restore runs, every other request that changes data gets 503 RESTORING.
export interface RestoreBackupResponse { restored: BackupInfo; safety: BackupInfo }

// ---------------------------------------------------------------------------
// Sources and papers (routes/sources.ts)
// ---------------------------------------------------------------------------

// POST /api/workspaces/:id/sources/upload (multipart/form-data, field "file", PDF only) → 201 | 415 | 422
// POST /api/workspaces/:id/sources/identifier (JSON) → 201 | 422 INVALID_IDENTIFIER / NOT_ON_ARXIV | 502
// Both parse immediately, cache the ParsedPaper, set workspace.paper and return. Ingest is a separate call.
export type SourceIdentifierRequest = z.infer<typeof SourceIdentifierBodySchema>;
// POST /api/workspaces/:id/chat-files (multipart "file") → 201 | 400 (too big) | 404 | 415; GET …/:fileId → the file;
// DELETE …/:fileId → 204
export interface ChatFileResponse { attachment: import('./ask').ChatAttachment }
export interface SourceCreatedResponse {
  source: SourceDocument;
  workspace: Workspace; // with `paper` filled
  paragraphCount: number;
  figureCount: number;
  referenceCount: number;
  pageCount: number | null;
}
// GET /api/sources/:sourceId/raw → 200 streamed original PDF | 404 (no PDF stored)
// GET /api/sources/:sourceId/figures/:figureId → 200 image bytes | 404
// GET /api/sources/:sourceId/parsed → 200 ParsedPaperResponse | 404 (reference list for micro cards / read-next)
export interface ParsedPaperResponse {
  meta: PaperMeta;
  references: ParsedReference[];
  figures: Array<Omit<ParsedFigure, 'imagePath'> & { imageUrl: string | null }>;
  pageCount: number | null;
}
// POST /api/papers/open → 201 | 422 | 502: create a workspace and import a paper by identifier in one call.
// With fromReadNextItemId the item gets openedWorkspaceId set. The web then calls ingest on the returned source.
export type OpenPaperRequest = z.infer<typeof OpenPaperBodySchema>;
export interface OpenPaperResponse extends SourceCreatedResponse { snapshot: WorkspaceSnapshot }

// ---------------------------------------------------------------------------
// Scholar (routes/scholar.ts)
// ---------------------------------------------------------------------------

// POST /api/scholar/lookup → 200 (never 404: unverified results come back with verificationStatus)
export type ScholarLookupRequest = z.infer<typeof ScholarLookupBodySchema>;
export interface ScholarLookupResponse { paper: VerifiedPaper }

// ---------------------------------------------------------------------------
// Dictionary (routes/dictionary.ts)
// ---------------------------------------------------------------------------

// GET /api/workspaces/:id/dictionary → 200 | 404  (vocab + terms linked to this paper, and its math symbols)
export interface PaperDictionaryResponse { items: PaperDictionaryItem[] }
// GET /api/dictionary?kind=&q=&mastery= → 200 (global; math symbols of every paper only when kind=math_symbol)
export interface GlobalDictionaryQuery { kind?: DictionaryKind; q?: string; mastery?: MasteryStatus }
export interface GlobalDictionaryResponse { items: PaperDictionaryItem[] }
// PATCH /api/dictionary/:entryId → 200 | 400 | 404. Body: { patch } (UpdateDictionaryEntryBodySchema).
// Setting masteryStatus 'mastered' is what makes first-occurrence micro notes disappear in every paper.
// A `kind` change vocab ⇄ term keeps the id and maps lemma ⇄ canonicalTerm, contextualMeaningZh ⇄ intuitionZh.
export interface UpdateDictionaryEntryRequest { patch: Partial<DictionaryEntry> }
export interface DictionaryEntryResponse { entry: DictionaryEntry }
// DELETE /api/dictionary/:entryId → 204;  DELETE /api/workspaces/:id/dictionary?entryId= → 204 (unlink only)
// GET /api/dictionary/export?format=markdown|csv&kind=&q=&mastery= → 200 file attachment
export interface DictionaryExportQuery extends GlobalDictionaryQuery { format: DictionaryExportFormat }

// ---------------------------------------------------------------------------
// Read-next (routes/readNext.ts)
// ---------------------------------------------------------------------------

// GET /api/workspaces/:id/read-next → 200;  GET /api/read-next → 200 (all papers)
export interface ReadNextListResponse { items: ReadNextItem[] }
// POST /api/workspaces/:id/read-next → 201
export type ReadNextCreateRequest = z.infer<typeof ReadNextCreateBodySchema>;
export interface ReadNextItemResponse { item: ReadNextItem }
// PATCH /api/read-next/:itemId → 200 | 404;  DELETE /api/read-next/:itemId → 204
export type ReadNextUpdateRequest = z.infer<typeof ReadNextUpdateBodySchema>;

// ---------------------------------------------------------------------------
// Graph (routes/graph.ts)
// ---------------------------------------------------------------------------

// GET /api/graph?includeConcepts=true|false → 200 (global graph)
// GET /api/workspaces/:id/graph?depth=1|2 → 200 | 404 (local neighbourhood of this paper)
export interface GraphResponse { graph: RelationGraph }

// ---------------------------------------------------------------------------
// Models (routes/models.ts)
// ---------------------------------------------------------------------------

// GET /api/models/status → 200
export interface ModelStatusResponse { providers: ModelProviderStatus[]; settings: ModelSettings } // settings redacted
// PUT /api/models/settings → 200 | 400
export type UpdateModelSettingsRequest = z.infer<typeof UpdateModelSettingsBodySchema>;
export interface UpdateModelSettingsResponse { settings: ModelSettings } // redacted
// POST /api/models/openrouter/exchange → 200 | 502
export type OpenRouterExchangeRequest = z.infer<typeof OpenRouterExchangeBodySchema>;
export interface OpenRouterExchangeResponse { settings: ModelSettings } // redacted, key stored server-side
// POST /api/models/test → 200 | 412 | 502
export type ModelTestRequest = z.input<typeof ModelTestBodySchema>;
export interface ModelTestResponse { ok: true; text: string; provider: ProviderId; model: string; tier: ModelTier }

// ---------------------------------------------------------------------------
// AI (routes/ai.ts, routes/assist.ts, routes/qa.ts, routes/interactive.ts)
// ---------------------------------------------------------------------------

// POST /api/workspaces/:id/ingest/:sourceId → SSE of IngestSseEvent
export type IngestEvent = IngestSseEvent;
// POST /api/workspaces/:id/boxes/:boxId/regenerate → 200 | 404 | 409 USER_EDITED_PROTECTED (fold / figure_table)
export type RegenerateRequest = z.infer<typeof RegenerateBodySchema>;
export interface RegenerateResponse { writing: CardWriting | FigureWriting }
// POST /api/workspaces/:id/links/find → 200 | 404 | 412 | 502 (strong tier)
// New links between the cards, found by the model. The server does not save them; the web adds them.
export interface FindLinksResponse { edges: CanvasEdge[] }

// POST /api/workspaces/:id/assist/micro → 200 | 412 | 502 (fast tier). Text ≤ 80 chars, ≤ 2 sentences:
// sentence 1 = what it is, sentence 2 = how to treat it here as a black box. Citations carry verified metadata.
export type MicroExplainRequest = z.infer<typeof MicroExplainBodySchema>;
export interface MicroExplainResponse { text: string; citation: VerifiedPaper | null }

// POST /api/workspaces/:id/assist/translate → 200 | 404 | 412 | 502 (fast). Server fills zhAssist and stores it in the box.
export type TranslateRequest = z.infer<typeof TranslateBodySchema>;
export interface TranslateResponse { filled: Array<{ paragraphIndex: number; sentences: SentencePair[] }> }

// POST /api/workspaces/:id/assist/sentence → 200 | 412 | 502 (fast)
export type SentenceAssistRequest = z.infer<typeof SentenceAssistBodySchema>;
export interface SentenceAssistResponse { zhAssist: string }

// POST /api/workspaces/:id/assist/collect → 201 | 412 | 502 (fast). Classifies, merges with an existing global
// entry by key (adds example / paper role), links it to the paper and returns it.
export type CollectDictionaryRequest = z.infer<typeof CollectDictionaryBodySchema>;
export interface CollectDictionaryResponse { item: PaperDictionaryItem; merged: boolean }

// POST /api/workspaces/:id/assist/citation-card → 200 | 404 | 412 | 502 (strong). Verifies metadata first;
// comparison text never invents numbers that are not in either paper's text. With a boxId it is stored in that box.
export type CitationCardRequest = z.infer<typeof CitationCardBodySchema>;
export interface CitationCardResponse { payload: CitationCardBoxPayload }

// POST /api/workspaces/:id/qa/stream → SSE of QaStreamEvent (strong tier).
// The server does not save the QABox; the web appends the question and the final answer to the box itself.
export type QaStreamRequest = z.infer<typeof QaStreamBodySchema>;
export type QaStreamEvent = TextStreamEvent;

// POST /api/ask/stream → 400 | 404 | 412, or SSE of AskStreamEvent (问 AI: picking? excerpts delta* done, or error).
// The server keeps nothing; the web keeps the question and its answer with the paper (snapshot.asked).
export type AskStreamRequest = z.infer<typeof AskStreamBodySchema>;

// POST /api/chat/stream → 400 | 404 | 412, or SSE of ChatStreamEvent: a question is answered as above; a message that asks
// to change the canvas gets editing, then edit{reply, ops, refused}, then done (the web does the ops, shared/edits.ts).
export type ChatStreamRequest = z.infer<typeof ChatStreamBodySchema>;

// POST /api/workspaces/:id/interactive/generate → 200 | 412 | 502 (strong tier)
// POST /api/workspaces/:id/interactive/revise → 200 | 404 | 412 | 502
// The server does not save the InteractiveBox; the web stores htmlBundle and a revision entry.
export type InteractiveGenerateRequest = z.infer<typeof InteractiveGenerateBodySchema>;
export type InteractiveReviseRequest = z.infer<typeof InteractiveReviseBodySchema>;
export interface InteractiveBundleResponse { htmlBundle: string }

// ---------------------------------------------------------------------------
// Export (routes/export.ts)
// ---------------------------------------------------------------------------

// POST /api/workspaces/:id/export/html → 200 text/html attachment (single self-contained file) | 400 | 404
// POST /api/workspaces/:id/export/pdf → 200 application/pdf attachment, or 200 JSON ExportPdfFallbackResponse when
// no local headless Chromium is available (the web opens the HTML in a new window and calls print()).
// The server re-reads the saved snapshot, paper dictionary and read-next list, so the web flushes pending saves first.
export type ExportRequest = Omit<ExportOptions, 'format'>;
export interface ExportPdfFallbackResponse { printHtmlFallback: string }

/** Message posted by the sandboxed iframe (see wrapHtmlWithErrorBridge) to the parent window. */
export interface SandboxErrorMessage {
  type: 'MAXRESEARCH_SANDBOX_ERROR';
  boxId: string;
  message: string;
}
