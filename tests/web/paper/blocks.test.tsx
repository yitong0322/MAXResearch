// What stands with the cards on the canvas: notes, questions, the figures of the paper, the papers it cites.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox, createTermEntry, unverifiedPaper } from '../../../src/shared/factories';
import type { BoxPayloadMap, ExtraBox, NoteBox, PageSpot, PaperView, QABox, TextLevel, VerifiedPaper, WorkspaceSnapshot } from '../../../src/shared/types';
import { api } from '../../../src/web/api/client';
import { citationFillsInFlight, fillCitationCard } from '../../../src/web/components/shared/citations';
import { useKnowledgeStore } from '../../../src/web/store/knowledgeStore';
import { configureWorkspaceStore, findBox } from '../../../src/web/store/workspaceStore';
import { openPaper, settled, store } from '../../helpers/canvas';
import { cardId, figureId, highlight, makePaper, onPage, type Figure } from '../../helpers/paper';

const qaStream = vi.spyOn(api, 'qaStream');

/** A paper of two cards; the first has the block. */
async function openWith<T extends ExtraBox['type']>(type: T, payload: Partial<BoxPayloadMap[T]> = {}) {
  await openPaper(
    makePaper({
      tree: [{ title: 'A', pages: [1, 3] }, { title: 'B', pages: [4, 6] }],
      extras: (ws) => [createBox<ExtraBox['type']>({ type, workspaceId: ws, id: 'it', homeId: cardId('A'), payload })],
    }),
    'nested',
  );
}
const block = (id = 'it') => document.querySelector<HTMLElement>(`[data-box-id="${id}"]`)!;
const pick = async (id = 'it') => {
  act(() => store().setSelectedBoxIds([id]));
  await settled();
};

describe('a note', () => {
  const open = (markdownContent = '**自己的理解** $x^2$\n\n- [ ] 复习例题 3.4') => openWith('note', { markdownContent, tags: ['复习'] });
  const payload = () => (findBox(store(), 'it') as NoteBox).payload;
  const write = () => fireEvent.doubleClick(block().querySelector('[data-note-content]')!);
  const editor = () => within(block()).getByRole('textbox', { name: '编辑笔记' });

  it('is Markdown with formulas, and has its tags', async () => {
    await open();
    expect(block().querySelector('strong')).toHaveTextContent('自己的理解');
    expect(block().querySelector('.katex')).not.toBeNull();
    expect(within(block()).getByText('复习')).toBeInTheDocument();
  });

  it('a double click is for writing; leaving keeps what is written, as one step to undo', async () => {
    await open();
    write();
    fireEvent.change(editor(), { target: { value: '# 新标题' } });
    fireEvent.blur(editor());
    expect(block().querySelector('h1')).toHaveTextContent('新标题');
    act(() => store().undo());
    expect(payload().markdownContent).toContain('自己的理解');
    expect(store().canUndo()).toBe(false);
  });

  it('Escape is done with it as well: what is written is never thrown away', async () => {
    await open();
    write();
    fireEvent.change(editor(), { target: { value: '想到一半 [[SIFT]]' } });
    fireEvent.keyDown(editor(), { key: 'Escape' });
    expect(payload()).toMatchObject({ markdownContent: '想到一半 [[SIFT]]', wikilinks: ['SIFT'] });
    expect(within(block()).queryByRole('textbox')).toBeNull();
  });

  it('but not while an input method is at work: there it only gives up a word', async () => {
    await open();
    write();
    fireEvent.change(editor(), { target: { value: 'jieguo' } });
    fireEvent.keyDown(editor(), { key: 'Escape', isComposing: true });
    expect(editor()).toHaveValue('jieguo');
  });

  it('[[ offers the papers and terms there are; what is linked is kept with it', async () => {
    for (const ask of ['getGlobalDictionary', 'listWorkspaces'] as const) {
      const spy = vi.spyOn(api, ask).mockRejectedValue(new Error('offline'));
      onTestFinished(() => spy.mockRestore());
    }
    useKnowledgeStore.setState({ paperItems: [{ entry: createTermEntry({ id: 't', canonicalTerm: 'Tiling', intuitionZh: '分块' }), link: null }] });
    onTestFinished(() => useKnowledgeStore.setState({ paperItems: [] }));
    await open('');
    write();
    fireEvent.change(editor(), { target: { value: '看 [[Ti' } });
    fireEvent.click(await within(block()).findByRole('option', { name: /Tiling/ }));
    expect(editor()).toHaveValue('看 [[Tiling]]');
    fireEvent.blur(editor());
    expect(payload()).toMatchObject({ markdownContent: '看 [[Tiling]]', wikilinks: ['Tiling'] });
    expect(block().querySelector('.mx-wikilink')).toHaveTextContent('Tiling');
  });

  it('an empty one says how to begin', async () => {
    await open(' ');
    expect(block()).toHaveTextContent('双击开始写');
  });

  it('a click on a task ticks it', async () => {
    await open();
    fireEvent.click(block().querySelector('input[type="checkbox"]')!);
    expect(payload().markdownContent).toContain('- [x] 复习例题 3.4');
  });

  it('the picked one can have another of the nine colours; they stand beside it, so it stays as large as it is', async () => {
    await open();
    expect(screen.queryByRole('radiogroup', { name: '便签颜色' })).toBeNull();
    await pick();
    expect(within(block()).queryByRole('radiogroup')).toBeNull();
    const colors = within(screen.getByRole('toolbar', { name: '这张卡片' })).getByRole('radiogroup', { name: '便签颜色' });
    expect(within(colors).getAllByRole('radio')).toHaveLength(9);
    fireEvent.click(within(colors).getByRole('radio', { name: '紫色' }));
    expect(within(colors).getByRole('radio', { name: '紫色' })).toHaveAttribute('aria-checked', 'true');
    expect(payload().colorTheme).toBe('purple');
    expect(block().style.background).toContain('--sk-purple-surface');
  });
});

describe('a question', () => {
  const asked = [
    { id: 'm1', role: 'user' as const, content: '为什么梯度要平行？', createdAt: '' },
    { id: 'm2', role: 'assistant' as const, content: '因为方向导数为 **0**。', createdAt: '' },
  ];
  const open = (more: Partial<BoxPayloadMap['qa']> = {}) => openWith('qa', { quote: onPage(2, '引入新变量 λ'), messages: asked, ...more });
  const messages = () => (findBox(store(), 'it') as QABox).payload.messages;
  const field = () => within(block()).getByRole('textbox', { name: '追问内容' });
  const send = () => fireEvent.click(within(block()).getByRole('button', { name: '发送' }));

  beforeEach(() => void qaStream.mockReset());

  it('shows the words it is about, the question and the answer', async () => {
    await open();
    expect(within(block()).getByRole('button', { name: '引入新变量 λ' })).toBeInTheDocument();
    expect(block()).toHaveTextContent('为什么梯度要平行？');
    expect(block().querySelector('strong')).toHaveTextContent('0');
  });

  it('one that is answered has a line to ask more only when it is picked; an empty one always', async () => {
    await open();
    expect(within(block()).queryByRole('textbox')).toBeNull();
    await pick();
    expect(field()).toHaveAttribute('placeholder', '继续追问…');
    act(() => store().updateBoxPayload<'qa'>('it', { messages: [] }));
    act(() => store().setSelectedBoxIds([]));
    await settled();
    expect(field()).toHaveAttribute('placeholder', '针对引用内容提个问题吧');
  });

  it('saves first, shows the answer as it comes, and keeps question and answer together as one step', async () => {
    const save = vi.fn(async () => {});
    let emit!: Parameters<typeof api.qaStream>[2];
    let finish!: () => void;
    qaStream.mockImplementation((_ws, _body, onEvent) => {
      emit = onEvent;
      return new Promise<void>((resolve) => (finish = resolve));
    });
    await open();
    configureWorkspaceStore({ save });
    act(() => store().updateBoxPayload<'fold'>(cardId('B'), { title: '改过' })); // something not saved yet
    await pick();
    fireEvent.change(field(), { target: { value: '能举个例子吗？' } });
    send();
    await waitFor(() => expect(qaStream).toHaveBeenCalledWith('ws_paper', { qaBoxId: 'it', question: '能举个例子吗？' }, expect.any(Function)));
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(qaStream.mock.invocationCallOrder[0]);
    expect(block()).toHaveTextContent('能举个例子吗？');
    expect(block()).toHaveTextContent('思考中…');
    act(() => emit({ type: 'delta', text: '例如在圆' }));
    act(() => emit({ type: 'delta', text: '上求最值。' }));
    expect(block()).toHaveTextContent('例如在圆上求最值。');
    expect(messages()).toHaveLength(2);
    act(() => emit({ type: 'done', text: '例如在圆上求最值。' }));
    await act(async () => finish());
    expect(messages().slice(2)).toEqual([expect.objectContaining({ role: 'user', content: '能举个例子吗？' }), expect.objectContaining({ role: 'assistant', content: '例如在圆上求最值。' })]);
    act(() => store().undo());
    expect(messages()).toHaveLength(2);
  });

  it('says why there is no answer, and has the question ready to be sent again', async () => {
    qaStream.mockImplementation(async (_ws, _body, onEvent) => onEvent({ type: 'error', code: 'NO_MODEL_CONFIGURED', message: '还没有配置强模型' }));
    await open();
    await pick();
    fireEvent.change(field(), { target: { value: '再解释一下' } });
    send();
    expect(await within(block()).findByRole('alert')).toHaveTextContent('还没有配置强模型');
    expect(field()).toHaveValue('再解释一下');
    expect(messages()).toHaveLength(2);
  });

  const lookElsewhere = async () => {
    for (const view of ['tree', 'nested'] as const) {
      act(() => store().setView(view));
      await settled();
    }
  };

  it('one that is written but not sent is kept with the document; it is no step to undo', async () => {
    await open({ messages: [] });
    fireEvent.change(field(), { target: { value: '等会儿再问' } });
    fireEvent.blur(field());
    expect((findBox(store(), 'it') as QABox).payload.draft).toBe('等会儿再问');
    expect(store().canUndo()).toBe(false);
    await lookElsewhere();
    expect(field()).toHaveValue('等会儿再问');
  });

  it('goes on while one looks at something else: the answer so far is there again, and so is what went wrong', async () => {
    let emit!: Parameters<typeof api.qaStream>[2];
    let finish!: () => void;
    qaStream.mockImplementation((_ws, _body, onEvent) => {
      emit = onEvent;
      return new Promise<void>((resolve) => (finish = resolve));
    });
    await open({ messages: [] });
    fireEvent.change(field(), { target: { value: '再解释一下' } });
    send();
    await waitFor(() => expect(qaStream).toHaveBeenCalled());
    act(() => emit({ type: 'delta', text: '因为两条' }));
    await lookElsewhere();
    expect(block()).toHaveTextContent('再解释一下因为两条');
    expect(field()).toBeDisabled();
    act(() => store().setView('tree'));
    await settled();
    act(() => emit({ type: 'error', code: 'INTERNAL', message: '网络断了' }));
    await act(async () => finish());
    act(() => store().setView('nested'));
    await settled();
    expect(within(block()).getByRole('alert')).toHaveTextContent('网络断了');
    expect(field()).toHaveValue('再解释一下');
  });

  it('an answer that comes while another document is open is in its own when that is open again', async () => {
    let finish!: () => void;
    qaStream.mockImplementation((_ws, _body, onEvent) => new Promise<void>((resolve) => (finish = () => (onEvent({ type: 'done', text: '到了。' }), resolve()))));
    const save = vi.fn(async (_s: WorkspaceSnapshot) => {});
    await open({ messages: [] });
    configureWorkspaceStore({ save });
    fireEvent.change(field(), { target: { value: '到了没有？' } });
    send();
    await waitFor(() => expect(qaStream).toHaveBeenCalled());
    const own = save.mock.lastCall![0];
    const other = makePaper({ tree: [{ title: 'C', pages: [1, 3] }] });
    other.workspace.id = 'ws_other';
    act(() => store().loadSnapshot(other));
    await act(async () => finish());
    expect(store().snapshot).toBe(other);
    act(() => store().loadSnapshot(own));
    await settled();
    expect(messages().map((m) => m.content)).toEqual(['到了没有？', '到了。']);
    expect((findBox(store(), 'it') as QABox).payload.draft).toBeUndefined();
  });

  it('a question that failed before the paper was closed still says so; what was said in short stands above', async () => {
    await open({ foldSummary: '平行是一阶条件', status: 'error', errorMessage: '连接断开' });
    expect(block()).toHaveTextContent('小结：平行是一阶条件');
    expect(within(block()).getByRole('alert')).toHaveTextContent('连接断开');
  });

  it('Enter sends it; Shift+Enter, and the Enter that picks a Chinese word, do not', async () => {
    qaStream.mockReturnValue(new Promise(() => {}));
    await open();
    await pick();
    fireEvent.change(field(), { target: { value: '为什么' } });
    fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    expect(block()).not.toHaveTextContent('思考中…');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(block()).toHaveTextContent('思考中…');
    await settled();
  });

  it('a long answer shows its beginning, and all of it when asked', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(900);
    onTestFinished(() => height.mockRestore());
    await open();
    const answer = () => block().querySelector<HTMLElement>('.mx-answer')!;
    expect(answer()).toHaveAttribute('data-cut', 'true');
    fireEvent.click(within(block()).getByRole('button', { name: '展开全文' }));
    expect(answer()).toHaveAttribute('data-cut', 'false');
    expect(within(block()).getByRole('button', { name: '收起' })).toBeInTheDocument();
    expect(store().ui.selectedBoxIds).toEqual([]); // reading on does not pick it
  });

  it('分叉: another question from the same place, with the same card, ready to be written', async () => {
    await open();
    expect(within(block()).queryByRole('button', { name: '分叉' })).toBeNull();
    await pick();
    fireEvent.click(within(block()).getByRole('button', { name: '分叉' }));
    await settled();
    const fork = store().snapshot!.boxes.at(-1) as QABox;
    expect(fork).toMatchObject({ homeId: cardId('A'), payload: { parentQABoxId: 'it', quote: { page: 2, text: '引入新变量 λ' }, messages: [] } });
    expect(block(fork.id)).toHaveTextContent('分支');
    expect(within(block(fork.id)).getByRole('textbox', { name: '追问内容' })).toHaveFocus();
  });
});

describe('the words something is about', () => {
  const spot = (page: number): PageSpot => ({ sourceId: 'src', page, y: 0.2 });
  const open = (view: PaperView, payload: Partial<BoxPayloadMap['note']> = {}, stands: Partial<Pick<NoteBox, 'homeId' | 'page'>> = { page: spot(2) }) =>
    openPaper(
      makePaper({
        tree: [{ title: 'A', pages: [1, 3] }, { title: 'B', pages: [4, 6] }],
        extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'it', ...stands, payload: { markdownContent: '考过', colorTheme: 'green', quote: onPage(2, '两个特征值'), ...payload } })],
      }),
      view,
    );
  const said = (name = '两个特征值') => within(block()).queryByRole('button', { name });

  it('a note on words is an annotation, and has them in its colour', async () => {
    await open('nested');
    expect(block().querySelector('.mx-block-head')).toHaveTextContent('批注');
    expect(said()!.style.borderColor).toBe('var(--sk-green-mid)');
    act(() => store().updateBoxPayload<'note'>('it', { quote: undefined }));
    expect(block().querySelector('.mx-block-head')).toHaveTextContent('我的笔记');
    expect(said()).toBeNull();
  });

  it('they lead to their page in 通读, and light up there', async () => {
    await open('nested');
    fireEvent.click(said()!);
    expect(store().snapshot!.workspace.view).toBe('read');
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: onPage(2, '两个特征值') });
    expect(store().ui.selectedBoxIds).toEqual([]);
  });

  it('those of a card or an answer lead to it, in the view that is open', async () => {
    await open('nested', { quote: { text: '两个特征值', boxId: cardId('B'), ranges: [] } });
    fireEvent.click(said()!);
    expect(store().snapshot!.workspace.view).toBe('nested');
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: cardId('B') });
  });

  it('have the formulas of the original, which a page has only as letters', async () => {
    const paper = makePaper({
      tree: [{ title: 'A', pages: [1, 1], card: { paragraphs: [{ sourceParagraphIndex: 0, kind: 'text', text: 'The loss $\\lambda_t$ decays.', pageNumber: 1, sentences: [] }] } }],
      extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'it', homeId: cardId('A'), payload: { quote: onPage(1, 'loss λt decays') } })],
    });
    await openPaper(paper, 'nested');
    expect(block().querySelector('.mx-quote .katex')).not.toBeNull();
  });

  it('what is framed on a page has no words of its own: it says where it is', async () => {
    await open('nested', { quote: { ...onPage(2, 'axis 0.1 0.2'), region: true } });
    expect(said('第 2 页上框出的一块')).not.toBeNull();
  });

  it('are not said again beside their page, but where the note was carried to another one', async () => {
    const shown = await open('read');
    expect(said()).toBeNull();
    shown.unmount();
    await open('read', {}, { page: spot(3) });
    expect(said()).not.toBeNull();
  });

  it('nor under a card that stands beside their page', async () => {
    const shown = await open('read', { quote: onPage(1, 'words of A') }, { homeId: cardId('A') });
    expect(said('words of A')).toBeNull();
    shown.unmount();
    await open('read', { quote: onPage(3, 'words of A') }, { homeId: cardId('A') }); // the card is beside page 1
    expect(said('words of A')).not.toBeNull();
  });

  it('nor beside the text they are in, where a paper has no pages', async () => {
    const quote = { text: 'two eigenvalues', boxId: cardId('A'), ranges: [{ paragraphIndex: 0, start: 0, end: 15 }] };
    const paper = (homeId: string) =>
      makePaper({
        kind: 'arxiv', pageCount: null, tree: [{ title: 'A', text: ['two eigenvalues are large'] }, { title: 'B', text: ['another'] }],
        extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'it', homeId, payload: { quote } })],
      });
    const shown = await openPaper(paper(cardId('A')));
    expect(said('two eigenvalues')).toBeNull();
    shown.unmount();
    await openPaper(paper(cardId('B')));
    expect(said('two eigenvalues')).not.toBeNull();
  });
});

describe('a figure', () => {
  const ID = figureId('Fig. 3');
  /** On page 1, beside the card about it; what it bears on comes after another card. */
  const fig = (payload: Figure['payload'] = {}): Figure => ({ label: 'Fig. 3', page: 1, home: 'A', proves: [['B', 'supports_claim']], payload });
  const open = (payload?: Figure['payload'], view: PaperView = 'nested', level: TextLevel = 'full') =>
    openPaper(makePaper({ tree: [{ title: 'A', pages: [1, 2] }, { title: 'M', pages: [3, 3] }, { title: 'B', pages: [4, 6] }], figures: [fig(payload)] }), view, level);
  const shown = () => block(ID);
  const large = () => within(shown()).getByRole('button', { name: '打开 Fig. 3' });

  it('beside its page: its number, what it shows and what it bears on; its picture is on the page', async () => {
    await open({}, 'read');
    expect(shown()).toHaveTextContent('图Fig. 3');
    expect(shown()).toHaveTextContent('Fig. 3 说明的事。');
    expect(shown().querySelector('.mx-tag')).toHaveTextContent('实验数据支撑 → B');
    expect(shown().querySelector('img')).toBeNull();
    expect(within(shown()).queryByRole('button', { name: /^查看原文/ })).toBeNull();
    fireEvent.click(large());
    expect(store().ui.openBoxId).toBe(ID);
  });

  it('in 嵌套框: with its picture, which opens large, and the page it is on', async () => {
    await open();
    expect(large().querySelector('img')).toHaveAttribute('src', '/figures/Fig. 3');
    fireEvent.click(within(shown()).getByRole('button', { name: '查看原文 P.1' }));
    expect(store().ui.pdfPreview).toMatchObject({ sourceId: 'src', page: 1 });
    expect(store().ui.openBoxId).toBeNull();
    fireEvent.click(large());
    expect(store().ui.openBoxId).toBe(ID);
  });

  it('in a paper without pages it has its picture in 通读 as well', async () => {
    await openPaper(makePaper({ kind: 'arxiv', pageCount: null, tree: [{ title: 'A', text: ['The words.'] }], figures: [{ label: 'Fig. 3', page: null, home: 'A' }] }));
    expect(large().querySelector('img')).toHaveAttribute('src', '/figures/Fig. 3');
  });

  it('a table that came as data is drawn as a table, with its formulas', async () => {
    await open({ kind: 'table', imageUrl: null, structuredData: { columns: ['方法', '$AP_{50}$'], rows: [['Ours', '39.8']] } });
    expect(shown()).toHaveTextContent('表Fig. 3');
    expect(within(large()).getByText('39.8')).toBeInTheDocument();
    expect(large().querySelector('th .katex')).not.toBeNull();
  });

  it('a picture that is missing or does not load is said to be', async () => {
    await open();
    expect(large()).toHaveAttribute('data-empty', 'false');
    fireEvent.error(large().querySelector('img')!);
    expect(large()).toHaveTextContent('图片没有加载出来');
    act(() => store().updateBoxPayload<'figure_table'>(ID, { imageUrl: null }));
    expect(large()).toHaveTextContent('没有提取到这张图的图片');
    expect(large()).toHaveAttribute('data-empty', 'true'); // a line, not a frame around nothing
    act(() => store().updateBoxPayload<'figure_table'>(ID, { status: 'pending' }));
    expect(large()).toHaveTextContent('正在截取图表…');
    expect(large()).toHaveAttribute('data-empty', 'false'); // room for the picture that is coming
  });

  it('what is marked in its caption stands under it, and leads to where it is on the page; not beside that page', async () => {
    const paper = () => makePaper({ tree: [{ title: 'A', pages: [1, 2] }], figures: [fig()], extras: (ws) => [highlight(ws, 'h', onPage(1, 'caption of Fig. 3'), 'green')] });
    const list = () => within(shown()).queryByRole('list', { name: '我的标记' });
    const nested = await openPaper(paper(), 'nested', 'full');
    fireEvent.click(within(list()!).getByRole('button', { name: /caption of Fig. 3/ }));
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: { page: 1, text: 'caption of Fig. 3' } });
    nested.unmount();
    await openPaper(paper());
    expect(list()).toBeNull();
  });

  it('one that failed says why, and is made again when asked', async () => {
    const regenerate = vi.spyOn(api, 'regenerateBox');
    onTestFinished(() => regenerate.mockRestore());
    await open({ status: 'error', errorMessage: '模型超时' });
    regenerate.mockResolvedValue({ writing: { status: 'ready', keyTakeawayZh: '重新写好的结论。' } });
    expect(within(shown()).getByRole('alert')).toHaveTextContent('生成失败：模型超时');
    fireEvent.click(within(shown()).getByRole('button', { name: '一键重试' }));
    await waitFor(() => expect(shown()).toHaveTextContent('重新写好的结论。'));
    expect(regenerate).toHaveBeenCalledWith('ws_paper', ID, {});
  });

  it('a note or a question made from it stands with it', async () => {
    await open();
    await pick(ID);
    const actions = screen.getByRole('toolbar', { name: '这张卡片' });
    expect(within(actions).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['打开', '笔记', '追问', '连线', '删除']);
    fireEvent.click(within(actions).getByRole('button', { name: '笔记' }));
    await settled();
    const note = store().snapshot!.boxes.at(-1)!;
    expect(note).toMatchObject({ type: 'note', homeId: ID });
    expect(block(note.id)).not.toBeNull();
    await pick(ID);
    fireEvent.click(within(screen.getByRole('toolbar', { name: '这张卡片' })).getByRole('button', { name: '追问' }));
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ type: 'qa', homeId: ID, payload: { parentQABoxId: null } });
  });
});

describe('a cited paper', () => {
  const meta = { title: 'PCA-SIFT: a more distinctive representation', authors: ['Yan Ke', 'Rahul Sukthankar'], year: 2004, venue: 'CVPR', doi: null, arxivId: null, url: null, abstract: null };
  const paper = (more: Partial<VerifiedPaper> = {}): VerifiedPaper => ({ ...unverifiedPaper(meta), verificationStatus: 'verified', matchedBy: 'crossref', ...more });
  const open = (payload: Partial<BoxPayloadMap['citation']> = {}) => openWith('citation', { referenceIndex: 5, paper: paper(), status: 'ready', comparisonWithCurrentZh: '本文用 **64 维** 描述子，它用 36 维。\n\n第二段。', ...payload });

  it('its number in the references, its title, who wrote it, whether that was checked, and how this paper compares; it opens large', async () => {
    await open();
    expect(block()).toHaveTextContent('引用 [5]');
    expect(within(block()).getByText('已核验')).toBeInTheDocument();
    expect(block()).toHaveTextContent('PCA-SIFT: a more distinctive representation');
    expect(block()).toHaveTextContent('Yan Ke, Rahul Sukthankar · 2004 · CVPR');
    expect(block()).toHaveTextContent('本文用 64 维 描述子，它用 36 维。');
    expect(block()).not.toHaveTextContent('第二段');
    fireEvent.click(block());
    expect(store().ui.openBoxId).toBe('it');
  });

  it('what was only read in the list of references is not given out as checked', async () => {
    await open({ paper: unverifiedPaper({ ...meta, title: '', authors: [], year: null, venue: null }), comparisonWithCurrentZh: '' });
    expect(within(block()).getByText('外部元数据待联网核验')).toBeInTheDocument();
    expect(block()).toHaveTextContent('（参考文献未给出标题）');
    expect(block()).toHaveTextContent('作者与年份未知');
  });

  it('one that was retracted says so before anything else', async () => {
    await open({ paper: paper({ retracted: true }) });
    expect(within(block()).getByText('已撤稿')).toBeInTheDocument();
  });

  it('says that it is being looked up only while this window waits for that', async () => {
    const ask = vi.spyOn(api, 'citationCard').mockReturnValue(new Promise(() => {}));
    onTestFinished(() => {
      ask.mockRestore();
      citationFillsInFlight.clear();
    });
    await open({ status: 'pending', comparisonWithCurrentZh: '' }); // as it was saved when the app was closed
    expect(block()).toHaveTextContent('点开生成对比');
    act(() => void fillCitationCard('it'));
    expect(block()).toHaveTextContent('正在对比两篇论文…');
  });

  it('a note made from it stands with it', async () => {
    await open();
    await pick();
    fireEvent.click(within(screen.getByRole('toolbar', { name: '这张卡片' })).getByRole('button', { name: '笔记' }));
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ type: 'note', homeId: 'it' });
  });
});
