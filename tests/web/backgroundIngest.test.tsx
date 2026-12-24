// A paper goes on being taken apart (拆解) while the user reads another document. These tests follow what each
// import, each ingest event and each late answer does to the canvas that is open, to the document it belongs to,
// to the sidebar and to the progress panel.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/web/api/client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/web/api/client')>();
  const names = [
    'getLibrary', 'saveLibrary', 'listWorkspaces', 'getWorkspace', 'createWorkspace', 'renameWorkspace', 'deleteWorkspace', 'deleteFolder', 'getTrash', 'restoreFromTrash', 'emptyTrash', 'getBackups', 'saveSnapshot',
    'getPaperDictionary', 'listReadNext', 'addSourceIdentifier', 'uploadPdf', 'openPaper', 'ingest', 'citationCard',
  ];
  // the real pure helpers stay; only the network calls are replaced
  return { ...mod, api: { ...mod.api, ...Object.fromEntries(names.map((n) => [n, vi.fn()])) } };
});

import { api, ApiClientError } from '../../src/web/api/client';
import { PaperImportButton, ResumeIngestNotice } from '../../src/web/components/panels/PaperImport';
import { describeError, importByIdentifier, importPdf, openPaperAsWorkspace, openWorkspace, useIngestStore } from '../../src/web/components/panels/workbench';
import { pullOntoCanvas } from '../../src/web/components/panels/ReadNextBar';
import { citationFillsInFlight } from '../../src/web/components/shared/citations';
import { UnsavedChangesError, deleteDocument, openDocument, renameDocument } from '../../src/web/store/documents';
import { isIngestRunning, useIngestActivity } from '../../src/web/store/ingestActivity';
import { useKnowledgeStore } from '../../src/web/store/knowledgeStore';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox, createTermEntry, emptyPaperMeta } from '../../src/shared/factories';
import { findNode } from '../../src/shared/library';
import type { CanvasBox, FoldBox, IngestSseEvent, SourceDocument, WorkspaceSnapshot } from '../../src/shared/types';
import { makeSampleReadNext, makeSampleSnapshot } from '../helpers';
import { deferred, installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, libraryShape, type FakeLibraryServer } from '../helpers/fakeLibraryServer';

const mocked = api as unknown as Record<string, ReturnType<typeof vi.fn>>;
const canvas = () => useWorkspaceStore.getState();
const openId = () => canvas().snapshot?.workspace.id ?? null;
const lib = () => useLibraryStore.getState();
const panel = () => useIngestStore.getState();
const boxIds = () => canvas().snapshot!.boxes.map((b) => b.id);
const statusOf = (snapshot: WorkspaceSnapshot, id: string) => (snapshot.boxes.find((b) => b.id === id) as FoldBox | undefined)?.payload.status;
const titleInList = (id: string) => {
  const found = findNode(lib().nodes, id)?.node;
  return found?.kind === 'document' ? found.title : null;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

interface Run {
  workspaceId: string;
  sourceId: string;
  signal: AbortSignal;
  /** The server sends an event to the window that asked for this run. */
  send(event: IngestSseEvent): void;
  /** The stream ends. */
  end(): void;
}

let server: FakeLibraryServer;
/** Ingests asked for, in order. Their events are sent by hand. */
let runs: Run[];

const sourceOf = (workspaceId: string): SourceDocument => ({
  id: `src_${workspaceId}`,
  workspaceId,
  kind: 'arxiv',
  title: 'paper',
  fileName: null,
  mimeType: 'application/pdf',
  url: null,
  arxivId: null,
  doi: null,
  storagePath: null,
  pageCount: 4,
  createdAt: '2026-12-18T00:00:00.000Z',
});

/** The server imports a paper into a document: it stores the source and gives the document the paper's title. */
function serverImports(workspaceId: string, paperTitle: string) {
  const stored = server.snapshots.get(workspaceId)!;
  const source = sourceOf(workspaceId);
  stored.sources = [...stored.sources, source];
  stored.workspace = { ...stored.workspace, title: stored.workspace.titleSetByUser ? stored.workspace.title : paperTitle, paper: emptyPaperMeta(paperTitle) };
  return { source: structuredClone(source), workspace: structuredClone(stored.workspace), paragraphCount: 5, figureCount: 1, referenceCount: 2, pageCount: 4 };
}

const card = (workspaceId: string, id: string, status: 'pending' | 'ready' = 'pending'): FoldBox =>
  createBox({ type: 'fold', workspaceId, id, payload: { title: id, sourceId: `src_${workspaceId}`, status } });

/** The server writes cards of the run's document, then tells the window, as the pipeline does. */
function serverLaysOut(run: Run, cards: CanvasBox[]) {
  const stored = server.snapshots.get(run.workspaceId)!;
  stored.boxes = [...stored.boxes, ...structuredClone(cards)];
  run.send({ type: 'skeleton_ready', treeNodes: [], boxes: structuredClone(cards), edges: [] });
}
function serverFills(run: Run, id: string) {
  const stored = server.snapshots.get(run.workspaceId)!;
  const filled = card(run.workspaceId, id, 'ready');
  stored.boxes = stored.boxes.map((b) => (b.id === id ? filled : b));
  run.send({ type: 'card_written', boxId: id, writing: { status: 'ready' } });
}

/** a, F1[b, c], d: four empty documents. Ingests wait for the test; imports answer at once. */
function serve() {
  server = installFakeLibraryServer(api, {
    documents: ['a', 'b', 'c', 'd'].map((id) => ({ id, title: `文档 ${id}` })),
    layout: [doc('a'), folder('F1', '论文', [doc('b'), doc('c')]), doc('d')],
  });
  runs = [];
  mocked.ingest.mockImplementation((workspaceId: string, sourceId: string, onEvent: (e: IngestSseEvent) => void, signal: AbortSignal) => {
    const over = deferred<void>();
    signal.addEventListener('abort', () => over.reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })));
    runs.push({ workspaceId, sourceId, signal, send: onEvent, end: () => over.resolve() });
    return over.promise;
  });
  mocked.addSourceIdentifier.mockImplementation(async (workspaceId: string, body: { input: string }) => serverImports(workspaceId, `Paper ${body.input}`));
  mocked.uploadPdf.mockImplementation(async (workspaceId: string, file: File) => serverImports(workspaceId, `Paper in ${file.name}`));
  mocked.openPaper.mockImplementation(async (body: { input: string; parentFolderId?: string | null }) => {
    const made = server.addDocument({ id: `p_${body.input}`, title: body.input }, body.parentFolderId ?? null);
    const answer = serverImports(made.id, `Paper ${body.input}`);
    return { ...answer, snapshot: structuredClone(server.snapshots.get(made.id)!) };
  });
}

/** What the server does for an import or for opening a paper, to call from a test that makes it slow. */
const importsNow = () => mocked.addSourceIdentifier.getMockImplementation() as (id: string, body: { input: string }) => Promise<unknown>;
const opensNow = () => mocked.openPaper.getMockImplementation() as (body: { input: string; parentFolderId?: string | null }) => Promise<unknown>;

/** The list is read and one document is open. */
async function ready(open: string | null) {
  serve();
  await lib().load();
  if (open) await openDocument(open);
}

/** Starts an import by identifier and waits until its ingest has been asked for. Returns the import and its run. */
async function importing(input: string): Promise<{ done: Promise<unknown>; run: Run }> {
  const before = runs.length;
  const done = importByIdentifier(input).catch((e: unknown) => e);
  await vi.waitFor(() => expect(runs.length).toBe(before + 1));
  return { done, run: runs[before] };
}

beforeEach(() => {
  vi.clearAllMocks();
  runs = [];
  localStorage.clear();
  useSidebarPrefs.setState(SIDEBAR_DEFAULTS);
  lib().reset();
  configureWorkspaceStore({ save: (snapshot) => api.saveSnapshot(snapshot), saveDebounceMs: 10_000 });
  canvas().reset();
  useKnowledgeStore.getState().reset();
  useIngestActivity.setState({ running: {} });
  panel().dismiss();
  mocked.getPaperDictionary.mockResolvedValue({ items: [] });
  mocked.listReadNext.mockResolvedValue({ items: [] });
});

afterEach(async () => {
  // every run a test left going is over, so that none of them is still counted in the next test
  for (const run of runs) run.end();
  await tick();
});

describe('a paper being taken apart while the user reads another document', () => {
  it('the progress panel keeps going, and no card lands on the document that is open', async () => {
    await ready('a');
    const { run, done } = await importing('2205.14135');
    serverLaysOut(run, [card('a', 'f1'), card('a', 'f2')]);
    expect(boxIds()).toEqual(['f1', 'f2']);
    expect(panel()).toMatchObject({ active: true, workspaceId: 'a', total: 2, filled: 0 });

    await openDocument('d');
    serverFills(run, 'f1');
    expect(openId()).toBe('d');
    expect(boxIds()).toEqual([]);
    expect(canvas().saveStatus).toBe('idle'); // nothing changed on this document, so nothing is saved for it
    expect(panel()).toMatchObject({ active: true, workspaceId: 'a', total: 2, filled: 1, finished: false });
    expect(isIngestRunning('a')).toBe(true);

    run.send({ type: 'done', workspaceId: 'a' });
    run.end();
    await done;
    expect(panel()).toMatchObject({ active: true, finished: true, error: null });
    expect(isIngestRunning('a')).toBe(false);
    expect(server.snapshots.get('d')!.boxes).toEqual([]);
  });

  it('coming back shows what was made meanwhile, also a card whose event arrived while the document was still loading', async () => {
    await ready('a');
    const { run } = await importing('2205.14135');
    serverLaysOut(run, [card('a', 'f1'), card('a', 'f2')]);
    await openDocument('d');
    serverFills(run, 'f1'); // while d is on screen: only the server has it

    const read = vi.mocked(api.getWorkspace).getMockImplementation()!;
    const release = deferred<void>();
    vi.mocked(api.getWorkspace).mockImplementationOnce(async (id) => {
      const copy = await read(id); // the server reads the document now …
      await release.promise; // … and its answer is still on the way
      return copy;
    });
    const opening = openDocument('a');
    await vi.waitFor(() => expect(api.getWorkspace).toHaveBeenLastCalledWith('a'));
    serverFills(run, 'f2'); // written after the copy was taken
    release.resolve();
    await opening;

    expect(openId()).toBe('a');
    expect(statusOf(canvas().snapshot!, 'f1')).toBe('ready');
    expect(statusOf(canvas().snapshot!, 'f2')).toBe('ready');
    await canvas().flushSave(); // the canvas is saved whole: what it lacks is deleted on the server
    expect(statusOf(server.snapshots.get('a')!, 'f2')).toBe('ready');
  });

  it('a card the server made while the document being left was saved for the last time is not lost', async () => {
    await ready('a');
    const { run } = await importing('2205.14135');
    serverLaysOut(run, [card('a', 'f1'), card('a', 'f2')]);
    const save = mocked.saveSnapshot.getMockImplementation() as (sent: WorkspaceSnapshot) => Promise<unknown>;
    // Twice: the server fills a card and tells the window, and only then handles a save that was already on its way
    // and still has that card unfilled. A canvas is saved whole, so that save takes the card back.
    mocked.saveSnapshot
      .mockImplementationOnce((sent: WorkspaceSnapshot) => {
        serverFills(run, 'f1');
        return save(sent);
      })
      .mockImplementationOnce((sent: WorkspaceSnapshot) => {
        serverFills(run, 'f2');
        return save(sent);
      });
    await openDocument('d');
    expect(openId()).toBe('d');
    expect(statusOf(server.snapshots.get('a')!, 'f1')).toBe('ready');
    expect(statusOf(server.snapshots.get('a')!, 'f2')).toBe('ready');
  });

  it('once the document is open again, its cards arrive on the canvas as before', async () => {
    await ready('a');
    const { run } = await importing('2205.14135');
    serverLaysOut(run, [card('a', 'f1')]);
    await openDocument('d');
    await openDocument('a');
    serverFills(run, 'f1');
    expect(statusOf(canvas().snapshot!, 'f1')).toBe('ready');
  });

  it('a second ingest takes over the progress panel; the first still fills its own document', async () => {
    await ready('a');
    const first = await importing('1706.03762');
    serverLaysOut(first.run, [card('a', 'f1'), card('a', 'f2')]);
    await openDocument('b');
    const second = await importing('1810.04805');
    expect(second.run.workspaceId).toBe('b');
    expect(panel()).toMatchObject({ active: true, workspaceId: 'b', label: '1810.04805', total: 0, filled: 0 });
    serverLaysOut(second.run, [card('b', 'g1')]);

    serverFills(first.run, 'f1');
    first.run.send({ type: 'card_written', boxId: 'f2', writing: { status: 'error', errorMessage: 'timeout' } });
    first.run.send({ type: 'done', workspaceId: 'a' });
    first.run.end();
    await first.done;
    expect(panel()).toMatchObject({ workspaceId: 'b', total: 1, filled: 0, failed: 0, finished: false, error: null });
    expect(boxIds()).toEqual(['g1']);

    await openDocument('a');
    expect(statusOf(canvas().snapshot!, 'f1')).toBe('ready');
  });

  it("a run that fails in the background does not put its error on the panel of the paper that is shown", async () => {
    await ready('a');
    const first = await importing('1706.03762');
    await openDocument('b');
    await importing('1810.04805');
    first.run.send({ type: 'error', code: 'MODEL_ERROR', message: 'model down' });
    first.run.end();
    await first.done;
    expect(panel()).toMatchObject({ workspaceId: 'b', error: null, finished: false });
  });

  it('what arrives leaves the view where the reader has it, on its own canvas and on another', async () => {
    await ready('a');
    const { run } = await importing('2205.14135');
    serverLaysOut(run, [card('a', 'f1')]);
    expect(canvas().ui.goTo).toBeNull();
    await openDocument('d');
    serverLaysOut(run, [card('a', 'f2')]);
    expect(canvas().ui.goTo).toBeNull();
  });

  it("the progress panel shows the paper's title once the server knows it, in place of what was pasted", async () => {
    await ready('a');
    const { run } = await importing('2205.14135');
    expect(panel().label).toBe('2205.14135');
    run.send({ type: 'paper_meta', workspace: { ...server.snapshots.get('a')!.workspace, title: 'FlashAttention', paper: emptyPaperMeta('FlashAttention') } });
    expect(panel().label).toBe('FlashAttention');
    expect(canvas().snapshot!.workspace).toMatchObject({ id: 'a', title: 'FlashAttention' });
    expect(canvas().snapshot!.workspace.paper!.title).toBe('FlashAttention');
  });

  it("the paper's title reaches the sidebar for a document that is not open, and not the canvas of the one that is", async () => {
    await ready('a');
    const { run } = await importing('2205.14135');
    await openDocument('d');
    const titled = { ...server.snapshots.get('a')!.workspace, title: 'FlashAttention', paper: emptyPaperMeta('FlashAttention') };
    run.send({ type: 'paper_meta', workspace: titled });
    expect(titleInList('a')).toBe('FlashAttention');
    expect(canvas().snapshot!.workspace).toMatchObject({ id: 'd', title: '文档 d', paper: null });
    expect(titleInList('d')).toBe('文档 d');
    expect(canvas().saveStatus).toBe('idle');
  });

  it('terms found for another document are not put into the dictionary of the open one', async () => {
    await ready('a');
    const { run } = await importing('2205.14135');
    await openDocument('d');
    await vi.waitFor(() => expect(useKnowledgeStore.getState().status).toBe('ready'));
    run.send({ type: 'dictionary_ready', items: [{ entry: createTermEntry({ canonicalTerm: 'attention', intuitionZh: '注意力' }), link: null }] });
    expect(useKnowledgeStore.getState().paperItems).toEqual([]);

    await openDocument('a');
    await vi.waitFor(() => expect(useKnowledgeStore.getState().status).toBe('ready'));
    run.send({ type: 'dictionary_ready', items: [{ entry: createTermEntry({ canonicalTerm: 'attention', intuitionZh: '注意力' }), link: null }] });
    expect(useKnowledgeStore.getState().paperItems).toHaveLength(1);
  });
});

describe('a run that ends the way it should', () => {
  it('when the server says it is done, every step is ticked off and the panel says so', async () => {
    await ready('a');
    const { run, done } = await importing('2205.14135');
    serverLaysOut(run, [card('a', 'f1')]);
    expect(panel().steps).toEqual({ import: 'done', parse: 'done', skeleton: 'done', dictionary: 'running', fill: 'running', evidence: 'waiting', links: 'waiting' });
    run.send({ type: 'done', workspaceId: 'a' });
    expect(panel().steps).toEqual({ import: 'done', parse: 'done', skeleton: 'done', dictionary: 'done', fill: 'done', evidence: 'done', links: 'done' });
    expect(panel()).toMatchObject({ active: true, finished: true, error: null });
    run.end();
    await done;
    expect(panel()).toMatchObject({ active: true, finished: true, error: null });
  });

  it('a step that failed stays marked as failed when the server says it is done with the rest', async () => {
    await ready('a');
    const { run, done } = await importing('2205.14135');
    serverLaysOut(run, [card('a', 'f1')]);
    run.send({ type: 'error', code: 'MODEL_ERROR', message: 'upstream 500' });
    run.send({ type: 'done', workspaceId: 'a' });
    expect(panel().steps).toEqual({ import: 'done', parse: 'done', skeleton: 'done', dictionary: 'error', fill: 'error', evidence: 'done', links: 'done' });
    // a failed model call says why, under the advice
    expect(panel()).toMatchObject({ finished: true, error: '模型调用失败，请稍后重试，或在「设置」里换一个模型。\n原因：upstream 500' });
    run.end();
    await done;
  });
});

describe('a run that does not end the way it should', () => {
  it('when taking the paper apart cannot even be asked for, the panel says why and marks the step that was running', async () => {
    await ready('a');
    mocked.ingest.mockImplementationOnce(() => Promise.reject(Object.assign(new Error('no model'), { code: 'NO_MODEL_CONFIGURED' })));
    await importByIdentifier('2205.14135'); // the paper itself is in: nothing is thrown
    expect(panel()).toMatchObject({
      active: true,
      workspaceId: 'a',
      finished: true,
      error: '还没有可用的模型。先装好并登录 Claude Code 或 Codex，或在「设置」里连接 OpenRouter、填写 API Key。',
    });
    expect(panel().steps).toEqual({ import: 'done', parse: 'done', skeleton: 'error', dictionary: 'waiting', fill: 'waiting', evidence: 'waiting', links: 'waiting' });
    expect(isIngestRunning('a')).toBe(false);
    expect(canvas().snapshot!.sources.map((x) => x.id)).toEqual(['src_a']); // ready for "开始拆解"
  });

  it('a stream that just ends, without the server saying it is done, leaves a panel that can be closed', async () => {
    await ready('a');
    const { run, done } = await importing('2205.14135');
    serverLaysOut(run, [card('a', 'f1')]);
    expect(panel()).toMatchObject({ active: true, finished: false, error: null });
    run.end(); // the connection is gone
    await done;
    expect(panel()).toMatchObject({ active: true, finished: true, error: null });
    expect(panel().steps.skeleton).toBe('done'); // the steps stay as far as they got
    expect(panel().steps.fill).toBe('running');
    expect(isIngestRunning('a')).toBe(false);
  });
});

describe('deleting a document whose paper is being taken apart', () => {
  it('stops the run in this window, closes its progress panel and reports nothing', async () => {
    await ready('a');
    const { run, done } = await importing('2205.14135');
    serverLaysOut(run, [card('a', 'f1')]);
    expect(panel().active).toBe(true);

    await deleteDocument('a');
    await done;
    expect(run.signal.aborted).toBe(true);
    expect(isIngestRunning('a')).toBe(false);
    expect(panel()).toMatchObject({ active: false, error: null });
    expect(server.snapshots.has('a')).toBe(false);
    expect(openId()).toBe('b'); // the next one in the list
    expect(lib().error).toBeNull();
  });

  it('leaves the panel alone when it shows another paper', async () => {
    await ready('a');
    const first = await importing('1706.03762');
    await openDocument('b');
    await importing('1810.04805');
    await deleteDocument('a');
    await first.done;
    expect(first.run.signal.aborted).toBe(true);
    expect(panel()).toMatchObject({ active: true, workspaceId: 'b', finished: false, error: null });
  });
});

describe('deleting a document while its paper is still being fetched', () => {
  it.each([
    ['the server refuses the import, the document being gone', () => Promise.reject(new ApiClientError(404, 'NOT_FOUND', 'Workspace a not found'))],
    ['the server had finished the import a moment before', () => Promise.resolve({ source: sourceOf('a'), workspace: { id: 'a', title: 'Paper', paper: emptyPaperMeta('Paper') } })],
  ])('%s: the answer is dropped, nothing is taken apart, nothing is reported', async (_name, answers) => {
    await ready('a');
    const fetched = deferred<void>();
    mocked.addSourceIdentifier.mockImplementationOnce(async () => {
      await fetched.promise;
      return answers();
    });
    const imported = importByIdentifier('2205.14135');
    await vi.waitFor(() => expect(mocked.addSourceIdentifier).toHaveBeenCalled());
    expect(isIngestRunning('a')).toBe(true); // from the start: the sidebar says so before it deletes the document

    await deleteDocument('a');
    expect(panel().active).toBe(false);
    fetched.resolve();
    await expect(imported).resolves.toBeUndefined();
    expect(panel()).toMatchObject({ active: false, error: null });
    expect(runs).toEqual([]);
    expect(isIngestRunning('a')).toBe(false);
    expect(openId()).toBe('b');
    expect(canvas().snapshot!.sources).toEqual([]);
    expect(lib().error).toBeNull();
  });
});

describe('importing', () => {
  it('an identifier into a document that already has a paper: the new document is made in the same folder and shown', async () => {
    serve();
    server.snapshots.get('c')!.boxes = [createBox({ type: 'note', workspaceId: 'c' })];
    await lib().load();
    await openDocument('c');
    const { run } = await importing('1706.03762');
    expect(mocked.openPaper).toHaveBeenCalledWith({ input: '1706.03762', parentFolderId: 'F1' });
    expect(mocked.addSourceIdentifier).not.toHaveBeenCalled();
    expect(openId()).toBe('p_1706.03762');
    expect(run).toMatchObject({ workspaceId: 'p_1706.03762', sourceId: 'src_p_1706.03762' });
    expect(run.signal).toBeInstanceOf(AbortSignal);
    expect(panel()).toMatchObject({ active: true, workspaceId: 'p_1706.03762' });
    await lib().settled();
    expect(libraryShape(lib().nodes)).toBe('a,F1[b,c,p_1706.03762],d');
    expect(titleInList('p_1706.03762')).toBe('Paper 1706.03762');
  });

  it('an identifier with no document open: a new document on the top level', async () => {
    await ready(null);
    const { run } = await importing('1706.03762');
    expect(mocked.openPaper).toHaveBeenCalledWith({ input: '1706.03762', parentFolderId: null });
    expect(openId()).toBe('p_1706.03762');
    expect(run.workspaceId).toBe('p_1706.03762');
  });

  it('an identifier into an empty document: the paper goes into it, with its source, title and paper', async () => {
    await ready('c');
    const { run } = await importing('1706.03762');
    expect(mocked.addSourceIdentifier).toHaveBeenCalledWith('c', { input: '1706.03762' });
    expect(mocked.openPaper).not.toHaveBeenCalled();
    expect(run).toMatchObject({ workspaceId: 'c', sourceId: 'src_c' });
    // the server takes the paper apart starting from its own copy, so the canvas was saved before it was asked to
    expect(mocked.saveSnapshot).toHaveBeenCalledTimes(1);
    expect(mocked.saveSnapshot.mock.invocationCallOrder[0]).toBeLessThan(mocked.ingest.mock.invocationCallOrder[0]);
    expect(server.snapshots.get('c')!.workspace.title).toBe('Paper 1706.03762');
    expect(canvas().snapshot!.sources.map((s) => s.id)).toEqual(['src_c']);
    expect(canvas().snapshot!.workspace).toMatchObject({ title: 'Paper 1706.03762', paper: { title: 'Paper 1706.03762' } });
    expect(titleInList('c')).toBe('Paper 1706.03762');
  });

  it('a PDF with no document open makes a document first, named after the file', async () => {
    await ready(null);
    const file = new File(['%PDF'], 'attention.pdf', { type: 'application/pdf' });
    const done = importPdf(file).catch((e: unknown) => e);
    await vi.waitFor(() => expect(runs.length).toBe(1));
    expect(mocked.createWorkspace).toHaveBeenCalledWith('attention', null);
    const id = openId()!;
    expect(mocked.uploadPdf).toHaveBeenCalledWith(id, file);
    expect(runs[0]).toMatchObject({ workspaceId: id, sourceId: `src_${id}` });
    expect(canvas().snapshot!.workspace.title).toBe('Paper in attention.pdf');
    expect(libraryShape(lib().nodes)).toBe(`a,F1[b,c],d,${id}`);
    runs[0].end();
    await done;
  });

  it('a PDF into a document that already has a paper makes the new document next to it', async () => {
    serve();
    server.snapshots.get('c')!.boxes = [createBox({ type: 'note', workspaceId: 'c' })];
    await lib().load();
    await openDocument('c');
    void importPdf(new File(['%PDF'], 'bert.pdf', { type: 'application/pdf' })).catch(() => undefined);
    await vi.waitFor(() => expect(runs.length).toBe(1));
    expect(mocked.createWorkspace).toHaveBeenCalledWith('bert', 'F1');
    expect(libraryShape(lib().nodes)).toBe(`a,F1[b,c,${openId()}],d`);
    expect(server.snapshots.get('c')!.sources).toEqual([]); // nothing was put into the document that was open
  });

  it('a paper imported while another is still on its way into the open, still empty document gets a document of its own', async () => {
    await ready('c');
    const fetched = deferred<void>();
    const imports = importsNow();
    mocked.addSourceIdentifier.mockImplementationOnce(async (id: string, body: { input: string }) => {
      await fetched.promise;
      return imports(id, body);
    });
    void importByIdentifier('1706.03762').catch(() => undefined);
    await vi.waitFor(() => expect(mocked.addSourceIdentifier).toHaveBeenCalledTimes(1));

    const file = new File(['%PDF'], 'bert.pdf', { type: 'application/pdf' });
    void importPdf(file).catch(() => undefined);
    await vi.waitFor(() => expect(mocked.uploadPdf).toHaveBeenCalled());
    expect(mocked.createWorkspace).toHaveBeenCalledWith('bert', 'F1');
    const second = openId()!;
    expect(second).not.toBe('c');
    expect(mocked.uploadPdf).toHaveBeenCalledWith(second, file);

    fetched.resolve();
    await vi.waitFor(() => expect(runs.length).toBe(2));
    expect(runs.map((r) => r.workspaceId).sort()).toEqual([second, 'c'].sort());
    expect(server.snapshots.get('c')!.sources.map((d) => d.id)).toEqual(['src_c']);
    expect(server.snapshots.get(second)!.sources.map((d) => d.id)).toEqual([`src_${second}`]);
  });

  it('the answer to an import that arrives after the user left the document goes to that document', async () => {
    await ready('a');
    const answer = deferred<void>();
    const imports = importsNow();
    mocked.addSourceIdentifier.mockImplementationOnce(async (id: string, body: { input: string }) => {
      await answer.promise; // the PDF is still being fetched
      return imports(id, body);
    });
    void importByIdentifier('2205.14135').catch(() => undefined);
    await vi.waitFor(() => expect(mocked.addSourceIdentifier).toHaveBeenCalled());
    await openDocument('d');
    canvas().addBox(createBox({ type: 'note', workspaceId: 'd', id: 'n_d' })); // the user goes on working in d
    answer.resolve();
    await vi.waitFor(() => expect(runs.length).toBe(1));

    expect(runs[0]).toMatchObject({ workspaceId: 'a', sourceId: 'src_a' }); // taken apart in the background
    expect(canvas().snapshot!.workspace).toMatchObject({ id: 'd', title: '文档 d', paper: null });
    expect(canvas().snapshot!.sources).toEqual([]);
    expect(boxIds()).toEqual(['n_d']);
    // and d is not saved because of it: its own autosave is still to come
    expect(canvas().saveStatus).toBe('pending');
    expect(mocked.saveSnapshot).not.toHaveBeenCalled();
    expect(titleInList('a')).toBe('Paper 2205.14135');
    expect(titleInList('d')).toBe('文档 d');
  });

  it('a paper that finished importing while its document was being reopened is on its canvas', async () => {
    await ready('a');
    const answer = deferred<void>();
    const imports = importsNow();
    mocked.addSourceIdentifier.mockImplementationOnce(async (id: string, body: { input: string }) => {
      await answer.promise;
      return imports(id, body);
    });
    void importByIdentifier('2205.14135').catch(() => undefined);
    await vi.waitFor(() => expect(mocked.addSourceIdentifier).toHaveBeenCalled());
    await openDocument('d');

    const read = vi.mocked(api.getWorkspace).getMockImplementation()!;
    const release = deferred<void>();
    vi.mocked(api.getWorkspace).mockImplementationOnce(async (id) => {
      const copy = await read(id); // taken before the import is finished
      await release.promise;
      return copy;
    });
    const opening = openDocument('a');
    await vi.waitFor(() => expect(api.getWorkspace).toHaveBeenLastCalledWith('a'));
    answer.resolve();
    await vi.waitFor(() => expect(runs.length).toBe(1));
    release.resolve();
    await opening;

    expect(canvas().snapshot!.sources.map((s) => s.id)).toEqual(['src_a']);
    expect(canvas().snapshot!.workspace).toMatchObject({ id: 'a', title: 'Paper 2205.14135', paper: { title: 'Paper 2205.14135' } });
    await canvas().flushSave(); // the canvas's copy of the document's name and paper is what the server keeps
    expect(server.snapshots.get('a')!.workspace).toMatchObject({ title: 'Paper 2205.14135', paper: { title: 'Paper 2205.14135' } });
  });

  it("a name the user gave the document is kept when the paper's title arrives", async () => {
    await ready('a');
    const answer = deferred<void>();
    mocked.addSourceIdentifier.mockImplementationOnce(async (id: string) => {
      await answer.promise;
      const res = serverImports(id, 'FlashAttention');
      // the server had read the document a moment before the rename reached it, and answers with the paper's title
      return { ...res, workspace: { ...res.workspace, title: 'FlashAttention' } };
    });
    void importByIdentifier('2205.14135').catch(() => undefined);
    await vi.waitFor(() => expect(mocked.addSourceIdentifier).toHaveBeenCalled());
    await renameDocument('a', '精读 FlashAttention');
    answer.resolve();
    await vi.waitFor(() => expect(runs.length).toBe(1));
    expect(canvas().snapshot!.workspace).toMatchObject({ title: '精读 FlashAttention', titleSetByUser: true, paper: { title: 'FlashAttention' } });
    expect(titleInList('a')).toBe('精读 FlashAttention');
  });

  it('when the open document cannot be saved: says why in the progress panel and makes nothing', async () => {
    serve();
    server.snapshots.get('c')!.boxes = [createBox({ type: 'note', workspaceId: 'c' })];
    await lib().load();
    await openDocument('c');
    mocked.saveSnapshot.mockRejectedValue(new Error('disk full'));
    canvas().addBox(createBox({ type: 'note', workspaceId: 'c' }));
    const failure = await importByIdentifier('1706.03762').catch((e: unknown) => e);
    expect((failure as Error).message).toContain('「文档 c」有改动没能保存');
    expect(panel().error).toContain('「文档 c」有改动没能保存');
    expect(mocked.openPaper).not.toHaveBeenCalled();
    expect(runs).toEqual([]);
    expect(openId()).toBe('c');
  });

  it('a paper asked for earlier does not take the progress panel back from one started after it', async () => {
    await ready('b');
    const fetched = deferred<void>();
    const opens = opensNow();
    mocked.openPaper.mockImplementationOnce(async (body: { input: string }) => {
      await fetched.promise;
      return opens(body);
    });
    const earlier = openPaperAsWorkspace('1706.03762', { label: 'Attention' }).catch((e: unknown) => e);
    await vi.waitFor(() => expect(mocked.openPaper).toHaveBeenCalled());
    const later = await importing('1810.04805'); // into b, which is empty
    expect(panel()).toMatchObject({ workspaceId: 'b', label: '1810.04805' });

    fetched.resolve();
    await vi.waitFor(() => expect(runs.length).toBe(2));
    expect(runs[1]).toMatchObject({ workspaceId: 'p_1706.03762' }); // it is taken apart all the same
    expect(panel()).toMatchObject({ workspaceId: 'b', label: '1810.04805' });
    serverLaysOut(runs[1], [card('p_1706.03762', 'h1')]);
    expect(panel().total).toBe(0);
    serverLaysOut(later.run, [card('b', 'g1')]);
    expect(panel().total).toBe(1);
    runs[1].end();
    await earlier;
    expect(panel()).toMatchObject({ workspaceId: 'b', finished: false });
  });

  it('a paper that arrives after the user opened another document is listed and taken apart, not shown', async () => {
    await ready('c');
    const fetched = deferred<void>();
    const opens = opensNow();
    mocked.openPaper.mockImplementationOnce(async (body: { input: string }) => {
      await fetched.promise;
      return opens(body);
    });
    void openPaperAsWorkspace('1706.03762', { label: 'Attention' }).catch(() => undefined);
    await vi.waitFor(() => expect(mocked.openPaper).toHaveBeenCalledWith({ input: '1706.03762', parentFolderId: 'F1' }));
    await openDocument('a'); // did not wait
    fetched.resolve();
    await vi.waitFor(() => expect(runs.length).toBe(1));
    expect(openId()).toBe('a');
    expect(runs[0].workspaceId).toBe('p_1706.03762');
    expect(panel()).toMatchObject({ active: true, workspaceId: 'p_1706.03762' });
    await lib().settled();
    expect(libraryShape(lib().nodes)).toBe('a,F1[b,c,p_1706.03762],d');
  });

  it('passes on the read-next item the paper was opened from', async () => {
    await ready('c');
    void openPaperAsWorkspace('1604.06174', { fromReadNextItemId: 'rn_1', label: 'Training deep nets' }).catch(() => undefined);
    await vi.waitFor(() => expect(runs.length).toBe(1));
    expect(mocked.openPaper).toHaveBeenCalledWith({ input: '1604.06174', fromReadNextItemId: 'rn_1', parentFolderId: 'F1' });
  });
});

describe('answers that arrive after the user moved to another document', () => {
  const item = () => ({ ...makeSampleReadNext(), workspaceId: 'a', anchor: null });
  const COMPARISON = '两篇都用重算换内存。';

  /** The server fills the card a request names and stores it, as it does whenever a request names one. */
  function serverFillsCitation(workspaceId: string, body: { boxId?: string }) {
    const stored = server.snapshots.get(workspaceId)!;
    const target = stored.boxes.find((b) => b.id === body.boxId);
    if (!target || target.type !== 'citation') throw new Error(`CitationCardBox ${body.boxId} not found`);
    const box: CanvasBox = { ...target, payload: { ...target.payload, comparisonWithCurrentZh: COMPARISON, status: 'ready' } };
    stored.boxes = stored.boxes.map((b) => (b.id === box.id ? box : b));
    return { payload: structuredClone(box.payload), box: structuredClone(box) };
  }
  const asked = () => mocked.citationCard.mock.calls[0] as [string, { boxId: string; readNextItemId?: string; referenceIndex?: number }];

  it('a citation card pulled from the read-next list stays off the other document and is on its own when the user comes back', async () => {
    await ready('a');
    const answer = deferred<void>();
    mocked.citationCard.mockImplementationOnce(async (workspaceId: string, body: { boxId?: string }) => {
      await answer.promise;
      return serverFillsCitation(workspaceId, body);
    });
    const pulling = pullOntoCanvas(item());
    await vi.waitFor(() => expect(mocked.citationCard).toHaveBeenCalled());
    // the card is on the canvas at once, waiting; the request names it, and the saved copy of a has it already
    const [workspaceId, body] = asked();
    expect(workspaceId).toBe('a');
    expect(body).toEqual({ boxId: boxIds()[0], readNextItemId: item().id, referenceIndex: 2 });
    expect(canvas().snapshot!.boxes).toHaveLength(1);
    expect(canvas().snapshot!.boxes[0]).toMatchObject({ type: 'citation', payload: { status: 'pending', referenceIndex: 2, paper: { meta: { title: item().label } } } });
    expect(server.snapshots.get('a')!.boxes.map((b) => b.id)).toEqual([body.boxId]);

    await openDocument('d');
    answer.resolve();
    await pulling;
    expect(openId()).toBe('d');
    expect(boxIds()).toEqual([]);
    expect(canvas().saveStatus).toBe('idle');
    expect(canvas().ui.selectedBoxIds).toEqual([]);

    await openDocument('a');
    expect(canvas().snapshot!.boxes).toHaveLength(1);
    expect(canvas().snapshot!.boxes[0]).toMatchObject({ id: body.boxId, type: 'citation', payload: { status: 'ready', comparisonWithCurrentZh: COMPARISON } });
  });

  it('with the user still on the document, the pulled card is filled where it was put, selected and flown to', async () => {
    await ready('a');
    mocked.citationCard.mockImplementationOnce(async (workspaceId: string, body: { boxId?: string }) => serverFillsCitation(workspaceId, body));
    await pullOntoCanvas(item());
    expect(canvas().snapshot!.boxes).toHaveLength(1);
    const card = canvas().snapshot!.boxes[0];
    expect(card).toMatchObject({ type: 'citation', payload: { status: 'ready', comparisonWithCurrentZh: COMPARISON } });
    expect(canvas().ui.selectedBoxIds).toEqual([card.id]);
    expect(canvas().ui.goTo).toMatchObject({ kind: 'box', id: card.id });
    expect(citationFillsInFlight.has(card.id)).toBe(false);
  });

  it('a pulled card whose answer failed after the user left is not left waiting for good: on return it can be asked for again', async () => {
    await ready('a');
    const answer = deferred<never>();
    mocked.citationCard.mockImplementationOnce(() => answer.promise);
    const pulling = pullOntoCanvas(item()).catch((e: unknown) => e);
    await vi.waitFor(() => expect(mocked.citationCard).toHaveBeenCalled());
    const id = boxIds()[0];
    expect(citationFillsInFlight.has(id)).toBe(true);

    await openDocument('d');
    answer.reject(new Error('模型没有响应'));
    expect(await pulling).toBeInstanceOf(Error);
    expect(boxIds()).toEqual([]); // nothing of it on d
    expect(canvas().saveStatus).toBe('idle');

    await openDocument('a');
    // the saved copy still says it is waiting, but no request of this window is: the card offers 生成对比 (openedCitation.test)
    expect(canvas().snapshot!.boxes[0]).toMatchObject({ id, payload: { status: 'pending' } });
    expect(citationFillsInFlight.has(id)).toBe(false);
  });
});

describe('leaving a document that cannot be saved, by a path other than the sidebar', () => {
  it('openWorkspace refuses with the reason in words for the user, and the document stays', async () => {
    await ready('a');
    mocked.saveSnapshot.mockRejectedValue(new Error('disk full'));
    canvas().addBox(createBox({ type: 'note', workspaceId: 'a' }));
    const refusal = await openWorkspace('d').catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(UnsavedChangesError);
    expect(describeError(refusal)).toBe('「文档 a」有改动没能保存，所以没有切换。等它保存成功后再试；也可以在左边的文档列表里点要去的文档，然后选择放弃改动。');
    expect(openId()).toBe('a');
    expect(canvas().snapshot!.boxes).toHaveLength(1);
  });

  it('openWorkspace opens the document when nothing stands in the way', async () => {
    await ready('a');
    await openWorkspace('d');
    expect(openId()).toBe('d');
    await tick();
    expect(mocked.getPaperDictionary).toHaveBeenLastCalledWith('d');
  });
});

describe('the import popover', () => {
  const openPopover = () => fireEvent.click(screen.getByRole('button', { name: /导入论文/ }));
  const field = () => screen.getByRole('textbox', { name: 'arXiv 链接、编号或 DOI' });
  const submit = (input: string) => {
    fireEvent.change(field(), { target: { value: input } });
    fireEvent.click(screen.getByRole('button', { name: '导入' }));
  };

  it('is free again as soon as the paper is in, so a second paper can be started while the first is being taken apart', async () => {
    await ready('a');
    render(<PaperImportButton />);
    openPopover();
    submit('1706.03762');
    await waitFor(() => expect(runs.length).toBe(1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入论文' })).not.toBeInTheDocument());

    openPopover();
    expect(field()).toBeEnabled();
    expect(field()).toHaveValue('');
    submit('1810.04805');
    await waitFor(() => expect(runs.length).toBe(2));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入论文' })).not.toBeInTheDocument());
    expect(runs.map((r) => r.workspaceId)).toEqual(['a', 'p_1810.04805']); // one document per paper
    expect(isIngestRunning('a')).toBe(true);
    expect(isIngestRunning('p_1810.04805')).toBe(true);
    expect(panel()).toMatchObject({ workspaceId: 'p_1810.04805', label: '1810.04805' });
  });

  it('fetches one paper at a time: a PDF dropped on it while a paper is being fetched is not started', async () => {
    await ready('a');
    const fetched = deferred<void>();
    const imports = importsNow();
    mocked.addSourceIdentifier.mockImplementationOnce(async (id: string, body: { input: string }) => {
      await fetched.promise;
      return imports(id, body);
    });
    render(<PaperImportButton />);
    openPopover();
    submit('1706.03762');
    await waitFor(() => expect(mocked.addSourceIdentifier).toHaveBeenCalled());
    expect(field()).toBeDisabled();
    const zone = screen.getByRole('button', { name: '选择或拖入 PDF' });
    expect(zone).toHaveAttribute('aria-disabled', 'true');
    fireEvent.drop(zone, { dataTransfer: { files: [new File(['%PDF'], 'bert.pdf', { type: 'application/pdf' })] } });
    await act(tick);
    expect(mocked.createWorkspace).not.toHaveBeenCalled();
    expect(mocked.uploadPdf).not.toHaveBeenCalled();
    expect(panel()).toMatchObject({ label: '1706.03762', error: null });

    await act(async () => {
      fetched.resolve();
      await tick();
    });
    await waitFor(() => expect(runs.length).toBe(1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入论文' })).not.toBeInTheDocument());
  });

  it('while a paper is being fetched, the PDF zone does not open the file chooser: the file would not be taken', async () => {
    await ready('a');
    const chooser = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    try {
      const fetched = deferred<void>();
      const imports = importsNow();
      mocked.addSourceIdentifier.mockImplementationOnce(async (id: string, body: { input: string }) => {
        await fetched.promise;
        return imports(id, body);
      });
      render(<PaperImportButton />);
      openPopover();
      const zone = () => screen.getByRole('button', { name: '选择或拖入 PDF' });
      fireEvent.click(zone());
      fireEvent.keyDown(zone(), { key: 'Enter' });
      fireEvent.keyDown(zone(), { key: ' ' });
      fireEvent.keyDown(zone(), { key: 'a' }); // any other key is not a press
      expect(chooser).toHaveBeenCalledTimes(3);

      submit('1706.03762');
      await waitFor(() => expect(mocked.addSourceIdentifier).toHaveBeenCalled());
      fireEvent.click(zone());
      fireEvent.keyDown(zone(), { key: 'Enter' });
      fireEvent.keyDown(zone(), { key: ' ' });
      expect(chooser).toHaveBeenCalledTimes(3);

      await act(async () => {
        fetched.resolve();
        await tick();
      });
      await waitFor(() => expect(runs.length).toBe(1));
    } finally {
      chooser.mockRestore();
    }
  });

  it.each([
    ['dropped on the zone', (file: File) => fireEvent.drop(screen.getByRole('button', { name: '选择或拖入 PDF' }), { dataTransfer: { files: [file] } })],
    ['chosen in the file chooser', (file: File) => fireEvent.change(screen.getByLabelText('上传 PDF'), { target: { files: [file] } })],
  ])('a PDF %s: the popover closes as soon as the paper is in, while it is still being taken apart', async (_how, give) => {
    await ready('a');
    render(<PaperImportButton />);
    openPopover();
    give(new File(['%PDF'], 'bert.pdf', { type: 'application/pdf' }));
    await waitFor(() => expect(runs.length).toBe(1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入论文' })).not.toBeInTheDocument());
    expect(mocked.uploadPdf).toHaveBeenCalledTimes(1);
    expect(isIngestRunning('a')).toBe(true);
    openPopover();
    expect(field()).toBeEnabled(); // free for the next paper
  });

  it('is free again when the document was deleted while its paper was being fetched', async () => {
    await ready('a');
    const fetched = deferred<void>();
    const imports = importsNow();
    mocked.addSourceIdentifier.mockImplementationOnce(async (id: string, body: { input: string }) => {
      await fetched.promise;
      return imports(id, body);
    });
    render(<PaperImportButton />);
    openPopover();
    submit('1706.03762');
    await waitFor(() => expect(mocked.addSourceIdentifier).toHaveBeenCalled());
    expect(field()).toBeDisabled();
    await act(() => deleteDocument('a'));
    await act(async () => {
      fetched.resolve();
      await tick();
    });
    expect(runs).toEqual([]); // nothing is taken apart for a document that is gone
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入论文' })).not.toBeInTheDocument());
    openPopover();
    expect(field()).toBeEnabled();
    expect(field()).toHaveValue('');
    expect(screen.queryByText(/已经删除|失败/)).not.toBeInTheDocument();
  });

  it('stays open with the reason when the import fails, and can be used again', async () => {
    await ready('a');
    mocked.addSourceIdentifier.mockRejectedValueOnce(new ApiClientError(400, 'INVALID_IDENTIFIER', 'bad'));
    render(<PaperImportButton />);
    openPopover();
    submit('hello');
    expect(await screen.findByText(/没认出这个标识/)).toBeInTheDocument();
    expect(field()).toBeEnabled();
    expect(field()).toHaveValue('hello');
    submit('1706.03762');
    await waitFor(() => expect(runs.length).toBe(1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入论文' })).not.toBeInTheDocument());
    openPopover();
    expect(screen.queryByText(/没认出这个标识/)).not.toBeInTheDocument(); // the reason belonged to the try before
  });

  it('a paper that finishes while the popover is open for the next one does not close it or empty what was typed', async () => {
    await ready('a');
    render(<PaperImportButton />);
    openPopover();
    submit('1706.03762');
    await waitFor(() => expect(runs.length).toBe(1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入论文' })).not.toBeInTheDocument());
    openPopover();
    fireEvent.change(field(), { target: { value: '1810' } });
    await act(async () => {
      runs[0].send({ type: 'done', workspaceId: 'a' });
      runs[0].end();
      await tick();
    });
    expect(panel().finished).toBe(true);
    expect(field()).toHaveValue('1810');
    expect(field()).toBeEnabled();
  });
});

describe('the notice that a paper was not taken apart completely', () => {
  /** Document a has a paper with one card filled and one still waiting, and nothing is running for it. */
  async function halfDone() {
    serve();
    const stored = server.snapshots.get('a')!;
    stored.sources = [sourceOf('a')];
    stored.boxes = [card('a', 'f1', 'ready'), card('a', 'f2')];
    await lib().load();
    await openDocument('a');
  }
  const notice = () => screen.queryByRole('status', { name: '论文还没有拆解完' });

  it('offers to go on for a document that nothing is running for, and is gone while its paper is being taken apart', async () => {
    await halfDone();
    render(<ResumeIngestNotice />);
    expect(notice()).toHaveTextContent('还有 1 张卡片等待生成');
    fireEvent.click(screen.getByRole('button', { name: '继续拆解' }));
    await waitFor(() => expect(runs.length).toBe(1));
    expect(runs[0]).toMatchObject({ workspaceId: 'a', sourceId: 'src_a' });
    await waitFor(() => expect(notice()).not.toBeInTheDocument());
  });

  it('stays away while the run goes on, also when the progress panel shows another paper by now', async () => {
    await halfDone();
    render(<ResumeIngestNotice />);
    fireEvent.click(screen.getByRole('button', { name: '继续拆解' }));
    await waitFor(() => expect(runs.length).toBe(1));
    await act(() => openDocument('b'));
    await act(async () => void (await importing('1810.04805'))); // the panel is this paper's now
    expect(panel().workspaceId).toBe('b');
    await act(() => openDocument('a'));
    expect(openId()).toBe('a');
    expect(notice()).not.toBeInTheDocument();

    await act(async () => {
      runs[0].end(); // the run of a is over, and the second card was not made
      await tick();
    });
    expect(notice()).toHaveTextContent('还有 1 张卡片等待生成');
  });
});
