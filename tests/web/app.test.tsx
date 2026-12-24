// The whole window: the document sidebar on the left, the canvas with its tools in the middle, the argument tree of
// the open document on the right.
// Only the HTTP client is replaced; stores and components are real.
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';

vi.mock('../../src/web/api/client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/web/api/client')>();
  const names = [
    'getLibrary', 'saveLibrary', 'listWorkspaces', 'getWorkspace', 'createWorkspace', 'renameWorkspace', 'deleteWorkspace', 'deleteFolder', 'saveSnapshot',
    'uploadPdf', 'addSourceIdentifier', 'openPaper', 'ingest', 'getPaperDictionary', 'listReadNext', 'updateReadNext', 'deleteReadNext', 'citationCard',
    'exportHtml', 'exportPdf', 'modelStatus', 'exchangeOpenRouter', 'getGlobalDictionary',
    'getTrash', 'restoreFromTrash', 'emptyTrash', 'getBackups', 'backUpNow', 'restoreBackup',
  ];
  // the real pure helpers (URL builders) stay; only the network calls are replaced
  return { ...mod, api: { ...mod.api, ...Object.fromEntries(names.map((n) => [n, vi.fn()])) } };
});

// The PDF drawer is drawn but no PDF is read: the page stays loading.
vi.mock('../../src/web/components/pdf/pdfLoader', () => ({
  loadPdfjs: vi.fn(() => new Promise(() => {})),
  loadPdfDocument: vi.fn(() => new Promise(() => {})),
  renderTextLayer: vi.fn(),
  clearPdfCache: vi.fn(),
}));

import { api } from '../../src/web/api/client';
import { App } from '../../src/web/App';
import { useIngestStore } from '../../src/web/components/panels/workbench';
import { openDocument } from '../../src/web/store/documents';
import { useIngestActivity } from '../../src/web/store/ingestActivity';
import { useKnowledgeStore } from '../../src/web/store/knowledgeStore';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { useSidebarUi } from '../../src/web/store/sidebarUi';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox, emptyPaperMeta } from '../../src/shared/factories';
import type { LibraryLayoutNode, SourceDocument, Viewport, WorkspaceSnapshot } from '../../src/shared/types';
import { makeSampleReadNext, makeSampleSnapshot, SAMPLE_IDS } from '../helpers';
import { deferred, installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, type FakeDocument, type FakeLibraryServer } from '../helpers/fakeLibraryServer';
import { installFakeLayout, type FakeLayout } from '../helpers/fakeLayout';
import { setWindowSize } from '../helpers/windowSize';
import { POPOVER_TOP } from '../../src/web/utils/chromeLayout';

const mocked = api as unknown as Record<string, ReturnType<typeof vi.fn>>;
const canvas = () => useWorkspaceStore.getState();
const openId = () => canvas().snapshot?.workspace.id ?? null;
const boxIds = () => canvas().snapshot!.boxes.map((b) => b.id);
const view = () => canvas().snapshot!.workspace.view;
const prefs = () => useSidebarPrefs.getState();
const sidebar = () => screen.getByRole('complementary', { name: '文档侧栏' });
const querySidebar = () => screen.queryByRole('complementary', { name: '文档侧栏' });
const treeSidebar = () => screen.getByRole('complementary', { name: '论证脉络侧栏' });
const queryTreeSidebar = () => screen.queryByRole('complementary', { name: '论证脉络侧栏' });
const main = () => screen.getByRole('main');
const row = (name: string) => within(sidebar()).getByRole('treeitem', { name });
const toolbar = () => within(main()).getByRole('toolbar', { name: '工作台导航' });
/** The buttons of the bar over the canvas, by the name a screen reader gives them; without the page one is on, which
 * stands between them while there is one (workbench.test.tsx). */
const tools = () =>
  within(toolbar())
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label') ?? b.textContent!)
    .filter((name) => !/^第 \d+ 页/.test(name));
const offlineNotice = () => within(main()).queryByText(/连不上本地服务/);
/** The tools while a document is open, in their order: 导入论文 keeps its words, the rest are icons. The settings are
 * not one of them: they are for the whole app, at the foot of the documents sidebar (or, with that hidden, at the start
 * of the bar). */
/** The tools of the open document, and last the button of the chat, which is hidden in these tests (beforeEach). */
const TOOLS = ['导入论文', '连线', '筛选', '全局搜索（⌘K）', '本篇词典', '关系图谱', '导出', '展开问 AI'];
const tick = (ms = 0) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));

let server: FakeLibraryServer;

const DOCUMENTS: FakeDocument[] = [
  { id: 'a', title: 'Attention' },
  { id: 'b', title: 'BERT' },
  { id: 'c', title: 'Longformer' },
];
/** Attention, Transformer 系列[BERT], Longformer. Longformer is the one changed last. */
const LAYOUT: LibraryLayoutNode[] = [doc('a'), folder('F1', 'Transformer 系列', [doc('b')]), doc('c')];

function serve(documents: FakeDocument[] = DOCUMENTS, layout: LibraryLayoutNode[] = LAYOUT) {
  server = installFakeLibraryServer(api, { documents, layout });
}

/** The three documents and a fourth with a whole paper in it, which was open last time. */
function serveWithPaper() {
  const paper = makeSampleSnapshot();
  serve([...DOCUMENTS, { id: paper.workspace.id, title: paper.workspace.title }], [...LAYOUT, doc(paper.workspace.id)]);
  server.snapshots.set(paper.workspace.id, paper);
  prefs().setLastDocumentId(paper.workspace.id);
  return paper;
}

/** A note on a document of the server. */
const withNote = (id: string) => void server.snapshots.get(id)!.boxes.push(createBox({ type: 'note', workspaceId: id, id: `note_${id}` }));

/** Twenty cards on it, one under the other, and where its window was left (at x −380 they are in the middle of it). */
function withCards(id: string, viewport: Viewport) {
  const stored = server.snapshots.get(id)!;
  stored.boxes = Array.from({ length: 20 }, (_, i) => createBox({ type: 'fold', workspaceId: id, payload: { title: `Card ${i}`, status: 'ready' } }));
  stored.workspace.views.read.viewport = viewport;
}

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
  stored.workspace = { ...stored.workspace, title: paperTitle, paper: emptyPaperMeta(paperTitle) };
  return { source: structuredClone(source), workspace: structuredClone(stored.workspace), paragraphCount: 5, figureCount: 1, referenceCount: 2, pageCount: 4 };
}

/** Render the app and wait until it has opened a document. */
async function start() {
  const user = userEvent.setup();
  render(<App />);
  await waitFor(() => expect(openId()).not.toBeNull());
  return user;
}

/** One document, which is then deleted from the sidebar: nothing is open and nothing is left. */
async function deleteTheOnlyDocument() {
  serve([{ id: 'a', title: 'Attention' }], [doc('a')]);
  const user = await start();
  act(() => row('Attention').focus());
  await user.keyboard('{Delete}');
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }));
  await waitFor(() => expect(openId()).toBeNull());
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  window.innerWidth = 1440;
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS, chatOpen: false });
  useSidebarUi.setState({ renamingId: null, closedTreeNodeIds: [], selectedTreeNodeId: null });
  useLibraryStore.getState().reset();
  configureWorkspaceStore({ save: (snapshot) => api.saveSnapshot(snapshot), saveDebounceMs: 10_000 });
  canvas().reset();
  useKnowledgeStore.getState().reset();
  useIngestActivity.setState({ running: {} });
  useIngestStore.setState({ active: false, error: null, finished: false });
  mocked.getPaperDictionary.mockResolvedValue({ items: [] });
  mocked.listReadNext.mockResolvedValue({ items: [] });
  mocked.ingest.mockResolvedValue(undefined);
});

describe('starting', () => {
  it('lists the documents in the sidebar and opens the one that was open last time', async () => {
    serve();
    prefs().setLastDocumentId('b');
    await start();
    expect(openId()).toBe('b');
    expect(within(sidebar()).getAllByRole('treeitem').map((r) => r.getAttribute('aria-label'))).toEqual(['Attention', 'Transformer 系列', 'BERT', 'Longformer']);
    expect(row('BERT')).toHaveAttribute('aria-current', 'page');
    expect(main()).toBeInTheDocument();
  });

  it('shows the open paper with its tools, its dictionary and its own read-next list', async () => {
    const paper = serveWithPaper();
    mocked.listReadNext.mockResolvedValue({ items: [makeSampleReadNext()] });
    await start();
    expect(openId()).toBe(paper.workspace.id);
    expect(api.getWorkspace).toHaveBeenCalledWith(paper.workspace.id);
    expect(api.getPaperDictionary).toHaveBeenCalledWith(paper.workspace.id);
    expect(await within(main()).findByRole('button', { name: /待读引用论文 1/ })).toBeInTheDocument();
    expect(within(treeSidebar()).getByRole('navigation', { name: '论证脉络树' })).toBeInTheDocument();
    expect(within(main()).getByRole('radiogroup', { name: '视图' })).toBeInTheDocument();
    expect(tools()).toEqual(TOOLS);
    expect(row(paper.workspace.title)).toHaveAttribute('aria-current', 'page');
  });

  it('keeps the folders as they were left, also the one around the open document', async () => {
    serve();
    useSidebarPrefs.setState({ collapsedFolderIds: ['F1'], lastDocumentId: 'b' }); // BERT is inside Transformer 系列
    await start();
    expect(openId()).toBe('b');
    expect(row('Transformer 系列')).toHaveAttribute('aria-expanded', 'false');
    expect(row('Transformer 系列')).toHaveAttribute('data-holds-open', 'true');
    expect(within(sidebar()).queryByRole('treeitem', { name: 'BERT' })).not.toBeInTheDocument();
    expect(prefs().collapsedFolderIds).toEqual(['F1']);
  });

  it('the old dropdown at the top left is gone', async () => {
    serve();
    await start();
    expect(screen.queryByRole('button', { name: /当前论文/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('menu', { name: '切换论文' })).not.toBeInTheDocument();
    expect(api.listWorkspaces).not.toHaveBeenCalled(); // the list comes from the library now
  });

  it('with nothing stored yet: makes a first document and shows it', async () => {
    serve([], []);
    await start();
    expect(row('我的第一篇论文')).toHaveAttribute('aria-current', 'page');
    expect(server.snapshots.size).toBe(1);
  });

  it('started twice at once (React does that in development): still one first document', async () => {
    serve([], []);
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await waitFor(() => expect(openId()).not.toBeNull());
    await tick(20);
    expect(api.createWorkspace).toHaveBeenCalledTimes(1);
    expect(within(sidebar()).getAllByRole('treeitem').map((r) => r.getAttribute('aria-label'))).toEqual(['我的第一篇论文']);
  });

  it('while the list is still being read, the canvas area does not say that there are no documents', async () => {
    serve();
    const list = deferred<{ library: ReturnType<FakeLibraryServer['library']> }>();
    mocked.getLibrary.mockImplementationOnce(() => list.promise);
    render(<App />);
    try {
      await tick(20);
      expect(within(main()).queryByText(/还没有文档/)).not.toBeInTheDocument();
      expect(within(main()).queryByText(/选一份文档打开/)).not.toBeInTheDocument();
      expect(within(main()).queryByRole('button', { name: '新建文档' })).not.toBeInTheDocument();
      expect(within(toolbar()).queryAllByRole('button')).toEqual([]); // nor is there anything to press yet
    } finally {
      await act(async () => list.resolve({ library: server.library() })); // also when a check above fails: the start must end
    }
    await waitFor(() => expect(openId()).toBe('c'));
  });
});

describe('switching documents', () => {
  it('a click in the sidebar loads that document onto the canvas, with its own dictionary and read-next list', async () => {
    serve();
    prefs().setLastDocumentId('a');
    const user = await start();
    await user.click(row('Longformer'));
    await waitFor(() => expect(openId()).toBe('c'));
    expect(api.getWorkspace).toHaveBeenLastCalledWith('c');
    expect(canvas().snapshot!.workspace.title).toBe('Longformer');
    expect(prefs().lastDocumentId).toBe('c');
    expect(api.getPaperDictionary).toHaveBeenLastCalledWith('c');
    expect(api.listReadNext).toHaveBeenLastCalledWith('c');
  });
});

describe('leaving', () => {
  it('when the page goes away, what one is still writing in a note is saved as well', async () => {
    serve([DOCUMENTS[0]], [doc('a')]);
    withNote('a');
    await start();
    const words = await waitFor(() => {
      const found = document.querySelector('[data-note-content]');
      expect(found).not.toBeNull();
      return found!;
    });
    fireEvent.doubleClick(words);
    fireEvent.change(screen.getByRole('textbox', { name: '编辑笔记' }), { target: { value: '写到一半' } });
    act(() => void window.dispatchEvent(new Event('pagehide')));
    await waitFor(() => expect(server.snapshots.get('a')!.boxes[0].payload).toMatchObject({ markdownContent: '写到一半' }));
  });
});

describe('switching documents: where the canvas is looking', () => {
  const shown = () => document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform;

  it('each document comes up where it was left, not where the document before it was scrolled to', async () => {
    serve();
    withCards('a', { x: -380, y: -900, zoom: 1 });
    withCards('c', { x: -380, y: -300, zoom: 1 });
    prefs().setLastDocumentId('a');
    const user = await start();
    await waitFor(() => expect(shown()).toBe('translate(-373.5px, -900px) scale(1)'));

    await user.click(row('Longformer'));
    await waitFor(() => expect(shown()).toBe('translate(-373.5px, -300px) scale(1)'));
    expect(openId()).toBe('c');

    await user.click(row('Attention'));
    await waitFor(() => expect(shown()).toBe('translate(-373.5px, -900px) scale(1)'));
    expect(openId()).toBe('a');
  });

  it('also when the document shown before it has nothing on it yet (a new one)', async () => {
    serve();
    withCards('c', { x: -380, y: -300, zoom: 1 });
    prefs().setLastDocumentId('b'); // BERT: nothing on it
    const user = await start();
    await user.click(row('Longformer'));
    await waitFor(() => expect(shown()).toBe('translate(-373.5px, -300px) scale(1)'));
    expect(openId()).toBe('c');
  });
});

/** The sample paper's cards and argument tree, as the document `id`. */
function sampleDocument(id: string, title: string): WorkspaceSnapshot {
  const s = makeSampleSnapshot();
  return {
    ...s,
    workspace: { ...s.workspace, id, title },
    boxes: s.boxes.map((b) => ({ ...b, workspaceId: id })),
    treeNodes: s.treeNodes.map((n) => ({ ...n, workspaceId: id })),
    edges: s.edges.map((e) => ({ ...e, workspaceId: id })),
    sources: [],
  };
}

describe('the argument tree of the open document', () => {
  const documents = () => within(sidebar()).getByRole('tree', { name: '文档列表' });
  it('is in a sidebar of its own, the second on the left, between the documents and the canvas; they have none of it', async () => {
    serveWithPaper();
    await start();
    expect(within(treeSidebar()).getByRole('navigation', { name: '论证脉络树' })).toBeInTheDocument();
    expect(sidebar().compareDocumentPosition(treeSidebar()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(treeSidebar().compareDocumentPosition(main()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(sidebar()).queryByRole('navigation', { name: '论证脉络树' })).not.toBeInTheDocument();
    expect(within(main()).queryByRole('navigation', { name: '论证脉络树' })).not.toBeInTheDocument();
    expect(within(main()).queryByRole('tree', { name: '论证脉络' })).not.toBeInTheDocument();
    expect(within(main()).queryByRole('button', { name: /论证脉络/ })).not.toBeInTheDocument(); // shown: no button for it
  });

  it('leaves all of the documents sidebar to the documents', async () => {
    serveWithPaper();
    await start();
    expect(documents().style.maxHeight).toBe('');
    expect(documents().style.flexGrow).toBe('1');
  });

  it('a document with no tree yet: the sidebar says where one comes from', async () => {
    serve();
    await start();
    expect(within(treeSidebar()).queryByRole('tree', { name: '论证脉络' })).not.toBeInTheDocument();
    expect(within(treeSidebar()).getByText(/^导入论文后，这里是它的论证脉络/)).toBeInTheDocument();
  });

  it('hidden, it comes back from the start of the toolbar, where it was; either way the keyboard is left on the button that undoes it', async () => {
    serveWithPaper();
    const user = await start();
    await user.click(within(treeSidebar()).getByRole('button', { name: '收起论证脉络' }));
    expect(queryTreeSidebar()).not.toBeInTheDocument();
    expect(prefs().treeSidebarOpen).toBe(false);
    const expand = within(toolbar()).getByRole('button', { name: '展开论证脉络' });
    expect(expand).toHaveFocus();
    expect(expand.textContent).toBe(''); // an icon button, like the tools beside it
    expect(tools()).toEqual(['展开论证脉络', ...TOOLS]); // first: next to where the sidebar comes back
    await user.click(expand);
    expect(prefs().treeSidebarOpen).toBe(true);
    expect(within(treeSidebar()).getByRole('button', { name: '收起论证脉络' })).toHaveFocus();
    expect(within(toolbar()).queryByRole('button', { name: '展开论证脉络' })).not.toBeInTheDocument();
  });

  describe('while the tree view is looked at, which is the same once more', () => {
    const look = (view: string) => fireEvent.click(screen.getByRole('radio', { name: view }));
    const expand = () => within(toolbar()).getByRole('button', { name: '展开论证脉络' });

    it('it goes away by itself, and is back in the other views', async () => {
      serveWithPaper();
      await start();
      expect(treeSidebar()).toBeInTheDocument();
      look('树状图');
      expect(queryTreeSidebar()).not.toBeInTheDocument();
      expect(expand()).not.toHaveFocus(); // nobody asked to hide it
      look('嵌套框');
      expect(treeSidebar()).toBeInTheDocument();
      look('树状图');
      look('通读');
      expect(treeSidebar()).toBeInTheDocument();
      expect(prefs().treeSidebarOpen).toBe(true);
    });

    it('one can have it there too, until one looks at something else; that changes nothing for the other views', async () => {
      useSidebarPrefs.setState({ treeSidebarOpen: false });
      serveWithPaper();
      const user = await start();
      look('树状图');
      await user.click(expand());
      expect(within(treeSidebar()).getByRole('button', { name: '收起论证脉络' })).toHaveFocus();
      look('嵌套框');
      expect(queryTreeSidebar()).not.toBeInTheDocument();
      look('树状图');
      expect(queryTreeSidebar()).not.toBeInTheDocument();
      await user.click(expand());
      await user.click(within(treeSidebar()).getByRole('button', { name: '收起论证脉络' }));
      expect(queryTreeSidebar()).not.toBeInTheDocument();
      expect(expand()).toHaveFocus();
      expect(prefs().treeSidebarOpen).toBe(false);
    });

    it('a paper that was left in the tree comes up without it', async () => {
      serve();
      const left = sampleDocument('a', 'Attention');
      server.snapshots.set('a', { ...left, workspace: { ...left.workspace, view: 'tree' } });
      prefs().setLastDocumentId('a');
      await start();
      expect(queryTreeSidebar()).not.toBeInTheDocument();
    });

    it('with only one section on the canvas it stays: it has the others, and the way back to all of them', async () => {
      serveWithPaper();
      const user = await start();
      act(() => canvas().setBranch(SAMPLE_IDS.stageMethod));
      look('树状图');
      await user.click(within(treeSidebar()).getByRole('button', { name: '看全部' }));
      expect(canvas().ui.branchId).toBeNull();
      expect(treeSidebar()).toBeInTheDocument();
    });

    it('in a window too narrow for both sidebars the documents make room for it there as well', async () => {
      setWindowSize(756, 900);
      serveWithPaper();
      const user = await start();
      look('树状图');
      await user.click(expand());
      expect(treeSidebar()).toBeInTheDocument();
      expect(querySidebar()).not.toBeInTheDocument();
      expect(prefs().open).toBe(true); // it gave way, it was not hidden
    });
  });

  it('in a window too narrow for both sidebars it gives way to its button, and the two take turns', async () => {
    setWindowSize(756, 900); // half a 1512 screen: beside both sidebars the canvas area would be 356
    serveWithPaper();
    const user = await start();
    expect(queryTreeSidebar()).not.toBeInTheDocument();
    expect(sidebar()).toBeInTheDocument();
    expect(tools()).toEqual(['展开论证脉络', ...TOOLS]);
    expect(prefs().treeSidebarOpen).toBe(true); // it gave way, it was not hidden: it comes back with the room

    await user.click(within(toolbar()).getByRole('button', { name: '展开论证脉络' }));
    expect(treeSidebar()).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: '文档侧栏' })).not.toBeInTheDocument(); // the documents made room
    expect(prefs().open).toBe(true); // they gave way, and come back with the room
    expect(within(treeSidebar()).getByRole('button', { name: '收起论证脉络' })).toHaveFocus();

    await user.click(within(toolbar()).getByRole('button', { name: /^展开侧栏/ }));
    expect(sidebar()).toBeInTheDocument();
    expect(queryTreeSidebar()).not.toBeInTheDocument();
    expect(within(sidebar()).getByRole('button', { name: '收起侧栏' })).toHaveFocus();

    setWindowSize(1100, 900);
    expect(treeSidebar()).toBeInTheDocument();
    expect(sidebar()).toBeInTheDocument();
  });

  it('hiding the documents there brings the tree out, and the keyboard is left on what brings them back', async () => {
    setWindowSize(756, 900);
    serveWithPaper();
    const user = await start();
    await user.click(within(sidebar()).getByRole('button', { name: '收起侧栏' }));
    expect(treeSidebar()).toBeInTheDocument();
    expect(within(toolbar()).getByRole('button', { name: /^展开侧栏/ })).toHaveFocus();
  });

  it('focus that is somewhere else is left alone when it comes or goes', async () => {
    serveWithPaper();
    await start();
    const search = within(toolbar()).getByRole('button', { name: '全局搜索（⌘K）' });
    act(() => search.focus());
    act(() => prefs().setTreeSidebarOpen(false));
    expect(search).toHaveFocus();
    act(() => prefs().setTreeSidebarOpen(true));
    expect(search).toHaveFocus();
  });

  it('comes up hidden when it was left hidden', async () => {
    useSidebarPrefs.setState({ treeSidebarOpen: false });
    serveWithPaper();
    await start();
    expect(queryTreeSidebar()).not.toBeInTheDocument();
    expect(within(toolbar()).getByRole('button', { name: '展开论证脉络' })).toBeInTheDocument();
  });

  it('shows the tree of the document that is open', async () => {
    serve();
    server.snapshots.set('a', sampleDocument('a', 'Attention'));
    prefs().setLastDocumentId('a');
    const user = await start();
    expect(within(treeSidebar()).getByRole('treeitem', { name: /Tiling 与重计算/ })).toBeInTheDocument();
    await user.click(row('Longformer'));
    await waitFor(() => expect(openId()).toBe('c'));
    expect(within(treeSidebar()).queryByRole('treeitem', { name: /Tiling 与重计算/ })).not.toBeInTheDocument();
  });

  it('switching documents does not carry the picked section over, nor that only its branch was looked at', async () => {
    serve();
    server.snapshots.set('a', sampleDocument('a', 'Attention'));
    server.snapshots.set('b', sampleDocument('b', 'BERT'));
    prefs().setLastDocumentId('a');
    const user = await start();
    await user.click(within(treeSidebar()).getByRole('treeitem', { name: /方法架构与推导/ }));
    await user.click(within(treeSidebar()).getByRole('button', { name: '只看' }));
    expect(canvas().ui.branchId).toBe(SAMPLE_IDS.stageMethod);

    await user.click(row('BERT'));
    await waitFor(() => expect(openId()).toBe('b'));
    // BERT is a copy of the same paper, so its tree has the very same nodes: still none of them is picked
    expect(within(treeSidebar()).getByRole('treeitem', { name: /方法架构与推导/ })).toHaveAttribute('aria-selected', 'false');
    expect(within(treeSidebar()).queryByRole('button', { name: '只看' })).not.toBeInTheDocument();
    expect(canvas().ui.branchId).toBeNull();
  });

  it('the drawers open beside it, not over it: all of them are in the canvas area, which ends where it starts', async () => {
    serveWithPaper();
    const user = await start();
    await user.click(within(toolbar()).getByRole('button', { name: '本篇词典' }));
    act(() => canvas().openPdfPreview('src_attention', 1));
    expect(main()).toContainElement(screen.getByRole('complementary', { name: '本篇词典' }));
    expect(main()).toContainElement(screen.getByRole('dialog', { name: '原文 PDF 第 1 页' }));
    expect(screen.getByRole('dialog', { name: '原文 PDF 第 1 页' })).toHaveStyle({ position: 'absolute', right: '16px' });
    expect(main().previousElementSibling).toBe(treeSidebar());
  });

  it('with no document open there is none, and no button for one', async () => {
    await deleteTheOnlyDocument();
    expect(queryTreeSidebar()).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: '论证脉络树' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '展开论证脉络' })).not.toBeInTheDocument();
    act(() => prefs().setTreeSidebarOpen(false));
    expect(screen.queryByRole('button', { name: '展开论证脉络' })).not.toBeInTheDocument();
  });
});

describe('hiding the sidebar', () => {
  it('收起侧栏 takes it away and leaves a button that names the open document; the button brings it back', async () => {
    serve();
    prefs().setLastDocumentId('b');
    const user = await start();
    expect(screen.queryByRole('button', { name: /展开侧栏/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '收起侧栏' }));
    expect(querySidebar()).not.toBeInTheDocument();
    const expand = screen.getByRole('button', { name: '展开侧栏（当前文档：BERT）' });
    expect(expand).toHaveTextContent(/^BERT$/); // just opened: nothing to say about saving yet
    expect(tools()[0]).toBe('展开侧栏（当前文档：BERT）'); // the first thing in the bar
    await user.click(expand);
    expect(sidebar()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /展开侧栏/ })).not.toBeInTheDocument();
    expect(prefs().open).toBe(true);
  });

  it('the button that stands in for the sidebar also says whether the document is saved', async () => {
    serve();
    useSidebarPrefs.setState({ open: false, lastDocumentId: 'a' });
    await start();
    const expand = screen.getByRole('button', { name: '展开侧栏（当前文档：Attention）' });

    act(() => canvas().addBox(createBox({ type: 'note', workspaceId: 'a', id: 'n1' })));
    expect(expand).toHaveTextContent(/^Attention未保存$/);
    await act(async () => canvas().flushSave());
    expect(expand).toHaveTextContent(/^Attention已保存$/);
    expect(within(expand).getByText('已保存').style.color).toBe('var(--sk-ink3)');

    mocked.saveSnapshot.mockRejectedValueOnce(new Error('disk full'));
    act(() => canvas().addBox(createBox({ type: 'note', workspaceId: 'a', id: 'n2' })));
    await act(async () => canvas().flushSave());
    expect(expand).toHaveTextContent(/^Attention保存失败$/);
    expect(within(expand).getByText('保存失败').style.color).toBe('var(--sk-danger)');
  });

  it('the keyboard is not dropped: focus goes to the button that undoes what the last one did', async () => {
    serve();
    prefs().setLastDocumentId('b');
    const user = await start();
    act(() => screen.getByRole('button', { name: '收起侧栏' }).focus());
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: '展开侧栏（当前文档：BERT）' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: '收起侧栏' })).toHaveFocus();
  });

  it('focus that is somewhere else is left alone when the sidebar comes or goes', async () => {
    serve();
    await start();
    const search = within(toolbar()).getByRole('button', { name: '全局搜索（⌘K）' });
    act(() => search.focus());
    act(() => prefs().setOpen(false));
    expect(search).toHaveFocus();
    act(() => prefs().setOpen(true));
    expect(search).toHaveFocus();
  });

  it('the document name gives way before the tools: 103 at 863, only the icon under 856 (the sidebars and the chat hidden)', async () => {
    serve();
    useSidebarPrefs.setState({ open: false, treeSidebarOpen: false, lastDocumentId: 'b' });
    await start();
    const expand = () => screen.getByRole('button', { name: '展开侧栏（当前文档：BERT）' });
    expect(expand()).toHaveAttribute('title', '展开侧栏（当前文档：BERT）'); // the name in full, also when it is cut

    // the canvas area is the window: 831 for the row; 610 of it for the page counter and the tools, a gap of 12, and 53
    // each for the buttons that bring the argument tree and the chat back
    setWindowSize(863, 700);
    expect(expand().style.maxWidth).toBe('103px');
    expect(expand()).toHaveTextContent(/^BERT$/);

    setWindowSize(856, 700);
    expect(expand().style.maxWidth).toBe('96px');

    setWindowSize(855, 700);
    expect(expand()).toHaveTextContent(/^$/);
    expect(expand()).toHaveAttribute('title', '展开侧栏（当前文档：BERT）');
    // the tools stay as they are; model settings comes along with the sidebar's button
    expect(tools()).toEqual(['展开侧栏（当前文档：BERT）', '设置', '展开论证脉络', ...TOOLS]);
  });

  it('with only the icon left, a failed save still says so beside it', async () => {
    serve();
    useSidebarPrefs.setState({ open: false, lastDocumentId: 'b' });
    await start();
    setWindowSize(880, 700);
    const expand = () => screen.getByRole('button', { name: '展开侧栏（当前文档：BERT）' });

    act(() => canvas().addBox(createBox({ type: 'note', workspaceId: 'b', id: 'n1' })));
    expect(expand()).toHaveTextContent(/^$/); // 未保存 comes and goes with every change: not here
    mocked.saveSnapshot.mockRejectedValueOnce(new Error('disk full'));
    await act(async () => canvas().flushSave());
    expect(expand()).toHaveTextContent(/^保存失败$/);
    expect(within(expand()).getByText('保存失败').style.color).toBe('var(--sk-danger)');
  });

  it('stays hidden the next time when it was hidden', async () => {
    serve();
    useSidebarPrefs.setState({ open: false, lastDocumentId: 'a' });
    await start();
    expect(querySidebar()).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开侧栏（当前文档：Attention）' })).toBeInTheDocument();
  });
});

describe('model settings: for the whole app, so at the foot of the documents sidebar, as in Obsidian', () => {
  beforeEach(() => void mocked.modelStatus.mockRejectedValue(new Error('HTTP 503')));
  const settingsDialog = () => screen.queryByRole('dialog', { name: '设置' });

  it('is not among the tools for the document: a gear after the list of documents opens it', async () => {
    serve();
    const user = await start();
    expect(within(toolbar()).queryByRole('button', { name: '设置' })).not.toBeInTheDocument();
    const gear = within(sidebar()).getByRole('button', { name: '设置' });
    const list = within(sidebar()).getByRole('tree', { name: '文档列表' });
    expect(list.compareDocumentPosition(gear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(gear);
    expect(settingsDialog()).toBeInTheDocument();
  });

  it('with the sidebar hidden it is on the top row, right after the button that brings the sidebar back', async () => {
    serve();
    useSidebarPrefs.setState({ open: false, lastDocumentId: 'a' });
    const user = await start();
    expect(tools()).toEqual(['展开侧栏（当前文档：Attention）', '设置', ...TOOLS]);
    const gear = within(toolbar()).getByRole('button', { name: '设置' });
    expect(gear).toHaveAttribute('title', '设置（⌘,）');
    await user.click(gear);
    expect(settingsDialog()).toBeInTheDocument();
  });

  it('⌘, opens it, as in other Mac apps, and Ctrl+, where there is no ⌘; also from the sidebar or a name being typed', async () => {
    serve();
    const user = await start();
    await user.keyboard('{Meta>},{/Meta}');
    expect(settingsDialog()).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(settingsDialog()).not.toBeInTheDocument();

    act(() => row('BERT').focus());
    await user.keyboard('{Control>},{/Control}');
    expect(settingsDialog()).toBeInTheDocument();
    await user.keyboard('{Escape}');

    act(() => row('BERT').focus());
    await user.keyboard('{F2}');
    expect(screen.getByRole('textbox', { name: '名称' })).toHaveFocus();
    await user.keyboard('{Meta>},{/Meta}');
    expect(settingsDialog()).toBeInTheDocument();
  });

  it('a comma alone, or with ⌥ or ⇧ as well, does not open it', async () => {
    serve();
    await start();
    fireEvent.keyDown(window, { key: ',' });
    fireEvent.keyDown(window, { key: ',', metaKey: true, altKey: true });
    fireEvent.keyDown(window, { key: ',', metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: ',', ctrlKey: true, altKey: true });
    expect(settingsDialog()).not.toBeInTheDocument();
  });

  it('⌘, leaves another open dialog alone instead of opening over it', async () => {
    serve();
    await start();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const search = screen.getByRole('dialog', { name: '全局搜索' });
    const pressed = createEvent.keyDown(window, { key: ',', metaKey: true });
    fireEvent(window, pressed);
    expect(settingsDialog()).not.toBeInTheDocument();
    expect(search).toBeInTheDocument();
    expect(pressed.defaultPrevented).toBe(true); // nor does the browser open its own settings: the key does nothing
  });

  it('⌘, leaves alone what is opened large over the canvas as well', async () => {
    serveWithPaper();
    await start();
    act(() => canvas().openBox(SAMPLE_IDS.figure));
    expect(screen.getByRole('dialog', { name: 'Figure 1' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: ',', metaKey: true });
    expect(settingsDialog()).not.toBeInTheDocument();
  });

  it('⌘, is kept from the browser when it opens the settings: the browser would open its own', async () => {
    serve();
    await start();
    const pressed = createEvent.keyDown(window, { key: ',', metaKey: true });
    fireEvent(window, pressed);
    expect(settingsDialog()).toBeInTheDocument();
    expect(pressed.defaultPrevented).toBe(true);
  });
});

describe('with no document left', () => {
  it('says so where the canvas was, and offers to make one', async () => {
    const user = await deleteTheOnlyDocument();
    expect(within(main()).getByText('还没有文档。')).toBeInTheDocument();
    await user.click(within(main()).getByRole('button', { name: '新建文档' }));
    await waitFor(() => expect(openId()).not.toBeNull());
    expect(server.snapshots.size).toBe(1);
    expect(within(main()).queryByText('还没有文档。')).not.toBeInTheDocument();
    // named right away, like a document made from the sidebar
    expect(await screen.findByRole('textbox', { name: '名称' })).toHaveValue('未命名文档');
  });

  it('导入论文 is offered, and 设置 at the foot of the sidebar; the tools that need a document are not', async () => {
    serve([{ id: 'a', title: 'Attention' }], [doc('a')]);
    const user = await start();
    expect(tools()).toEqual(TOOLS);
    expect(within(main()).getByRole('region', { name: '读后拓展清单' })).toBeInTheDocument();

    act(() => row('Attention').focus());
    await user.keyboard('{Delete}');
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(openId()).toBeNull());

    expect(tools()).toEqual(['导入论文']);
    for (const tool of within(toolbar()).getAllByRole('button')) expect(tool).toBeEnabled();
    expect(within(sidebar()).getByRole('button', { name: '设置' })).toBeEnabled();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: '论证脉络树' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '读后拓展清单' })).not.toBeInTheDocument();
  });

  it('设置 opens also now, from its gear or with ⌘,', async () => {
    const user = await deleteTheOnlyDocument();
    mocked.modelStatus.mockRejectedValue(new Error('HTTP 503'));
    await user.click(within(sidebar()).getByRole('button', { name: '设置' }));
    expect(await screen.findByRole('dialog', { name: '设置' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument();
    await user.keyboard('{Meta>},{/Meta}');
    expect(screen.getByRole('dialog', { name: '设置' })).toBeInTheDocument();
  });

  it('the same with the sidebar hidden: the button to make one is still there', async () => {
    const user = await deleteTheOnlyDocument();
    await user.click(screen.getByRole('button', { name: '收起侧栏' }));
    expect(tools()).toEqual(['展开侧栏', '设置', '导入论文']);
    await user.click(within(main()).getByRole('button', { name: '新建文档' }));
    await waitFor(() => expect(openId()).not.toBeNull());
    const expand = screen.getByRole('button', { name: '展开侧栏（当前文档：未命名文档）' });
    // bringing the sidebar back later does not drop the user into a name field nobody asked for
    await user.click(expand);
    expect(row('未命名文档')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('textbox', { name: '名称' })).not.toBeInTheDocument();
  });

  it('a paper imported now gets a document of its own, and the progress shows while there is still nothing open', async () => {
    const user = await deleteTheOnlyDocument();
    const fetched = deferred<void>();
    mocked.openPaper.mockImplementation(async (body: { input: string; parentFolderId?: string | null }) => {
      await fetched.promise;
      const made = server.addDocument({ id: 'p', title: body.input }, body.parentFolderId ?? null);
      return { ...serverImports(made.id, 'FlashAttention'), snapshot: structuredClone(server.snapshots.get(made.id)!) };
    });

    await user.click(within(toolbar()).getByRole('button', { name: '导入论文' }));
    await user.type(screen.getByRole('textbox', { name: 'arXiv 链接、编号或 DOI' }), '2205.14135{Enter}');
    expect(await within(main()).findByRole('status', { name: '论文拆解进度' })).toHaveTextContent('正在拆解论文 · 2205.14135');
    expect(api.openPaper).toHaveBeenCalledWith({ input: '2205.14135', parentFolderId: null });
    expect(openId()).toBeNull();

    await act(async () => fetched.resolve());
    await waitFor(() => expect(openId()).toBe('p'));
    expect(await within(sidebar()).findByRole('treeitem', { name: 'FlashAttention' })).toHaveAttribute('aria-current', 'page');
    await waitFor(() => expect(api.ingest).toHaveBeenCalledWith('p', 'src_p', expect.any(Function), expect.any(AbortSignal)));
    expect(within(main()).getByRole('status', { name: '论文拆解进度' })).toBeInTheDocument();
  });

  it('a PDF dropped on the window now gets a new document, named after the file until its title is known', async () => {
    await deleteTheOnlyDocument();
    mocked.uploadPdf.mockImplementation(async (workspaceId: string) => serverImports(workspaceId, 'FlashAttention'));
    const file = new File(['%PDF-1.7'], 'flash attention.pdf', { type: 'application/pdf' });
    fireEvent.drop(document.body, { dataTransfer: { files: [file], types: ['Files'] } });
    await waitFor(() => expect(api.uploadPdf).toHaveBeenCalled());
    expect(api.createWorkspace).toHaveBeenCalledWith('flash attention', null);
    expect(api.uploadPdf).toHaveBeenCalledWith(openId(), file);
    expect(openId()).not.toBeNull();
    expect(await within(sidebar()).findByRole('treeitem', { name: 'FlashAttention' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('when the backend cannot be reached', () => {
  it('still shows a local canvas that says it will not be saved, and the sidebar says why and offers to try again', async () => {
    serve();
    mocked.getLibrary.mockRejectedValue(new Error('Failed to fetch'));
    render(<App />);
    await waitFor(() => expect(canvas().snapshot?.workspace.title).toBe('本地草稿（未保存）'));
    expect(within(main()).getByText('连不上本地服务，当前画布不会保存：Failed to fetch')).toBeInTheDocument();
    // at the left of the bottom row, in orange: the shared Notice
    const note = within(main()).getByText(/^连不上本地服务/).closest<HTMLElement>('[role=status]')!;
    expect([note.style.background, note.style.color]).toEqual(['var(--sk-orange-surface)', 'var(--sk-orange-text)']);
    expect([note.style.padding, note.style.borderRadius]).toEqual(['10px 12px', 'var(--sk-radius-input)']);
    const alert = within(sidebar()).getByRole('alert');
    expect(alert).toHaveTextContent('读不到文档列表');
    expect([alert.style.padding, alert.style.borderRadius]).toEqual(['10px 12px', 'var(--sk-radius-input)']);
    expect(within(alert).getByRole('button', { name: '重试' })).toBeInTheDocument();
    expect(prefs().lastDocumentId).toBeNull(); // the draft is not a document to come back to
  });

  it('the note wraps in its share of the bottom row: the bar stays in the middle, on the row’s bottom line', async () => {
    serve();
    mocked.getLibrary.mockRejectedValue(new Error('Failed to fetch'));
    render(<App />);
    await waitFor(() => expect(canvas().snapshot?.workspace.title).toBe('本地草稿（未保存）'));
    const line = screen.getByTestId('bottom-line');
    expect(line.style.alignItems).toBe('flex-end');
    const [left, , right] = [...line.children] as HTMLElement[];
    expect(left).toHaveTextContent(/连不上本地服务/);
    // equal shares whatever they hold, so the bar between them is in the middle; 双语对照 is never squeezed
    expect([left.style.flex, left.style.minWidth]).toEqual(['1 1 0px', '0px']);
    expect([right.style.flex, right.style.minWidth]).toEqual(['1 1 0px', 'max-content']);
  });

  it('where its share beside the bar is under 240 (a 960 window), the note goes on a line of its own above it', async () => {
    const real = HTMLElement.prototype.getBoundingClientRect;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      // 960 with one sidebar: (668 − 355) / 2 − 12 = 144 beside the bar
      const width = this.dataset.testid === 'bottom-line' ? 668 : this.dataset.testid === 'view-bar' ? 355 : null;
      return width === null ? real.call(this) : ({ x: 0, y: 0, top: 0, left: 0, right: width, bottom: 44, width, height: 44, toJSON: () => ({}) } as DOMRect);
    });
    try {
      serve();
      mocked.getLibrary.mockRejectedValue(new Error('Failed to fetch'));
      render(<App />);
      await waitFor(() => expect(canvas().snapshot?.workspace.title).toBe('本地草稿（未保存）'));
      const line = screen.getByTestId('bottom-line');
      const note = within(main()).getByText(/^连不上本地服务/);
      expect(line).not.toContainElement(note);
      expect(note.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // above the bar
      expect(within(line).getByRole('radiogroup', { name: '视图' })).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });

  it('what needs the server is switched off meanwhile: importing, also by dropping a PDF, the dictionary, the graph, the settings, exporting', async () => {
    serve();
    mocked.getLibrary.mockRejectedValue(new Error('Failed to fetch'));
    render(<App />);
    await waitFor(() => expect(canvas().snapshot?.workspace.title).toBe('本地草稿（未保存）'));
    for (const name of ['导入论文', '本篇词典', '关系图谱', '导出']) expect(within(toolbar()).getByRole('button', { name })).toBeDisabled();
    expect(within(toolbar()).getByRole('button', { name: '全局搜索（⌘K）' })).toBeEnabled(); // searches what is on the canvas
    expect(within(sidebar()).getByRole('button', { name: '设置' })).toBeDisabled();
    fireEvent.keyDown(window, { key: ',', metaKey: true });
    expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '读后拓展清单' })).not.toBeInTheDocument();

    await tick(20); // the start is over
    fireEvent.drop(document.body, { dataTransfer: { files: [new File(['%PDF-1.7'], 'x.pdf', { type: 'application/pdf' })], types: ['Files'] } });
    await tick(20);
    expect(api.createWorkspace).not.toHaveBeenCalled();
    expect(api.uploadPdf).not.toHaveBeenCalled();
    expect(screen.queryByRole('status', { name: '论文拆解进度' })).not.toBeInTheDocument();
  });

  it('trying again once it is back opens a real document and drops the warning', async () => {
    serve();
    mocked.getLibrary.mockRejectedValueOnce(new Error('Failed to fetch'));
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(canvas().snapshot?.workspace.title).toBe('本地草稿（未保存）'));
    await user.click(within(sidebar()).getByRole('button', { name: '重试' }));
    await waitFor(() => expect(openId()).toBe('c')); // the one changed last
    expect(offlineNotice()).not.toBeInTheDocument();
    expect(within(sidebar()).queryByRole('alert')).not.toBeInTheDocument();
    expect(row('Longformer')).toHaveAttribute('aria-current', 'page');
    expect(within(toolbar()).getByRole('button', { name: '导出' })).toBeEnabled();
  });

  it('when the list is there but the document cannot be opened: no made-up local canvas, the sidebar says what happened', async () => {
    serve();
    mocked.getWorkspace.mockRejectedValue(new Error('HTTP 500'));
    render(<App />);
    await waitFor(() => expect(within(sidebar()).getByRole('alert')).toHaveTextContent('打不开这份文档'));
    expect(openId()).toBeNull();
    expect(offlineNotice()).not.toBeInTheDocument();
    expect(await within(main()).findByText('在左边选一份文档打开。')).toBeInTheDocument();
    expect(within(main()).queryByRole('button', { name: '新建文档' })).not.toBeInTheDocument(); // there are documents: pick one
    expect(row('Attention')).toBeInTheDocument();
    expect(within(toolbar()).getByRole('button', { name: '导入论文' })).toBeEnabled(); // the server is there
  });

  it('a document that is on the canvas already stays there when the list cannot be read', async () => {
    serve();
    await useLibraryStore.getState().load();
    await openDocument('a');
    act(() => canvas().addBox(createBox({ type: 'note', workspaceId: 'a', id: 'n1' })));
    mocked.getLibrary.mockRejectedValue(new Error('Failed to fetch'));
    render(<App />);
    await waitFor(() => expect(within(sidebar()).getByRole('alert')).toHaveTextContent('读不到文档列表'));
    await tick(20);
    expect(openId()).toBe('a');
    expect(boxIds()).toEqual(['n1']);
    expect(offlineNotice()).not.toBeInTheDocument();
  });

  it('with the sidebar hidden, the hint says where the documents are', async () => {
    serve();
    useSidebarPrefs.setState({ open: false });
    mocked.getWorkspace.mockRejectedValue(new Error('HTTP 500'));
    render(<App />);
    expect(await within(main()).findByText('展开侧栏，选一份文档打开。')).toBeInTheDocument();
  });
});

describe('keys', () => {
  it('⌘K opens search, digits open the views', async () => {
    serveWithPaper();
    await start();
    fireEvent.keyDown(window, { key: '2' });
    expect(view()).toBe('nested');
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.getByRole('dialog', { name: '全局搜索' })).toBeInTheDocument();
    // typing in the search box does not switch them
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: '1' });
    expect(view()).toBe('nested');
  });

  it('digits and ⌘Z pressed in the sidebar still act on the canvas; a digit typed into a name does not', async () => {
    serveWithPaper();
    const user = await start();
    act(() => row('Attention').focus());
    await user.keyboard('2');
    expect(view()).toBe('nested');

    const before = boxIds();
    act(() => canvas().addBox(createBox({ type: 'note', workspaceId: openId()!, id: 'n1' })));
    expect(boxIds()).toEqual([...before, 'n1']);
    await user.keyboard('{Meta>}z{/Meta}');
    expect(boxIds()).toEqual(before);

    await user.keyboard('{F2}');
    await user.keyboard('3');
    expect(screen.getByRole('textbox', { name: '名称' })).toHaveValue('3'); // it went into the name
    expect(view()).toBe('nested');
    await user.keyboard('{Escape}');
    expect(row('Attention')).toBeInTheDocument(); // Esc: the name stays as it was
  });

  it('Delete on a sidebar row asks about that row and leaves the selected card on the canvas alone', async () => {
    serve();
    withNote('a');
    prefs().setLastDocumentId('a');
    const user = await start();
    act(() => canvas().setSelectedBoxIds(['note_a']));
    act(() => row('Longformer').focus());
    await user.keyboard('{Delete}');
    expect(screen.getByRole('alertdialog', { name: '删除文档「Longformer」？' })).toBeInTheDocument();
    await user.keyboard('{Delete}'); // pressed again, now in the question
    await user.keyboard('{Escape}');
    await tick(20);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(boxIds()).toEqual(['note_a']);
    expect(server.snapshots.has('c')).toBe(true);

    // the same key with the keyboard on the canvas does delete the selected card
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.keyDown(document.body, { key: 'Delete' });
    fireEvent.keyUp(document.body, { key: 'Delete' });
    await waitFor(() => expect(boxIds()).toEqual([]));
  });
});

describe('the canvas area', () => {
  it('the bottom row holds the read-next list, the views and 双语对照, none of them in the top bar', async () => {
    serveWithPaper();
    await start();
    /** The piece of what floats over the canvas that holds `el`. */
    const holder = (el: HTMLElement) => Array.from(main().children).find((piece) => piece.contains(el)) as HTMLElement;
    const list = within(main()).getByRole('region', { name: '读后拓展清单' });
    const views = within(main()).getByRole('radiogroup', { name: '视图' });
    const bilingual = within(main()).getByRole('button', { name: '双语对照' });
    expect(holder(views)).toBe(holder(list));
    expect(holder(bilingual)).toBe(holder(list));
    expect(holder(list)).not.toContainElement(toolbar());
    expect([holder(list).style.left, holder(list).style.right, holder(list).style.bottom]).toEqual(['16px', '16px', '16px']);
    expect(within(toolbar()).queryByRole('radiogroup', { name: '视图' })).not.toBeInTheDocument();
  });

  it('the read-next list is as wide as the canvas area leaves it, not as the window', async () => {
    serveWithPaper();
    const user = await start();
    await user.click(within(main()).getByRole('button', { name: /待读引用论文/ }));
    const list = () => within(main()).getByRole('list', { name: '待读引用论文' }).closest('[data-panel="read-next"]') as HTMLElement;
    expect(list().style.width).toBe('720px');
    await user.click(within(toolbar()).getByRole('button', { name: '本篇词典' }));
    // a 1440 window, the documents 260 and the tree 247 (13 to the button of the hidden chat): the canvas area 933, less
    // the drawer's 420 + 16 and 16 + 12 of gaps
    expect(list().style.width).toBe('469px');
  });

  it('the panels from the top row start 12 under it, on the line where the drawers and the notices start', async () => {
    serve();
    const user = await start();
    await user.click(within(toolbar()).getByRole('button', { name: '导入论文' }));
    expect(screen.getByRole('dialog', { name: '导入论文' }).style.top).toBe(POPOVER_TOP);
    await user.click(within(toolbar()).getByRole('button', { name: '筛选' }));
    expect(screen.getByRole('dialog', { name: /筛选/ }).style.top).toBe(POPOVER_TOP);
    // 12 under the button's glass, which is as high as the row: 16 + 45 + 12 = 73, measured on the real page
    expect(POPOVER_TOP).toBe('calc(100% + 12px)');
  });

  const tool = (name: string) => within(toolbar()).getByRole('button', { name });
  it.each<[string, (user: UserEvent) => unknown, () => HTMLElement]>([
    ['the bar of views', () => {}, () => screen.getByRole('radiogroup', { name: '视图' }).parentElement!],
    ['the menu for the amount of text', (u) => u.click(screen.getByRole('button', { name: /^文字多少/ })), () => screen.getByRole('menu', { name: '文字多少' })],
    ['the read-next list', (u) => u.click(screen.getByRole('button', { name: /^待读引用论文/ })), () => screen.getByRole('list', { name: '待读引用论文' }).closest<HTMLElement>('[data-panel="read-next"]')!],
    ['导入论文', (u) => u.click(tool('导入论文')), () => screen.getByRole('dialog', { name: '导入论文' })],
    ['筛选', (u) => u.click(tool('筛选')), () => screen.getByRole('dialog', { name: '筛选' })],
    ['全局搜索', (u) => u.click(tool('全局搜索（⌘K）')), () => screen.getByRole('dialog', { name: '全局搜索' })],
    ['本篇词典', (u) => u.click(tool('本篇词典')), () => screen.getByRole('complementary', { name: '本篇词典' })],
    ['关系图谱', (u) => u.click(tool('关系图谱')), () => screen.getByRole('complementary', { name: '本篇关系图谱' })],
    ['导出', (u) => u.click(tool('导出')), () => screen.getByRole('dialog', { name: '导出' })],
    ['设置', (u) => u.keyboard('{Meta>},{/Meta}'), () => screen.getByRole('dialog', { name: '设置' })],
    ['the original', () => act(() => canvas().openPdfPreview('src_attention', 1)), () => screen.getByRole('dialog', { name: '原文 PDF 第 1 页' })],
    ['the progress of an import', () => act(() => useIngestStore.setState({ active: true, label: 'BERT' })), () => screen.getByRole('status', { name: '论文拆解进度' })],
  ])('%s is opaque: under it are pages, white in either theme and with figures that can be black', async (_, open, it) => {
    serveWithPaper();
    mocked.modelStatus.mockRejectedValue(new Error('HTTP 503'));
    await open(await start());
    expect(it().style.background).toBe('var(--sk-card)');
  });

  it('the buttons along the top are glass: in 通读 they have a strip of their own behind them', async () => {
    serveWithPaper();
    await start();
    expect(tool('全局搜索（⌘K）').closest<HTMLElement>('.sk-glass-surface')!.style.background).toBe('var(--sk-glass-gradient)');
  });

  it('icons: 18 on a round button over the canvas, 16 beside a word or in a drawer', async () => {
    serveWithPaper();
    await start();
    const width = (b: HTMLElement) => b.querySelector('svg')?.getAttribute('width');
    for (const name of ['筛选', '全局搜索（⌘K）', '本篇词典', '关系图谱', '导出']) expect(width(within(toolbar()).getByRole('button', { name })), name).toBe('18');
    expect(width(within(toolbar()).getByRole('button', { name: '导入论文' }))).toBe('16');
    act(() => canvas().openPdfPreview('src_attention', 1));
    expect(width(screen.getByRole('button', { name: '关闭原文' }))).toBe('16');
    act(() => useIngestStore.setState({ active: true, finished: true, label: 'BERT' }));
    expect(width(screen.getByRole('button', { name: '关闭进度' }))).toBe('16');
    act(() => prefs().setOpen(false));
    // the button that brings the sidebar back: the document's name beside the icon
    expect(width(screen.getByRole('button', { name: /^展开侧栏（当前文档/ }))).toBe('16');
  });

  it('the import popover speaks of documents', async () => {
    serve();
    const user = await start();
    await user.click(within(toolbar()).getByRole('button', { name: '导入论文' }));
    expect(within(screen.getByRole('dialog', { name: '导入论文' })).getByText('当前文档还是空的就导入到这里，否则为这篇论文新建一份文档。')).toBeInTheDocument();
  });
});

describe('the canvas area: drawers keep between the two rows', () => {
  let layout: FakeLayout;
  let topRows: number;
  let bottomRows: number;

  /** The pieces floating over the canvas, as main holds them. */
  const topRow = () => toolbar().parentElement!;
  const bottomRow = () => Array.from(main().children).find((piece) => piece.querySelector('[role="radiogroup"][aria-label="视图"]')) as HTMLElement;
  const notices = () => within(main()).getByRole('status', { name: '论文拆解进度' }).parentElement!;
  const sideDrawer = (name: string) => within(main()).getByRole('complementary', { name }).parentElement!;
  const pdf = () => screen.getByRole('dialog', { name: '原文 PDF 第 1 页' });
  const showProgress = () => act(() => useIngestStore.setState({ active: true, label: 'BERT' }));

  beforeEach(() => {
    topRows = 1;
    bottomRows = 1;
    // a 1440 window with both sidebars at 260: the rows are 920 − 32 wide
    layout = installFakeLayout((el) => {
      if (el.firstElementChild?.getAttribute('role') === 'toolbar') return [888, 44 * topRows + 12 * (topRows - 1)];
      if (el.parentElement?.tagName === 'MAIN' && el.querySelector(':scope [role="radiogroup"][aria-label="视图"]')) return [888, 44 * bottomRows + 12 * (bottomRows - 1)];
      return null;
    });
  });
  afterEach(() => layout.remove());

  it('a side drawer lies between the rows and the notices go beside it', async () => {
    serveWithPaper();
    const user = await start();
    showProgress();
    // 16 + the row's 44 + 12 under the top row; the same above the bottom row
    expect([notices().style.top, notices().style.left, notices().style.right]).toEqual(['72px', '16px', '16px']);
    expect(notices().style.alignItems).toBe('flex-end');

    await user.click(within(toolbar()).getByRole('button', { name: '本篇词典' }));
    const drawer = sideDrawer('本篇词典');
    expect([drawer.style.top, drawer.style.bottom, drawer.style.right]).toEqual(['72px', '72px', '16px']);
    expect(notices().style.right).toBe('448px'); // beside the drawer: 16 + 420 + 12

    await user.click(within(toolbar()).getByRole('button', { name: '关系图谱' })); // the graph takes the dictionary's place
    expect([sideDrawer('本篇关系图谱').style.top, sideDrawer('本篇关系图谱').style.bottom]).toEqual(['72px', '72px']);
    expect(notices().style.right).toBe('448px');
  });

  it('the notices let the pointer through between them, not on them, and are no wider than their column', async () => {
    serveWithPaper();
    await start();
    showProgress();
    expect(notices().style.pointerEvents).toBe('none');
    const progress = within(main()).getByRole('status', { name: '论文拆解进度' });
    expect(progress.style.pointerEvents).toBe('auto');
    expect([progress.style.width, progress.style.maxWidth]).toEqual(['320px', '100%']);
  });

  it('a paper not yet taken apart says so in the same column, and its button can be pressed', async () => {
    const paper = serveWithPaper();
    const fold = server.snapshots.get(paper.workspace.id)!.boxes.find((b) => b.type === 'fold')!;
    if (fold.type === 'fold') fold.payload.status = 'pending';
    mocked.ingest.mockReturnValue(new Promise(() => {}));
    const user = await start();
    await user.click(within(toolbar()).getByRole('button', { name: '本篇词典' }));
    const notice = within(main()).getByRole('status', { name: '论文还没有拆解完' });
    expect(notice.parentElement!.style.right).toBe('448px');
    expect([notice.style.maxWidth, notice.style.pointerEvents]).toEqual(['100%', 'auto']);
    await user.click(within(notice).getByRole('button', { name: '继续拆解' }));
    await waitFor(() => expect(api.ingest).toHaveBeenCalled());
  });

  it('the PDF drawer too, above the side drawer and below the notices', async () => {
    serveWithPaper();
    await start();
    showProgress();
    act(() => canvas().openPdfPreview('src_attention', 1));
    expect([pdf().style.top, pdf().style.bottom, pdf().style.right, pdf().style.zIndex]).toEqual(['72px', '72px', '16px', '14']);
    expect(notices().style.right).toBe('568px'); // 16 + 540 + 12
  });

  it('in a window narrower than supported the notices keep 280 beside the PDF, lying over its edge', async () => {
    // half a 1512 screen, both sidebars as they come: the argument tree gives way and the documents are at their
    // narrowest, 200, so the canvas area is 556 wide
    setWindowSize(756, 900);
    serveWithPaper();
    await start();
    showProgress();
    act(() => canvas().openPdfPreview('src_attention', 1));
    expect(pdf().style.width).toBe('524px'); // 556 − 16 − 16: all of it in the canvas area
    expect(notices().style.right).toBe('260px'); // 556 − 16 − 280
  });

  it('when the top row takes two lines, everything under it starts lower', async () => {
    topRows = 2; // 44 + 12 + 44
    serveWithPaper();
    const user = await start();
    showProgress();
    await user.click(within(toolbar()).getByRole('button', { name: '本篇词典' }));
    act(() => canvas().openPdfPreview('src_attention', 1));
    expect(notices().style.top).toBe('128px'); // 16 + 100 + 12
    expect(sideDrawer('本篇词典').style.top).toBe('128px');
    expect(pdf().style.top).toBe('128px');
    expect(pdf().style.bottom).toBe('72px');
  });

  it('when the bottom row takes two lines, the drawers end higher', async () => {
    bottomRows = 2;
    serveWithPaper();
    const user = await start();
    await user.click(within(toolbar()).getByRole('button', { name: '本篇词典' }));
    act(() => canvas().openPdfPreview('src_attention', 1));
    expect(sideDrawer('本篇词典').style.bottom).toBe('128px');
    expect(pdf().style.bottom).toBe('128px');
    expect(pdf().style.top).toBe('72px');
  });

  it('a row lower than the controls (the bottom row is 44, its bar alone) is taken as it is measured', async () => {
    bottomRows = 1;
    serveWithPaper();
    await start();
    act(() => canvas().openPdfPreview('src_attention', 1));
    expect(pdf().style.bottom).toBe('72px'); // 16 + 44 + 12, not the 45 of a glass button
  });

  it('the global graph is over both rows', async () => {
    serveWithPaper();
    await start();
    vi.spyOn(api, 'getGlobalGraph').mockReturnValue(new Promise(() => {}));
    act(() => canvas().setGraphView('local'));
    expect(sideDrawer('本篇关系图谱').style.zIndex).toBe('12');
    act(() => canvas().setGraphView('global'));
    const graph = screen.getByRole('dialog', { name: '全局关系图谱' });
    expect(graph.parentElement!.style.zIndex).toBe('45');
    expect(Number(graph.parentElement!.style.zIndex)).toBeGreaterThan(Number(topRow().style.zIndex));
  });

  it('the rows are above everything they could meet', async () => {
    serveWithPaper();
    const user = await start();
    showProgress();
    await user.click(within(toolbar()).getByRole('button', { name: '本篇词典' }));
    act(() => canvas().openPdfPreview('src_attention', 1));
    const z = (el: HTMLElement) => Number(el.style.zIndex);
    // the top row's popovers (导入论文, 筛选) are inside it, so over all of these too
    expect([z(topRow()), z(bottomRow()), z(notices()), z(pdf()), z(sideDrawer('本篇词典'))]).toEqual([21, 20, 16, 14, 12]);
  });

  it('nothing is watched any more once the window is closed', async () => {
    serveWithPaper();
    const view = render(<App />);
    await waitFor(() => expect(openId()).not.toBeNull());
    expect(layout.watched()).toBeGreaterThan(0);
    view.unmount();
    expect(layout.watched()).toBe(0);
  });
});
