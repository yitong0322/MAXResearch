// Workbench actions shared by the shell and its panels: paper import (identifier / PDF), opening a cited paper as a
// new document, and the ingest SSE with its progress (ProcessingSteps).
//
// A paper goes on being taken apart (拆解) while the user reads another document. What the server makes for it goes
// onto the canvas only while that paper's document is the open one; otherwise it is in the server's copy, which the
// document gets when it is opened (see store/ingestActivity for the one gap in that, and how it is closed).
//
// UI state for the progress panel lives in the small store below. The canvas stays in workspaceStore, the dictionary
// / read-next in knowledgeStore, the document list in libraryStore, moving between documents in store/documents.
import { create } from 'zustand';
import type { OpenPaperResponse, SourceCreatedResponse } from '../../../shared/api';
import { written } from '../../../shared/cardText';
import { addLinks } from '../../../shared/framework';
import type { IngestSseEvent, WorkspaceSnapshot } from '../../../shared/types';
import { api } from '../../api/client';
import { createAndOpenDocument, openDocument, openDocumentFolderId, prepareToLeave, showCreatedDocument } from '../../store/documents';
import { added, deliver, inBox, withPaper } from '../../store/fromServer';
import { isIngestRunning, useIngestActivity } from '../../store/ingestActivity';
import { useKnowledgeStore } from '../../store/knowledgeStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { describeError } from '../../utils/errorText';

// what went wrong, in words for the user: also said where 找联系 and other calls fail
export { describeError, MODEL_REASON_MAX } from '../../utils/errorText';

// ---------------------------------------------------------------------------
// Ingest progress
// ---------------------------------------------------------------------------

export type IngestStepId = 'import' | 'parse' | 'skeleton' | 'dictionary' | 'fill' | 'evidence' | 'links';
/** warning: over, but not all of it (some cards were not written, no links were found between them). */
export type StepState = 'waiting' | 'running' | 'done' | 'warning' | 'error';

export const INGEST_STEP_LABELS: Record<IngestStepId, string> = {
  import: '导入论文',
  parse: '解析正文、公式与参考文献',
  skeleton: '生成论证脉络骨架',
  dictionary: '对齐专业术语与数学符号',
  fill: '写出每张卡片的结论和要点',
  evidence: '图表证据连线与难点推荐',
  links: '找出卡片之间的联系',
};
export const INGEST_STEPS: IngestStepId[] = ['import', 'parse', 'skeleton', 'dictionary', 'fill', 'evidence', 'links'];

export interface IngestState {
  /**
   * Which import the panel shows. Grows with every import that takes the panel; only that one may change what the
   * panel shows from then on, so a paper started earlier and still being taken apart does not write into it.
   */
  run: number;
  active: boolean;
  /** The document the paper is going into. Null until that document exists. */
  workspaceId: string | null;
  label: string;
  steps: Record<IngestStepId, StepState>;
  filled: number;
  total: number;
  failed: number;
  error: string | null;
  finished: boolean;
}

const freshSteps = (): Record<IngestStepId, StepState> => ({
  import: 'running',
  parse: 'waiting',
  skeleton: 'waiting',
  dictionary: 'waiting',
  fill: 'waiting',
  evidence: 'waiting',
  links: 'waiting',
});

export const useIngestStore = create<IngestState & { dismiss(): void }>()((set) => ({
  run: 0,
  active: false,
  workspaceId: null,
  label: '',
  steps: freshSteps(),
  filled: 0,
  total: 0,
  failed: 0,
  error: null,
  finished: false,
  dismiss: () => set({ active: false, error: null, finished: false }),
}));

/** A new import takes the progress panel. Returns the number the panel knows it by (IngestState.run). */
function startProgress(label: string, workspaceId: string | null): number {
  const run = useIngestStore.getState().run + 1;
  useIngestStore.setState({ run, active: true, workspaceId, label, steps: freshSteps(), filled: 0, total: 0, failed: 0, error: null, finished: false });
  return run;
}

/** Changes what the panel shows, as long as it still shows this import. */
function onPanel(panel: number, change: Partial<IngestState> | ((s: IngestState) => Partial<IngestState>)): void {
  if (useIngestStore.getState().run === panel) useIngestStore.setState(change);
}

const setSteps = (panel: number, steps: Partial<Record<IngestStepId, StepState>>) => onPanel(panel, (s) => ({ steps: { ...s.steps, ...steps } }));

const failRunning = (panel: number, message: string) =>
  onPanel(panel, (s) => ({
    error: message,
    finished: true,
    steps: Object.fromEntries(Object.entries(s.steps).map(([k, v]) => [k, v === 'running' ? 'error' : v])) as IngestState['steps'],
  }));

/** A failed import: shown in the panel, and thrown in words for the user (the import popover shows them too). */
function reportFailure(panel: number, e: unknown): never {
  const message = describeError(e);
  failRunning(panel, message);
  throw new Error(message);
}

/** One ingest event, as the progress panel shows it. */
function showProgress(panel: number, event: IngestSseEvent): void {
  switch (event.type) {
    case 'parse_done':
      setSteps(panel, { parse: 'done', skeleton: 'running' });
      break;
    case 'paper_meta':
      if (event.workspace.title) onPanel(panel, { label: event.workspace.title });
      break;
    case 'skeleton_ready': {
      const foldBoxes = event.boxes.filter((b) => b.type === 'fold');
      // a resumed run sends the cards that are already filled; count them as done
      onPanel(panel, { total: foldBoxes.length, filled: foldBoxes.filter((b) => b.type === 'fold' && b.payload.status === 'ready').length });
      setSteps(panel, { skeleton: 'done', dictionary: 'running', fill: 'running' });
      break;
    }
    case 'dictionary_ready':
      setSteps(panel, { dictionary: 'done' });
      break;
    case 'card_written':
      if (event.writing.status === 'ready') onPanel(panel, (s) => ({ filled: Math.min(s.total || Infinity, s.filled + 1) }));
      if (event.writing.status === 'error') onPanel(panel, (s) => ({ failed: s.failed + 1 }));
      break;
    case 'figure_added':
      if (event.box.payload.status === 'error') onPanel(panel, (s) => ({ failed: s.failed + 1 }));
      break;
    case 'edges_added':
      onPanel(panel, (s) => ({ steps: { ...s.steps, fill: s.failed ? 'warning' : 'done', evidence: 'running' } }));
      break;
    case 'suggestions_ready':
      setSteps(panel, { evidence: 'done', links: 'running' });
      break;
    case 'links_ready':
      setSteps(panel, { links: event.errorMessage ? 'warning' : 'done' });
      break;
    case 'done':
      onPanel(panel, (s) => ({
        finished: true,
        steps: Object.fromEntries(
          Object.entries(s.steps).map(([k, v]) => [k, v === 'error' || v === 'warning' ? v : k === 'fill' && s.failed ? 'warning' : 'done']),
        ) as IngestState['steps'],
      }));
      break;
    case 'error':
      failRunning(panel, describeError(event));
      break;
  }
}

// ---------------------------------------------------------------------------
// What the server makes for a document
// ---------------------------------------------------------------------------

const isOpen = (workspaceId: string) => useWorkspaceStore.getState().snapshot?.workspace.id === workspaceId;

/** One ingest event, as it changes the paper's document. */
function applyToDocument(workspaceId: string, event: IngestSseEvent): void {
  switch (event.type) {
    case 'paper_meta':
      return deliver(workspaceId, withPaper(event.workspace), event.workspace.title);
    case 'skeleton_ready':
      return deliver(workspaceId, added(event));
    case 'dictionary_ready':
      return useKnowledgeStore.getState().mergeItems(event.items, workspaceId);
    case 'card_written':
      return deliver(workspaceId, inBox(event.boxId, (b) => written(b, event.writing)));
    case 'figure_added':
      return deliver(workspaceId, added({ boxes: [event.box] }));
    case 'edges_added':
      return deliver(workspaceId, added({ edges: event.edges }));
    case 'links_ready':
      // not between two cards the user linked meanwhile, whichever way round
      return deliver(workspaceId, (s) => addLinks(s, event.edges));
  }
}

// ---------------------------------------------------------------------------
// A paper on its way into a document
// ---------------------------------------------------------------------------

/**
 * One paper on its way into a document, from the import request to the last card. It counts as running for that
 * document the whole time (the sidebar says so before it deletes the document), and deleting the document stops it.
 */
interface PaperRun {
  panel: number;
  workspaceId: string;
  /** Aborted when the document is deleted. */
  signal: AbortSignal;
  /** The run is over, however it ended. */
  end(): void;
}

function beginRun(panel: number, workspaceId: string): PaperRun {
  const controller = new AbortController();
  onPanel(panel, { workspaceId });
  const end = useIngestActivity.getState().begin(workspaceId, () => {
    controller.abort();
    // nothing went wrong, and there is no paper left to show progress for
    if (useIngestStore.getState().run === panel) useIngestStore.getState().dismiss();
  });
  return { panel, workspaceId, signal: controller.signal, end };
}

/**
 * Run the two-stage AI pipeline on an imported source. Goes on when the user moves to another document. Never
 * throws: what goes wrong is shown in the progress panel.
 */
async function takeApart(run: PaperRun, sourceId: string): Promise<void> {
  const { panel, workspaceId, signal } = run;
  setSteps(panel, { import: 'done', parse: 'done', skeleton: 'running' });
  try {
    // the server starts from its own copy of the document: give it what is still unsaved on the canvas
    if (isOpen(workspaceId)) await useWorkspaceStore.getState().flushSave();
    await api.ingest(
      workspaceId,
      sourceId,
      (event) => {
        applyToDocument(workspaceId, event);
        showProgress(panel, event);
      },
      signal,
    );
    onPanel(panel, { finished: true }); // also when the stream just ended, so that the panel can be closed
  } catch (e) {
    if (!signal.aborted) failRunning(panel, describeError(e));
  }
}

/**
 * Imports a paper into a document that exists (`request`), then takes it apart. Import errors are thrown. `onIn` is
 * called when the paper is in its document and taking it apart begins.
 */
async function bringIn(panel: number, workspaceId: string, request: () => Promise<SourceCreatedResponse>, onIn?: () => void): Promise<void> {
  const run = beginRun(panel, workspaceId);
  try {
    let res: SourceCreatedResponse;
    try {
      res = await request();
    } catch (e) {
      if (run.signal.aborted) return; // the document was deleted meanwhile: nothing to report
      return reportFailure(panel, e);
    }
    if (run.signal.aborted) return;
    // the user may be reading another document by now: the paper belongs to the one it was imported into
    deliver(workspaceId, added({ sources: [res.source] }));
    deliver(workspaceId, withPaper(res.workspace), res.workspace.title);
    onIn?.();
    await takeApart(run, res.source.id);
  } finally {
    run.end();
  }
}

// ---------------------------------------------------------------------------
// Opening and importing
// ---------------------------------------------------------------------------

/**
 * Open another document from the graph or the dictionary. Rejects with UnsavedChangesError, whose message is for
 * the user, when the open document has changes that cannot be saved: it stays open then.
 */
export const openWorkspace = (id: string): Promise<void> => openDocument(id);

/**
 * One document per paper: the open document takes the paper only while it has nothing in it and no paper on its
 * way into it. Otherwise the paper gets a document of its own.
 */
function takesPaper(open: WorkspaceSnapshot | null): open is WorkspaceSnapshot {
  return !!open && open.sources.length === 0 && open.boxes.length === 0 && !isIngestRunning(open.workspace.id);
}

/**
 * Paste an arXiv link / ID or a DOI: import (parse) then ingest. Resolves when the paper is taken apart; `onIn` is
 * called earlier, when the paper is in its document. Throws with a readable message when the import fails.
 */
export async function importByIdentifier(input: string, onIn?: () => void): Promise<void> {
  const open = useWorkspaceStore.getState().snapshot;
  if (!takesPaper(open)) return openPaperAsWorkspace(input, { onIn });
  const workspaceId = open.workspace.id;
  await bringIn(startProgress(input, workspaceId), workspaceId, () => api.addSourceIdentifier(workspaceId, { input }), onIn);
}

/** Drop a PDF: upload (parse) then ingest. With no empty document open, a new one is made for it first. */
export async function importPdf(file: File, onIn?: () => void): Promise<void> {
  const open = useWorkspaceStore.getState().snapshot;
  const free = takesPaper(open) ? open.workspace.id : null;
  const panel = startProgress(file.name, free);
  let workspaceId: string;
  try {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw Object.assign(new Error('only pdf'), { code: 'UNSUPPORTED_FORMAT' });
    // named after the file until the paper's own title is known; in the folder of the document that was open
    workspaceId = free ?? (await createAndOpenDocument(openDocumentFolderId(), { title: file.name.replace(/\.pdf$/i, '').trim() || undefined }));
  } catch (e) {
    return reportFailure(panel, e);
  }
  await bringIn(panel, workspaceId, () => api.uploadPdf(workspaceId, file), onIn);
}

/**
 * Open a cited / queued paper as a new document in the folder of the open one, show it and ingest it.
 * When the user has opened another document by the time the paper is fetched, that one stays on screen: the new
 * document is in the sidebar and its paper is taken apart in the background.
 */
export async function openPaperAsWorkspace(input: string, options: { fromReadNextItemId?: string; label?: string; onIn?: () => void } = {}): Promise<void> {
  const panel = startProgress(options.label ?? input, null);
  let res: OpenPaperResponse;
  try {
    const ticket = await prepareToLeave(); // refuses before anything is made when the open document cannot be saved
    res = await api.openPaper({
      input,
      ...(options.fromReadNextItemId ? { fromReadNextItemId: options.fromReadNextItemId } : {}),
      parentFolderId: openDocumentFolderId(),
    });
    await showCreatedDocument(res.snapshot, ticket);
  } catch (e) {
    return reportFailure(panel, e);
  }
  options.onIn?.();
  await ingestInto(panel, res.snapshot.workspace.id, res.source.id);
}

async function ingestInto(panel: number, workspaceId: string, sourceId: string): Promise<void> {
  const run = beginRun(panel, workspaceId);
  try {
    await takeApart(run, sourceId);
  } finally {
    run.end();
  }
}

/**
 * Take apart a paper that is already in its document: one a citation card just opened (W3 `maxresearch:paper-opened`),
 * or one whose run did not finish last time.
 */
export async function ingestOpenedPaper(workspaceId: string, sourceId: string, label = '新论文'): Promise<void> {
  await ingestInto(startProgress(label, workspaceId), workspaceId, sourceId);
}
