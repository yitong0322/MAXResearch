import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setSight } from '../../src/web/store/sight';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { useKnowledgeStore } from '../../src/web/store/knowledgeStore';
import { TopNavOverlay } from '../../src/web/components/panels/TopNavOverlay';
import { CanvasBottomBar } from '../../src/web/components/panels/CanvasBottomBar';
import { IngestProgress } from '../../src/web/components/panels/PaperImport';
import { ReadNextBar } from '../../src/web/components/panels/ReadNextBar';
import { displayKey } from '../../src/web/components/panels/ModelSettingsModal';
import { InfoTipLayer, PdfDrawer } from '../../src/web/components/panels/slots';
import { importByIdentifier, importPdf, useIngestStore } from '../../src/web/components/panels/workbench';
import { api, ApiClientError } from '../../src/web/api/client';
import { createBox, createEdge, createReadNextItem, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import type { IngestSseEvent, ReadNextItem } from '../../src/shared/types';
import { makeSampleDictionary, makeSampleReadNext, makeSampleSnapshot, SAMPLE_IDS } from '../helpers';
import { installFakeLayout } from '../helpers/fakeLayout';

vi.mock('../../src/web/api/client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/web/api/client')>();
  const names = [
    'listWorkspaces', 'createWorkspace', 'getWorkspace', 'saveSnapshot', 'uploadPdf', 'addSourceIdentifier', 'openPaper', 'ingest',
    'getPaperDictionary', 'listReadNext', 'updateReadNext', 'deleteReadNext', 'citationCard', 'modelStatus',
    'exchangeOpenRouter', 'getLibrary', 'saveLibrary', 'renameWorkspace', 'deleteWorkspace', 'deleteFolder',
  ];
  // keep the real pure helpers (URL builders) and replace only the network calls
  return { ...mod, api: { ...mod.api, ...Object.fromEntries(names.map((n) => [n, vi.fn()])) } };
});

const I = SAMPLE_IDS;
const mocked = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

function emptyWs() {
  const s = emptySnapshot(createWorkspace('未命名论文', 'ws_empty'));
  return s;
}

beforeEach(() => {
  vi.clearAllMocks();
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS, chatOpen: false }); // the chat on the right: chromeLayout.test.ts
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
  useKnowledgeStore.getState().reset();
  useIngestStore.setState({ active: false, error: null, finished: false });
  mocked.getPaperDictionary.mockResolvedValue({ items: [] });
  mocked.listReadNext.mockResolvedValue({ items: [] });
  mocked.listWorkspaces.mockResolvedValue({ workspaces: [] });
  mocked.getLibrary.mockResolvedValue({ library: [] });
  mocked.ingest.mockResolvedValue(undefined);
});

// (What the whole window does at start, with no document, offline and for the keys is in app.test.tsx.)
describe('slots of the shell', () => {
  it('mounts the W3 placeholders as empty components', () => {
    const { container } = render(
      <>
        <PdfDrawer />
        <InfoTipLayer />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('TopNavOverlay', () => {
  beforeEach(() => useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot()));
  afterEach(() => act(() => setSight({ page: null, sectionId: null })));

  it('says which page of the paper one is on, between what the shell puts at either end', () => {
    render(<TopNavOverlay leading={<button type="button">文档</button>} trailing={<button type="button">导出</button>} />);
    const names = () => within(screen.getByRole('toolbar', { name: '工作台导航' })).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(names()).toEqual(['文档', '导出']); // nothing is before one's eyes yet
    act(() => setSight({ page: { sourceId: 'src_arxiv', page: 3 }, sectionId: null }));
    expect(names()).toEqual(['文档', '第 3 页，共 12 页', '导出']);
  });

  it('with no document open there is no page to count', () => {
    act(() => setSight({ page: { sourceId: 'src_arxiv', page: 3 }, sectionId: null }));
    act(() => useWorkspaceStore.getState().reset());
    render(<TopNavOverlay trailing={<button type="button">导入论文</button>} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['导入论文']);
  });

  it('the views and 双语对照 are not up here: they are in the bottom row', () => {
    render(<TopNavOverlay />);
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '双语对照' })).not.toBeInTheDocument();
  });
});

// The bottom row of the canvas: the read-next list at the left, the three views in the middle, 双语对照 at the right.
// The window is 1512 wide and the sidebar 260 (tests/setup/web.ts and the sidebar's defaults): the canvas area 1252.
describe('CanvasBottomBar', () => {
  beforeEach(() => {
    useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
    useKnowledgeStore.setState({ workspaceId: 'ws_sample', paperItems: [], readNext: [makeSampleReadNext()], status: 'ready', error: null });
  });

  const view = () => useWorkspaceStore.getState().snapshot!.workspace.view;

  it('sets the view and the bilingual switch', () => {
    render(<CanvasBottomBar offline={null} />);
    expect(within(screen.getByRole('radiogroup', { name: '视图' })).getAllByRole('radio').map((r) => r.getAttribute('aria-label'))).toEqual(['树状图', '嵌套框', '通读']);
    fireEvent.click(screen.getByRole('radio', { name: '嵌套框' }));
    expect(view()).toBe('nested');
    const bilingual = screen.getByRole('button', { name: '双语对照' });
    expect(bilingual).toHaveAttribute('aria-pressed', 'false');
    expect(bilingual).toHaveAttribute('title', '双语对照：通读时每一页旁边逐句写出这一页的中文，点开的原文也中英对照');
    fireEvent.click(bilingual);
    expect(useWorkspaceStore.getState().snapshot!.workspace.bilingualGlobal).toBe(true);
    expect(screen.getByRole('button', { name: '双语对照' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('the read-next list at the left, the views in the middle, 双语对照 at the right, in one wrapping line', () => {
    const { container } = render(<CanvasBottomBar offline={null} />);
    const row = screen.getByTestId('bottom-line');
    expect(container.firstElementChild).toContainElement(row);
    const [left, middle, right] = Array.from(row.children) as HTMLElement[];
    expect(left).toContainElement(screen.getByRole('region', { name: '读后拓展清单' }));
    expect(middle).toContainElement(screen.getByRole('radiogroup', { name: '视图' }));
    expect(middle).toContainElement(screen.getByRole('button', { name: /^文字多少/ })); // how much text: small, at the end of the bar
    expect(right).toContainElement(screen.getByRole('button', { name: '双语对照' }));
    expect(row.style.flexWrap).toBe('wrap');
    // the two sides share what the bar leaves, so the bar sits in the middle (layout)
    for (const side of [left, right]) expect([side.style.flexGrow, side.style.flexShrink, side.style.flexBasis]).toEqual(['1', '1', '0px']);
    expect(row.style.alignItems).toBe('flex-end'); // on the bottom line, whatever is higher beside them
    expect([left.style.justifyContent, right.style.justifyContent]).toEqual(['flex-start', 'flex-end']);
    // only the pieces take the pointer: the canvas under the empty parts of the row can still be dragged
    expect(row.style.pointerEvents).toBe('none');
    expect((container.firstElementChild as HTMLElement).style.pointerEvents).toBe('none');
  });

  it('what lies on it is opaque: under it are pages, white in either theme', () => {
    render(<CanvasBottomBar offline={null} />);
    const surface = (el: HTMLElement) => el.closest<HTMLElement>('.sk-glass-surface')!.style.background;
    expect([screen.getByRole('button', { name: /待读引用论文/ }), screen.getByRole('radiogroup', { name: '视图' }), screen.getByRole('button', { name: '双语对照' })].map(surface))
      .toEqual(['var(--sk-card)', 'var(--sk-card)', 'var(--sk-card)']);
    fireEvent.click(screen.getByRole('button', { name: /待读引用论文/ }));
    expect(surface(screen.getByRole('list', { name: '待读引用论文' }))).toBe('var(--sk-card)');
  });

  it('the read-next list opens above its pill, as wide as the canvas leaves it', () => {
    render(<CanvasBottomBar offline={null} />);
    fireEvent.click(screen.getByRole('button', { name: /待读引用论文/ }));
    const list = screen.getByRole('list', { name: '待读引用论文' }).closest('[data-panel="read-next"]') as HTMLElement;
    expect([list.style.position, list.style.left, list.style.bottom, list.style.width]).toEqual(['absolute', '0px', 'calc(100% + 8px)', '720px']);
    expect(screen.getByRole('region', { name: '读后拓展清单' }).style.position).toBe('relative');
    // a document is open, so both sidebars at 260: 992 − the drawer's 540 + 16 − 16 − 12
    act(() => useWorkspaceStore.getState().openPdfPreview('src', 1));
    expect(list.style.width).toBe('408px');
  });

  it('a row of the list too narrow for its buttons puts them under the title', () => {
    useWorkspaceStore.getState().setReadNextOpen(true);
    render(<CanvasBottomBar offline={null} />);
    const item = screen.getByText('Training deep nets with sublinear memory cost').closest('li')!;
    const wrap = item.children[1] as HTMLElement;
    const [title, buttons] = Array.from(wrap.children) as HTMLElement[];
    expect([wrap.style.display, wrap.style.flexWrap]).toEqual(['flex', 'wrap']);
    expect([title.style.flexGrow, title.style.flexShrink, title.style.flexBasis, title.style.minWidth]).toEqual(['1', '1', '240px', '0px']);
    expect(within(buttons).getByRole('button', { name: /拉到画布/ })).toBeInTheDocument();
    expect([buttons.style.flexGrow, buttons.style.flexShrink]).toEqual(['0', '0']);
  });

  it('the read-next pill stays on one line: with less room it says less, its name stays the same', () => {
    let line = 1200;
    const layout = installFakeLayout((el) => (el.matches('[data-testid="bottom-line"]') ? [line, 44] : el.matches('[data-testid="view-bar"]') ? [356, 44] : null));
    render(<CanvasBottomBar offline={null} />);
    const pill = screen.getByRole('button', { name: '待读引用论文 1 | 待深挖概念 0' });
    const says = (width: number) => {
      line = width;
      layout.resized(screen.getByTestId('bottom-line'));
      return pill.textContent;
    };
    expect(says(1200)).toBe('待读引用论文 1|待深挖概念 0');
    expect(says(888)).toBe('待读 1|待深挖 0'); // 1440 wide, both sidebars open
    expect(says(700)).toBe('');
    layout.remove();
  });

  it('offline: the left slot says nothing is saved, and the bar still works', () => {
    render(<CanvasBottomBar offline="fetch failed" />);
    expect(screen.queryByRole('region', { name: '读后拓展清单' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('连不上本地服务，当前画布不会保存：fetch failed');
    expect(screen.getByRole('status').parentElement!.style.maxWidth).toBe('420px');
    expect(screen.getByRole('status').style.background).toBe('var(--sk-orange-surface)'); // the shared Notice
    fireEvent.click(screen.getByRole('radio', { name: '树状图' }));
    expect(view()).toBe('tree');
    fireEvent.click(screen.getByRole('button', { name: '双语对照' }));
    expect(useWorkspaceStore.getState().snapshot!.workspace.bilingualGlobal).toBe(true);
  });
});

describe('paper import', () => {
  it('imports an identifier into the empty workspace and streams ingest events into the stores', async () => {
    useWorkspaceStore.getState().loadSnapshot(emptyWs());
    useKnowledgeStore.setState({ workspaceId: 'ws_empty', status: 'ready' }); // the open document's dictionary is the loaded one
    // what the server sends for the document the paper is imported into: everything carries that document's id
    const stamp = <T extends { workspaceId: string }>(list: T[]): T[] => list.map((x) => ({ ...x, workspaceId: 'ws_empty' }));
    const made = makeSampleSnapshot();
    const sample = { ...made, treeNodes: stamp(made.treeNodes), boxes: stamp(made.boxes) as typeof made.boxes, edges: stamp(made.edges), sources: stamp(made.sources) };
    const { entries, links } = makeSampleDictionary();
    mocked.addSourceIdentifier.mockResolvedValue({
      source: sample.sources[0],
      workspace: { ...sample.workspace, id: 'ws_empty', title: 'FlashAttention' },
    });
    mocked.ingest.mockImplementation(async (_ws: string, _src: string, onEvent: (e: IngestSseEvent) => void) => {
      onEvent({ type: 'parse_done', sourceId: 'src_arxiv', paragraphCount: 5, figureCount: 1, referenceCount: 2, pageCount: 4 });
      onEvent({ type: 'skeleton_ready', treeNodes: sample.treeNodes, boxes: sample.boxes.map((b) => (b.type === 'fold' ? { ...b, payload: { ...b.payload, status: 'pending' } } : b)) as typeof sample.boxes, edges: [] });
      onEvent({ type: 'dictionary_ready', items: entries.map((entry) => ({ entry, link: links.find((l) => l.entryId === entry.id) ?? null })) });
      onEvent({ type: 'card_written', boxId: I.foldClaims, writing: { termOccurrences: [] } }); // no card more
      onEvent({ type: 'card_written', boxId: I.foldClaims, writing: { levels: { takeaway: '写好了', key: [] }, status: 'ready' } });
      onEvent({ type: 'card_written', boxId: I.foldMethod, writing: { status: 'error', errorMessage: 'timeout' } });
      onEvent({ type: 'edges_added', edges: sample.edges });
      onEvent({ type: 'suggestions_ready', boxIds: [] });
      onEvent({ type: 'links_ready', edges: [] });
      onEvent({ type: 'done', workspaceId: 'ws_empty' });
    });
    render(<IngestProgress />);
    await act(() => importByIdentifier('2205.14135'));
    expect(mocked.addSourceIdentifier).toHaveBeenCalledWith('ws_empty', { input: '2205.14135' });
    expect(mocked.ingest).toHaveBeenCalledWith('ws_empty', 'src_arxiv', expect.any(Function), expect.any(AbortSignal));
    const s = useWorkspaceStore.getState().snapshot!;
    expect(s.workspace.title).toBe('FlashAttention');
    expect(s.boxes.length).toBe(sample.boxes.length);
    expect(s.treeNodes.length).toBe(sample.treeNodes.length);
    expect(s.edges.length).toBe(sample.edges.length);
    expect(s.sources.map((d) => d.id)).toEqual([sample.sources[0].id]);
    expect(s.boxes.find((b) => b.id === I.foldClaims)!.payload).toMatchObject({ status: 'ready', levels: { takeaway: '写好了' } });
    expect((s.boxes.find((b) => b.id === I.foldMethod)!.payload as { status: string }).status).toBe('error');
    expect(useKnowledgeStore.getState().paperItems.length).toBe(4);
    const progress = screen.getByRole('status', { name: '论文拆解进度' });
    // a card that was not written: the import is over, but not all of it
    expect(progress).toHaveTextContent('部分完成');
    expect(progress).toHaveTextContent('写出每张卡片的结论和要点（1/2，1 张失败）');
    const fill = progress.querySelector<HTMLElement>('[data-step="fill"]')!;
    expect(fill.dataset.state).toBe('warning');
    expect(fill.style.color).toBe('var(--sk-warning)');
    expect(progress.querySelectorAll('[data-state="done"]').length).toBe(6);
    // what to do about it, in the same word as the step, the button's name on one line
    const note = within(progress).getByText(/^失败的 1 张卡片/).closest<HTMLElement>('[role=status]')!;
    expect(note).toHaveTextContent('失败的 1 张卡片，可以在卡片上点「一键重试」。');
    expect(note.style.background).toBe('var(--sk-orange-surface)');
    expect(within(note).getByText('「一键重试」').style.whiteSpace).toBe('nowrap');
    // the title row keeps its height whether or not the close button is there
    expect(within(progress).getByRole('button', { name: '关闭进度' }).parentElement!.style.minHeight).toBe('32px');
  });

  describe('the links between the cards, last', () => {
    const card = (id: string) => createBox({ type: 'fold', workspaceId: 'ws_empty', id, payload: { title: id, sourceId: 'src_1', status: 'pending' } });
    const link = (id: string, from: string, to: string) => createEdge({ id, workspaceId: 'ws_empty', sourceBoxId: from, targetBoxId: to, relationType: 'supports_claim' });
    let send!: (event: IngestSseEvent) => void;
    let end: (() => void) | null = null;
    afterEach(async () => {
      // a test that stopped half way leaves no import running into the next one
      await act(async () => end?.());
      end = null;
    });
    /** An import whose events are sent one at a time; `finish` ends its stream and waits for the import. */
    async function start(): Promise<{ finish: () => Promise<void> }> {
      useWorkspaceStore.getState().loadSnapshot(emptyWs());
      mocked.addSourceIdentifier.mockResolvedValue({ source: { id: 'src_1' }, workspace: { ...emptyWs().workspace, title: 'FlashAttention' } });
      mocked.ingest.mockImplementation(
        (_w: string, _s: string, onEvent: (e: IngestSseEvent) => void) =>
          new Promise<void>((resolve) => {
            send = (event) => act(() => onEvent(event));
            end = resolve;
          }),
      );
      render(<IngestProgress />);
      const imported = importByIdentifier('2205.14135');
      await waitFor(() => expect(mocked.ingest).toHaveBeenCalled());
      send({ type: 'skeleton_ready', treeNodes: [], boxes: [card('a'), card('b'), card('c')], edges: [] });
      for (const id of ['a', 'b', 'c']) send({ type: 'card_written', boxId: id, writing: { status: 'ready' } });
      return { finish: () => act(async () => void (end?.(), await imported)) };
    }
    const progress = () => screen.getByRole('status', { name: '论文拆解进度' });
    const step = (id: string) => progress().querySelector<HTMLElement>(`[data-step="${id}"]`)!;

    it('are looked for once the demos are chosen, and are in the document as soon as they come', async () => {
      const { finish } = await start();
      expect(step('links')).toHaveTextContent('找出卡片之间的联系');
      expect(step('links').dataset.state).toBe('waiting');
      send({ type: 'suggestions_ready', boxIds: [] });
      expect([step('evidence').dataset.state, step('links').dataset.state]).toEqual(['done', 'running']);
      send({ type: 'links_ready', edges: [link('found', 'b', 'a')] });
      expect(step('links').dataset.state).toBe('done');
      expect(useWorkspaceStore.getState().snapshot!.edges.map((e) => e.id)).toEqual(['found']);
      send({ type: 'done', workspaceId: 'ws_empty' });
      await finish();
      expect(progress()).toHaveTextContent(/^拆解完成 · /);
    });

    it('but not between two cards the user linked meanwhile; nothing of it is a step to undo', async () => {
      const { finish } = await start();
      act(() => useWorkspaceStore.getState().addEdge(link('mine', 'a', 'b')));
      send({ type: 'links_ready', edges: [link('found', 'b', 'a'), link('other', 'c', 'a'), link('gone', 'c', 'nowhere')] });
      const ids = () => useWorkspaceStore.getState().snapshot!.edges.map((e) => e.id);
      expect(ids()).toEqual(['mine', 'other']);
      act(() => useWorkspaceStore.getState().undo()); // the user's own step: the one that was found takes its place
      expect(ids()).toEqual(['found', 'other']);
      expect(useWorkspaceStore.getState().canUndo()).toBe(false);
      await finish();
    });

    it('that could not be found leave the paper taken apart: it says so, with where to look for them again', async () => {
      const { finish } = await start();
      send({ type: 'suggestions_ready', boxIds: [] });
      send({ type: 'links_ready', edges: [], errorMessage: 'rate limited' });
      send({ type: 'done', workspaceId: 'ws_empty' });
      await finish();
      expect(progress()).toHaveTextContent(/^部分完成 · /);
      expect(step('links').dataset.state).toBe('warning');
      expect(step('fill').dataset.state).toBe('done');
      const note = within(progress()).getByText(/^卡片之间还没有连上/).closest<HTMLElement>('[role=status]')!;
      expect(note).toHaveTextContent(/^卡片之间还没有连上，可以点「连线」，再点「让 AI 找联系」。$/);
      expect(within(note).getByText('「让 AI 找联系」').style.whiteSpace).toBe('nowrap');
    });
  });

  it('opens a new workspace when the current one already has a paper', async () => {
    useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
    const fresh = emptySnapshot(createWorkspace('New paper', 'ws_new'));
    mocked.openPaper.mockResolvedValue({ source: { id: 'src_new' }, workspace: fresh.workspace, snapshot: fresh, counts: {} });
    await act(() => importByIdentifier('https://arxiv.org/abs/2205.14135'));
    expect(mocked.openPaper).toHaveBeenCalledWith({ input: 'https://arxiv.org/abs/2205.14135', parentFolderId: null });
    expect(useWorkspaceStore.getState().snapshot!.workspace.id).toBe('ws_new');
    expect(mocked.ingest).toHaveBeenCalledWith('ws_new', 'src_new', expect.any(Function), expect.any(AbortSignal));
  });

  it('explains identifier and scanned-PDF failures in Chinese', async () => {
    useWorkspaceStore.getState().loadSnapshot(emptyWs());
    mocked.addSourceIdentifier.mockRejectedValue(new ApiClientError(400, 'INVALID_IDENTIFIER', 'bad'));
    await expect(importByIdentifier('hello')).rejects.toThrow(/没认出这个标识/);
    mocked.addSourceIdentifier.mockRejectedValue(new ApiClientError(404, 'NOT_ON_ARXIV' as never, 'no'));
    await expect(importByIdentifier('10.1145/1')).rejects.toThrow(/没有找到 arXiv 版本/);
    mocked.uploadPdf.mockRejectedValue(new ApiClientError(422, 'EMPTY_OR_SCANNED_PDF' as never, 'scan'));
    const file = new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' });
    await expect(importPdf(file)).rejects.toThrow(/扫描件/);
    render(<IngestProgress />);
    expect(screen.getByRole('alert')).toHaveTextContent('扫描件');
  });

  it('surfaces an ingest error event', async () => {
    useWorkspaceStore.getState().loadSnapshot(emptyWs());
    mocked.addSourceIdentifier.mockResolvedValue({ source: { id: 'src_1' }, workspace: emptyWs().workspace });
    mocked.ingest.mockImplementation(async (_w: string, _s: string, onEvent: (e: IngestSseEvent) => void) => {
      onEvent({ type: 'error', code: 'NO_MODEL_CONFIGURED', message: 'no model' });
    });
    await act(() => importByIdentifier('2205.14135'));
    expect(useIngestStore.getState().error).toMatch(/设置/);
  });
});

describe('ReadNextBar', () => {
  const at = { workspaceId: 'ws_sample', paragraphIndex: 0, sourceParagraphIndex: 1, pageNumber: 1 };
  const paper: ReadNextItem = { ...makeSampleReadNext(), anchor: { ...at, boxId: I.foldMethod, quote: 'sublinear' } };
  const concept: ReadNextItem = createReadNextItem({
    id: 'rn_concept',
    workspaceId: 'ws_sample',
    kind: 'concept',
    label: 'Online softmax',
    conceptText: 'Online softmax',
    anchor: { ...at, boxId: I.foldClaims, quote: 'softmax' },
    createdAt: '2026-12-18T00:00:00.000Z',
  });

  beforeEach(() => {
    useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
    useKnowledgeStore.setState({ workspaceId: 'ws_sample', paperItems: [], readNext: [paper, concept], status: 'ready', error: null });
  });

  it('shows counts, expands, and checks items off', async () => {
    mocked.updateReadNext.mockImplementation(async (id: string, body: { status: 'done' }) => ({ item: { ...makeSampleReadNext(), id, status: body.status } }));
    render(<ReadNextBar />);
    const toggle = screen.getByRole('button', { name: /待读引用论文 1.*待深挖概念 1/ });
    fireEvent.click(toggle);
    expect(useWorkspaceStore.getState().ui.readNextOpen).toBe(true);
    expect(screen.getByText('外部元数据待联网核验')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /标记「Training deep nets/ }));
    await waitFor(() => expect(mocked.updateReadNext).toHaveBeenCalledWith(I.readNext, { status: 'done' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /待读引用论文 0/ })).toBeInTheDocument());
  });

  it('pulls a paper onto the canvas as a CitationCardBox and a concept as a QABox', async () => {
    useWorkspaceStore.getState().setReadNextOpen(true);
    const citation = makeSampleSnapshot().boxes.find((b) => b.type === 'citation')!;
    mocked.citationCard.mockResolvedValue({ payload: citation.payload });
    render(<ReadNextBar />);
    const before = useWorkspaceStore.getState().snapshot!.boxes.length;
    const paperRow = screen.getByText('Training deep nets with sublinear memory cost').closest('li')!;
    fireEvent.click(within(paperRow).getByRole('button', { name: /拉到画布/ }));
    await waitFor(() => expect(useWorkspaceStore.getState().snapshot!.boxes.length).toBe(before + 1));
    const added = useWorkspaceStore.getState().snapshot!.boxes.at(-1)!;
    // the card is there at once and the request names it, so the server keeps the answer with the document
    await waitFor(() => expect(mocked.citationCard).toHaveBeenCalledWith('ws_sample', { boxId: added.id, readNextItemId: I.readNext, referenceIndex: 2 }));
    expect(added.type).toBe('citation');
    expect(useWorkspaceStore.getState().ui.goTo).toMatchObject({ kind: 'box', id: added.id });
    // it stands with the card it was noted at, as a paper cited there does
    expect(added).toMatchObject({ homeId: I.foldMethod, page: null });
    expect(useWorkspaceStore.getState().snapshot!.edges.filter((e) => e.targetBoxId === added.id)).toMatchObject([{ sourceBoxId: I.foldMethod, relationType: 'citation_ref' }]);

    const conceptRow = screen.getByText('Online softmax').closest('li')!;
    fireEvent.click(within(conceptRow).getByRole('button', { name: /拉到画布/ }));
    await waitFor(() => expect(useWorkspaceStore.getState().snapshot!.boxes.length).toBe(before + 2));
    const qa = useWorkspaceStore.getState().snapshot!.boxes.at(-1)!;
    expect(qa.type).toBe('qa');
    expect(qa).toMatchObject({ homeId: I.foldClaims, payload: { quote: { text: 'softmax' }, foldSummary: 'Online softmax' } });
    expect(useWorkspaceStore.getState().snapshot!.edges.filter((e) => e.targetBoxId === qa.id)).toEqual([]); // where it stands says it
  });

  it('what it was noted at may be gone: then it stands with the card that is selected, or with nothing', async () => {
    useWorkspaceStore.getState().setReadNextOpen(true);
    act(() => useWorkspaceStore.getState().removeBoxes([I.foldClaims]));
    render(<ReadNextBar />);
    const pull = () => fireEvent.click(within(screen.getByText('Online softmax').closest('li')!).getByRole('button', { name: /拉到画布/ }));
    const last = () => useWorkspaceStore.getState().snapshot!.boxes.at(-1)!;
    act(() => useWorkspaceStore.getState().setSelectedBoxIds([I.foldMethod]));
    pull();
    await waitFor(() => expect(last()).toMatchObject({ type: 'qa', homeId: I.foldMethod, payload: { foldSummary: 'Online softmax' } }));
    expect(last().payload).not.toHaveProperty('quote');
    act(() => useWorkspaceStore.getState().setSelectedBoxIds([]));
    pull();
    await waitFor(() => expect(last()).toMatchObject({ type: 'qa', homeId: null, page: null, payload: { foldSummary: 'Online softmax' } }));
  });

  it('opens a queued paper as a new close-reading workspace and ingests it', async () => {
    useWorkspaceStore.getState().setReadNextOpen(true);
    const fresh = emptySnapshot(createWorkspace('Training deep nets', 'ws_new'));
    mocked.openPaper.mockResolvedValue({ source: { id: 'src_new' }, workspace: fresh.workspace, snapshot: fresh, counts: {} });
    render(<ReadNextBar />);
    fireEvent.click(screen.getByRole('button', { name: /开新精读画布/ }));
    await waitFor(() => expect(mocked.openPaper).toHaveBeenCalledWith({ input: '1604.06174', fromReadNextItemId: I.readNext, parentFolderId: null }));
    await waitFor(() => expect(useWorkspaceStore.getState().snapshot!.workspace.id).toBe('ws_new'));
    await waitFor(() => expect(mocked.ingest).toHaveBeenCalledWith('ws_new', 'src_new', expect.any(Function), expect.any(AbortSignal)));
    expect(mocked.listReadNext).toHaveBeenCalledWith('ws_new');
  });
});

describe('model settings', () => {
  it('shows only the last four characters of a key', () => {
    expect(displayKey('sk-or-v1-abcdef123456')).toBe('****3456');
    expect(displayKey('****3456')).toBe('****3456');
    expect(displayKey(undefined)).toBeUndefined();
  });
});
