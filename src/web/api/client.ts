// Typed client for the REST/SSE contract in src/shared/api.ts. Components call these, never fetch() directly,
// so tests can mock this module with vi.mock('../../src/web/api/client').
import type { AskStreamEvent, ChatStreamEvent } from '../../shared/ask';
import {
  apiPaths,
  type ChatFileResponse,
  type ApiErrorBody,
  type ApiErrorCode,
  type BackupsResponse,
  type CitationCardRequest,
  type CitationCardResponse,
  type CollectDictionaryRequest,
  type CollectDictionaryResponse,
  type CreateBackupResponse,
  type CreateWorkspaceResponse,
  type DeleteFolderResponse,
  type DictionaryEntryResponse,
  type DictionaryExportQuery,
  type ExportPdfFallbackResponse,
  type ExportRequest,
  type FindLinksResponse,
  type GetWorkspaceResponse,
  type GlobalDictionaryQuery,
  type GlobalDictionaryResponse,
  type GraphResponse,
  type IngestEvent,
  type InteractiveBundleResponse,
  type InteractiveGenerateRequest,
  type InteractiveReviseRequest,
  type LibraryResponse,
  type ListWorkspacesResponse,
  type MicroExplainRequest,
  type MicroExplainResponse,
  type ModelStatusResponse,
  type ModelTestRequest,
  type ModelTestResponse,
  type OpenPaperRequest,
  type OpenPaperResponse,
  type OpenRouterExchangeRequest,
  type OpenRouterExchangeResponse,
  type PaperDictionaryResponse,
  type ParsedPaperResponse,
  type QaStreamEvent,
  type QaStreamRequest,
  type AskStreamRequest,
  type ChatStreamRequest,
  type ReadNextCreateRequest,
  type ReadNextItemResponse,
  type ReadNextListResponse,
  type ReadNextUpdateRequest,
  type RegenerateRequest,
  type RegenerateResponse,
  type RenameWorkspaceResponse,
  type RestoreBackupResponse,
  type RestoreTrashResponse,
  type SaveSnapshotResponse,
  type ScholarLookupRequest,
  type ScholarLookupResponse,
  type SentenceAssistRequest,
  type SentenceAssistResponse,
  type SourceCreatedResponse,
  type SourceIdentifierRequest,
  type TranslateRequest,
  type TranslateResponse,
  type TrashResponse,
  type UpdateDictionaryEntryRequest,
  type UpdateModelSettingsRequest,
  type UpdateModelSettingsResponse,
  type GuideLanguage,
} from '../../shared/api';
import type { LibraryLayoutNode, WorkspaceSnapshot } from '../../shared/types';

export class ApiClientError extends Error {
  constructor(readonly status: number, readonly code: ApiErrorCode, message: string, readonly details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
  }
}

/** Base URL; empty means same origin (Vite proxies /api in dev). */
let baseUrl = '';
export function setApiBaseUrl(url: string) {
  baseUrl = url.replace(/\/$/, '');
}

async function toClientError(res: Response): Promise<ApiClientError> {
  let body: Partial<ApiErrorBody> | null = null;
  try {
    body = (await res.json()) as ApiErrorBody;
  } catch {
    /* not JSON */
  }
  const err = body?.error;
  return new ApiClientError(res.status, (err?.code as ApiErrorCode) ?? 'INTERNAL', err?.message ?? res.statusText, err?.details);
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const res = await fetch(baseUrl + path, { ...init, headers });
  if (!res.ok) throw await toClientError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });

/** File name from a Content-Disposition header (prefers the UTF-8 `filename*`). */
export function fileNameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* fall through */
    }
  }
  const plain = /filename="([^"]+)"/i.exec(header);
  return plain ? plain[1] : fallback;
}

export interface ExportedFile { blob: Blob; fileName: string }
export type PdfExportResult = ({ kind: 'pdf' } & ExportedFile) | { kind: 'print'; html: string };

async function postForFile(path: string, body: unknown): Promise<Response> {
  const res = await fetch(baseUrl + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) throw await toClientError(res);
  return res;
}

/** Read an SSE response body (`data: <json>\n\n` events) and call onEvent for each parsed event. */
export async function readSse<E>(res: Response, onEvent: (event: E) => void): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const flush = (block: string) => {
    const data = block
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data) onEvent(JSON.parse(data) as E);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep: number;
    while ((sep = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(buffer[sep] === '\r' ? sep + 4 : sep + 2);
      flush(block);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) flush(buffer);
}

/** POST a JSON body to an SSE endpoint and stream its events. Resolves when the stream ends. */
export async function postSse<E>(path: string, body: unknown, onEvent: (event: E) => void, signal?: AbortSignal): Promise<void> {
  const res = await fetch(baseUrl + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify(body ?? {}),
    signal,
  });
  if (!res.ok) throw await toClientError(res);
  await readSse(res, onEvent);
}

const query = (params: object): string => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const str = q.toString();
  return str ? `?${str}` : '';
};

export const api = {
  // workspaces ---------------------------------------------------------------
  listWorkspaces: () => apiFetch<ListWorkspacesResponse>(apiPaths.workspaces()),
  /** `parentFolderId`: the sidebar folder the new document goes into (at its end); null or absent for the top level. */
  /** `guide`: see CreateWorkspaceBodySchema. */
  createWorkspace: (title: string, parentFolderId?: string | null, guide?: GuideLanguage) =>
    apiFetch<CreateWorkspaceResponse>(apiPaths.workspaces(), { method: 'POST', ...json({ title, parentFolderId: parentFolderId ?? null, ...(guide ? { guide } : {}) }) }),
  renameWorkspace: (id: string, title: string) =>
    apiFetch<RenameWorkspaceResponse>(apiPaths.workspace(id), { method: 'PATCH', ...json({ title }) }),
  getWorkspace: (id: string) => apiFetch<GetWorkspaceResponse>(apiPaths.workspace(id)),
  saveSnapshot: (snapshot: WorkspaceSnapshot) =>
    apiFetch<SaveSnapshotResponse>(apiPaths.snapshot(snapshot.workspace.id), { method: 'PUT', ...json(snapshot) }),
  deleteWorkspace: (id: string) => apiFetch<void>(apiPaths.workspace(id), { method: 'DELETE' }),

  // document sidebar -------------------------------------------------------------
  getLibrary: () => apiFetch<LibraryResponse>(apiPaths.library()),
  saveLibrary: (layout: LibraryLayoutNode[]) => apiFetch<LibraryResponse>(apiPaths.library(), { method: 'PUT', ...json({ layout }) }),
  deleteFolder: (folderId: string) => apiFetch<DeleteFolderResponse>(apiPaths.libraryFolder(folderId), { method: 'DELETE' }),
  getTrash: () => apiFetch<TrashResponse>(apiPaths.trash()),
  restoreFromTrash: (itemId: string) => apiFetch<RestoreTrashResponse>(apiPaths.trashRestore(itemId), { method: 'POST' }),
  emptyTrash: () => apiFetch<TrashResponse>(apiPaths.trash(), { method: 'DELETE' }),

  // backups ------------------------------------------------------------------------
  getBackups: () => apiFetch<BackupsResponse>(apiPaths.backups()),
  backUpNow: () => apiFetch<CreateBackupResponse>(apiPaths.backups(), { method: 'POST' }),
  restoreBackup: (backupId: string) => apiFetch<RestoreBackupResponse>(apiPaths.backupRestore(backupId), { method: 'POST' }),

  // sources and papers ---------------------------------------------------------
  uploadPdf: (workspaceId: string, file: File) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return apiFetch<SourceCreatedResponse>(apiPaths.sourceUpload(workspaceId), { method: 'POST', body: form });
  },
  addSourceIdentifier: (workspaceId: string, body: SourceIdentifierRequest) =>
    apiFetch<SourceCreatedResponse>(apiPaths.sourceIdentifier(workspaceId), { method: 'POST', ...json(body) }),
  sourceRawUrl: (sourceId: string) => baseUrl + apiPaths.sourceRaw(sourceId),
  figureImageUrl: (sourceId: string, figureId: string) => baseUrl + apiPaths.figureImage(sourceId, figureId),
  getParsedPaper: (sourceId: string) => apiFetch<ParsedPaperResponse>(apiPaths.sourceParsed(sourceId)),
  openPaper: (body: OpenPaperRequest) =>
    apiFetch<OpenPaperResponse>(apiPaths.openPaper(), { method: 'POST', ...json(body) }),

  // scholar --------------------------------------------------------------------
  scholarLookup: (body: ScholarLookupRequest) =>
    apiFetch<ScholarLookupResponse>(apiPaths.scholarLookup(), { method: 'POST', ...json(body) }),

  // dictionary -----------------------------------------------------------------
  getPaperDictionary: (workspaceId: string) => apiFetch<PaperDictionaryResponse>(apiPaths.paperDictionary(workspaceId)),
  getGlobalDictionary: (q: GlobalDictionaryQuery = {}) =>
    apiFetch<GlobalDictionaryResponse>(apiPaths.globalDictionary() + query(q)),
  updateDictionaryEntry: (entryId: string, body: UpdateDictionaryEntryRequest) =>
    apiFetch<DictionaryEntryResponse>(apiPaths.dictionaryEntry(entryId), { method: 'PATCH', ...json(body) }),
  deleteDictionaryEntry: (entryId: string) => apiFetch<void>(apiPaths.dictionaryEntry(entryId), { method: 'DELETE' }),
  unlinkDictionaryEntry: (workspaceId: string, entryId: string) =>
    apiFetch<void>(apiPaths.paperDictionary(workspaceId) + query({ entryId }), { method: 'DELETE' }),
  /** Global dictionary as a Markdown / CSV file. */
  exportDictionary: async (q: DictionaryExportQuery): Promise<ExportedFile> => {
    const res = await fetch(baseUrl + apiPaths.dictionaryExport() + query(q));
    if (!res.ok) throw await toClientError(res);
    const ext = q.format === 'csv' ? 'csv' : 'md';
    return { blob: await res.blob(), fileName: fileNameFromDisposition(res.headers.get('content-disposition'), `maxresearch-dictionary.${ext}`) };
  },

  // read-next ------------------------------------------------------------------
  listReadNext: (workspaceId: string) => apiFetch<ReadNextListResponse>(apiPaths.readNextList(workspaceId)),
  listAllReadNext: () => apiFetch<ReadNextListResponse>(apiPaths.readNextAll()),
  addReadNext: (workspaceId: string, body: ReadNextCreateRequest) =>
    apiFetch<ReadNextItemResponse>(apiPaths.readNextList(workspaceId), { method: 'POST', ...json(body) }),
  updateReadNext: (itemId: string, body: ReadNextUpdateRequest) =>
    apiFetch<ReadNextItemResponse>(apiPaths.readNextItem(itemId), { method: 'PATCH', ...json(body) }),
  deleteReadNext: (itemId: string) => apiFetch<void>(apiPaths.readNextItem(itemId), { method: 'DELETE' }),

  // graph ----------------------------------------------------------------------
  getGlobalGraph: (opts: { includeConcepts?: boolean } = {}) => apiFetch<GraphResponse>(apiPaths.globalGraph() + query(opts)),
  getLocalGraph: (workspaceId: string, depth: 1 | 2 = 1) =>
    apiFetch<GraphResponse>(apiPaths.localGraph(workspaceId) + query({ depth })),

  // models ---------------------------------------------------------------------
  modelStatus: () => apiFetch<ModelStatusResponse>(apiPaths.modelStatus()),
  updateModelSettings: (body: UpdateModelSettingsRequest) =>
    apiFetch<UpdateModelSettingsResponse>(apiPaths.modelSettings(), { method: 'PUT', ...json(body) }),
  exchangeOpenRouter: (body: OpenRouterExchangeRequest) =>
    apiFetch<OpenRouterExchangeResponse>(apiPaths.openRouterExchange(), { method: 'POST', ...json(body) }),
  testModel: (body: ModelTestRequest) =>
    apiFetch<ModelTestResponse>(apiPaths.modelTest(), { method: 'POST', ...json(body) }),

  // AI -------------------------------------------------------------------------
  ingest: (workspaceId: string, sourceId: string, onEvent: (e: IngestEvent) => void, signal?: AbortSignal) =>
    postSse<IngestEvent>(apiPaths.ingest(workspaceId, sourceId), {}, onEvent, signal),
  regenerateBox: (workspaceId: string, boxId: string, body: RegenerateRequest = {}) =>
    apiFetch<RegenerateResponse>(apiPaths.regenerate(workspaceId, boxId), { method: 'POST', ...json(body) }),
  findLinks: (workspaceId: string) => apiFetch<FindLinksResponse>(apiPaths.findLinks(workspaceId), { method: 'POST' }),
  microExplain: (workspaceId: string, body: MicroExplainRequest) =>
    apiFetch<MicroExplainResponse>(apiPaths.microExplain(workspaceId), { method: 'POST', ...json(body) }),
  translate: (workspaceId: string, body: TranslateRequest) =>
    apiFetch<TranslateResponse>(apiPaths.translate(workspaceId), { method: 'POST', ...json(body) }),
  sentenceAssist: (workspaceId: string, body: SentenceAssistRequest) =>
    apiFetch<SentenceAssistResponse>(apiPaths.sentenceAssist(workspaceId), { method: 'POST', ...json(body) }),
  collectDictionary: (workspaceId: string, body: CollectDictionaryRequest) =>
    apiFetch<CollectDictionaryResponse>(apiPaths.collectDictionary(workspaceId), { method: 'POST', ...json(body) }),
  citationCard: (workspaceId: string, body: CitationCardRequest) =>
    apiFetch<CitationCardResponse>(apiPaths.citationCard(workspaceId), { method: 'POST', ...json(body) }),
  qaStream: (workspaceId: string, body: QaStreamRequest, onEvent: (e: QaStreamEvent) => void, signal?: AbortSignal) =>
    postSse<QaStreamEvent>(apiPaths.qaStream(workspaceId), body, onEvent, signal),
  /** 问 AI: a question about papers, answered from their pages. */
  askStream: (body: AskStreamRequest, onEvent: (e: AskStreamEvent) => void, signal?: AbortSignal) =>
    postSse<AskStreamEvent>(apiPaths.askStream(), body, onEvent, signal),
  /** A message of the chat: a question, or something to change on the canvas (shared/edits.ts). */
  /** A file sent with a message of the chat, uploaded as soon as it is added. */
  uploadChatFile: (workspaceId: string, file: File) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return apiFetch<ChatFileResponse>(apiPaths.chatFiles(workspaceId), { method: 'POST', body: form });
  },
  deleteChatFile: (workspaceId: string, fileId: string) => apiFetch<void>(apiPaths.chatFile(workspaceId, fileId), { method: 'DELETE' }),
  chatFileUrl: (workspaceId: string, fileId: string) => baseUrl + apiPaths.chatFile(workspaceId, fileId),
  chatStream: (body: ChatStreamRequest, onEvent: (e: ChatStreamEvent) => void, signal?: AbortSignal) =>
    postSse<ChatStreamEvent>(apiPaths.chatStream(), body, onEvent, signal),
  generateInteractive: (workspaceId: string, body: InteractiveGenerateRequest) =>
    apiFetch<InteractiveBundleResponse>(apiPaths.interactiveGenerate(workspaceId), { method: 'POST', ...json(body) }),
  reviseInteractive: (workspaceId: string, body: InteractiveReviseRequest) =>
    apiFetch<InteractiveBundleResponse>(apiPaths.interactiveRevise(workspaceId), { method: 'POST', ...json(body) }),

  // export ---------------------------------------------------------------------
  /** Offline single-file HTML, as a downloadable Blob. */
  exportHtml: async (workspaceId: string, body: ExportRequest): Promise<ExportedFile> => {
    const res = await postForFile(apiPaths.exportHtml(workspaceId), body);
    return { blob: await res.blob(), fileName: fileNameFromDisposition(res.headers.get('content-disposition'), 'maxresearch-export.html') };
  },
  /** PDF from the local headless browser, or the print HTML when the server has none. */
  exportPdf: async (workspaceId: string, body: ExportRequest): Promise<PdfExportResult> => {
    const res = await postForFile(apiPaths.exportPdf(workspaceId), body);
    if ((res.headers.get('content-type') ?? '').includes('application/pdf')) {
      return { kind: 'pdf', blob: await res.blob(), fileName: fileNameFromDisposition(res.headers.get('content-disposition'), 'maxresearch-export.pdf') };
    }
    const { printHtmlFallback } = (await res.json()) as ExportPdfFallbackResponse;
    return { kind: 'print', html: printHtmlFallback };
  },
};

export type Api = typeof api;
