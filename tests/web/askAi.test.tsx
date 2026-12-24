// 问 AI: a question typed into search is answered in the chat on the right, sentence by sentence from the paper's
// pages, each with the pages it comes from; the answers are kept with the paper, and one can be pinned to the canvas.
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../helpers/flights')).arrivingAtOnce(await original()));

import { answerContent, type AskExcerpt, type AskRecord, type AskStreamEvent } from '../../src/shared/ask';
import { createBox } from '../../src/shared/factories';
import type { QABox, WorkspaceSnapshot } from '../../src/shared/types';
import { api } from '../../src/web/api/client';
import { ChatSidebar } from '../../src/web/components/panels/ChatSidebar';
import { GlobalSearchModal } from '../../src/web/components/panels/GlobalSearchModal';
import { PdfDrawer } from '../../src/web/components/pdf/PdfDrawer';
import * as measure from '../../src/web/components/paper/measure';
import { useLitLines } from '../../src/web/components/pdf/litWords';
import { askAi, closeAsk, openAsk, useAskAi } from '../../src/web/store/askAi';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, findBox, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { openPaper, settled } from '../helpers/canvas';
import { setWindowSize } from '../helpers/windowSize';
import { cardId, figureId, makePaper, nodeId } from '../helpers/paper';

const askStream = vi.spyOn(api, 'askStream');
const chatStream = vi.spyOn(api, 'chatStream');
const store = () => useWorkspaceStore.getState();

const EXCERPTS: AskExcerpt[] = [
  { documentId: 'ws_paper', sourceId: 'src', page: 3, cardId: cardId('梯度下降'), text: '梯度下降沿负梯度方向更新参数。' },
  { documentId: 'ws_paper', sourceId: 'src', page: 4, cardId: cardId('梯度下降'), text: '学习率太大会发散。' },
];
const ANSWER = '学习率太大会发散。[#2]\n<outside>\n可以先用 warmup 让学习率慢慢变大。';

const paper = (more: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot => ({
  ...makePaper({ tree: [{ title: '引言', pages: [1, 2] }, { title: '优化', kids: [{ title: '梯度下降', pages: [3, 4] }, { title: '为什么要归一化', pages: [5, 5] }] }] }),
  ...more,
});

const record = (question: string): AskRecord => ({
  id: `ask ${question}`,
  question,
  scope: { documentIds: ['ws_paper'], sectionId: null },
  answer: { excerpts: [EXCERPTS[1]], said: [{ text: '学习率太大会发散。', from: [0] }], outside: [] },
  createdAt: '2026-12-20T00:00:00.000Z',
});

function load(snapshot = paper()) {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(snapshot);
  useAskAi.setState({ pending: [], lit: null, focus: 0 });
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS, chatOpen: false });
}

/** The chat, there while it is shown, as in the app. */
function Chat() {
  return useSidebarPrefs((s) => s.chatOpen) ? <ChatSidebar /> : null;
}

/** Search, the chat and the original, as in the app. */
function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <GlobalSearchModal open={open} onClose={() => setOpen(false)} />
      <Chat />
      <PdfDrawer top={60} bottom={60} />
    </>
  );
}

const type = (value: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
const options = () => screen.getAllByRole('option');
const drawer = () => screen.getByRole('complementary', { name: '问 AI' });

/** The model answers with these events when asked. */
const answering = (...events: AskStreamEvent[]) => askStream.mockImplementation(async (_body, onEvent) => events.forEach(onEvent));
const answered = (text = ANSWER, excerpts = EXCERPTS) => answering({ type: 'excerpts', excerpts }, { type: 'delta', text: text.slice(0, 9) }, { type: 'delta', text: text.slice(9) }, { type: 'done', text });

beforeEach(() => {
  askStream.mockReset();
  chatStream.mockReset();
  setWindowSize(1440, 920);
  load();
});

describe('a question typed into search', () => {
  it('is asked of the AI, first of what is found; Enter asks it', async () => {
    answered();
    render(<Harness />);
    type('学习率太大会怎样？');
    expect(options()[0]).toHaveTextContent('问 AI');
    expect(options()[0]).toHaveTextContent('学习率太大会怎样？');
    expect(options()[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    await waitFor(() => expect(askStream).toHaveBeenCalledWith({ question: '学习率太大会怎样？', scope: { documentIds: ['ws_paper'], sectionId: null } }, expect.any(Function)));
    expect(screen.queryByRole('dialog', { name: '全局搜索' })).toBeNull();
    expect(drawer()).toHaveTextContent('学习率太大会怎样？');
  });

  it('once asked, is not there to be asked again by mistake the next time search opens', async () => {
    answered();
    const { rerender } = render(<GlobalSearchModal open onClose={() => {}} />);
    type('学习率太大会怎样？');
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(1));
    rerender(<GlobalSearchModal open={false} onClose={() => {}} />);
    rerender(<GlobalSearchModal open onClose={() => {}} />);
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(options()[0]).toHaveTextContent('问答记录');
  });

  it('comes before what is found of it, too', () => {
    render(<Harness />);
    type('为什么要归一化');
    expect(options()[0]).toHaveTextContent('问 AI');
    expect(options()[1]).toHaveTextContent('为什么要归一化');
    expect(options().filter((o) => o.textContent!.includes('问 AI'))).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'ArrowDown' });
    expect(options()[1]).toHaveAttribute('aria-selected', 'true');
  });

  it('words that are none are looked for; found nowhere, they can still be asked', () => {
    render(<Harness />);
    type('梯度');
    expect(options().length).toBeGreaterThan(0);
    expect(screen.queryByRole('option', { name: /问 AI/ })).toBeNull();
    type('动量法的直觉');
    expect(screen.getByRole('listbox')).toHaveTextContent('没有找到「动量法的直觉」');
    expect(options()).toHaveLength(1);
    expect(options()[0]).toHaveTextContent('问 AI');
    expect(options()[0]).toHaveAttribute('aria-selected', 'true');
  });

  it('is about the part 只看 shows, where only a part is shown', async () => {
    answered();
    act(() => store().setBranch(nodeId('优化')));
    render(<Harness />);
    type('梯度下降是什么？');
    expect(options()[0]).toHaveTextContent('只看 优化');
    fireEvent.click(options()[0]);
    await waitFor(() => expect(askStream).toHaveBeenCalledWith(expect.objectContaining({ scope: { documentIds: ['ws_paper'], sectionId: nodeId('优化') } }), expect.any(Function)));
  });

  it('is not offered where there is nothing to ask about', () => {
    load(paper({ sources: [], boxes: [] }));
    render(<Harness />);
    type('学习率太大会怎样？');
    expect(screen.queryByRole('option', { name: /问 AI/ })).toBeNull();
  });
});

describe('the answer', () => {
  const ask = async (question = '学习率太大会怎样？') => {
    render(<Harness />);
    type(question);
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    await waitFor(() => expect(askStream).toHaveBeenCalled());
    await settled();
  };

  it('is a sentence for each thing it says, with the page it comes from; what the paper does not say is apart', async () => {
    answered();
    await ask();
    const said = within(drawer()).getByRole('list', { name: '论文里的回答' });
    expect(said).toHaveTextContent('学习率太大会发散。');
    expect(within(said).getByRole('button', { name: 'P.4' })).toBeInTheDocument();
    const outside = within(drawer()).getByRole('list', { name: '论文外补充' });
    expect(outside).toHaveTextContent('warmup');
    expect(within(outside).queryByRole('button', { name: /P\./ })).toBeNull();
  });

  it('comes as it is written: first while the pages are looked for, a page only once its number is whole', async () => {
    let emit!: (e: AskStreamEvent) => void;
    let finish!: () => void;
    askStream.mockImplementation((_body, onEvent) => {
      emit = onEvent;
      return new Promise<void>((resolve) => (finish = resolve));
    });
    await ask();
    act(() => emit({ type: 'picking' }));
    // the steps: its pages are being looked for
    expect(within(drawer()).getByRole('list', { name: '进度' }).querySelector('[data-step="pages"]')).toHaveAttribute('data-state', 'running');
    act(() => emit({ type: 'excerpts', excerpts: EXCERPTS }));
    act(() => emit({ type: 'delta', text: '梯度下降沿负梯度方向更新参数。[#1' }));
    expect(drawer()).toHaveTextContent('梯度下降沿负梯度方向更新参数。');
    expect(drawer()).not.toHaveTextContent('[#');
    expect(within(drawer()).queryByRole('button', { name: 'P.3' })).toBeNull();
    act(() => emit({ type: 'delta', text: ']' }));
    expect(within(drawer()).getByRole('button', { name: 'P.3' })).toBeInTheDocument();
    act(() => emit({ type: 'done', text: '梯度下降沿负梯度方向更新参数。[#1]' }));
    await act(async () => finish());
    expect(store().snapshot!.asked).toHaveLength(1);
  });

  it('is kept with the paper, with only the pages it names; that is no step to undo', async () => {
    answered();
    await ask();
    const [kept] = store().snapshot!.asked!;
    expect(kept).toMatchObject({ question: '学习率太大会怎样？', scope: { documentIds: ['ws_paper'], sectionId: null } });
    expect(kept.answer).toEqual({ excerpts: [EXCERPTS[1]], said: [{ text: '学习率太大会发散。', from: [0] }], outside: ['可以先用 warmup 让学习率慢慢变大。'] });
    expect(store().canUndo()).toBe(false);
  });

  it('stays when what was done before it is undone', async () => {
    act(() => store().change((s) => ({ ...s, boxes: s.boxes.slice(1) })));
    answered();
    await ask();
    act(() => store().undo());
    expect(store().snapshot!.boxes).toHaveLength(paper().boxes.length);
    expect(store().snapshot!.asked).toHaveLength(1);
  });

  it('goes to its paper when another one is open by then', async () => {
    let finish!: () => void;
    askStream.mockImplementation((_body, onEvent) => new Promise<void>((resolve) => (finish = () => (onEvent({ type: 'excerpts', excerpts: EXCERPTS }), onEvent({ type: 'done', text: ANSWER }), resolve()))));
    await ask();
    act(() => store().loadSnapshot({ ...paper(), workspace: { ...paper().workspace, id: 'ws_other' } }));
    await act(async () => finish());
    expect(store().snapshot!.asked).toBeUndefined();
    expect(screen.queryByRole('dialog', { name: '问 AI' })).toBeNull();
    act(() => store().loadSnapshot(paper()));
    await settled();
    expect(store().snapshot!.asked).toHaveLength(1);
  });

  it('a page it comes from opens in the original, where the words it comes from light up', async () => {
    answered();
    await ask();
    fireEvent.click(within(drawer()).getByRole('button', { name: 'P.4' }));
    expect(store().ui.pdfPreview).toEqual({ sourceId: 'src', page: 4 });
    expect(useAskAi.getState().lit).toMatchObject({ sourceId: 'src', page: 4, texts: ['学习率太大会发散。'] });
    expect(screen.getByRole('dialog', { name: '原文 PDF 第 4 页' })).toBeInTheDocument();
  });

  it('of a file without pages, leads to the words it comes from in their card', () => {
    const text = '学习率决定每一步走多远。';
    const answer = { excerpts: [{ documentId: 'ws_paper', sourceId: 'src', page: null, cardId: cardId('定义'), text }], said: [{ text: '学习率决定步长。', from: [0] }], outside: [] };
    load({ ...makePaper({ kind: 'arxiv', pageCount: null, tree: [{ title: '定义', text: ['梯度是函数增长最快的方向。', text] }] }), asked: [{ ...record('学习率是什么？'), answer }] });
    act(() => useSidebarPrefs.getState().setChatOpen(true));
    render(<ChatSidebar />);
    fireEvent.click(within(drawer()).getByRole('button', { name: '原文' }));
    expect(store().ui.pdfPreview).toBeNull();
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: { text, boxId: cardId('定义'), ranges: [{ paragraphIndex: 1, start: 0, end: text.length }] } });
  });

  it('says why there is none, and is asked again', async () => {
    answering({ type: 'error', code: 'NO_MODEL_CONFIGURED', message: '还没有配置强模型' });
    await ask();
    expect(within(drawer()).getByRole('alert')).toHaveTextContent('还没有配置强模型');
    answered();
    fireEvent.click(within(drawer()).getByRole('button', { name: '重试' }));
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(1));
    expect(askStream).toHaveBeenCalledTimes(2);
    expect(within(drawer()).queryByRole('alert')).toBeNull();
  });

  it('a question asked in the chat goes on from the ones before it, with the canvas as it is', async () => {
    load(paper({ asked: [record('学习率太大会怎样？')] }));
    chatStream.mockImplementation(async (_body, onEvent) => [{ type: 'excerpts', excerpts: EXCERPTS }, { type: 'done', text: ANSWER }].forEach((e) => onEvent(e as AskStreamEvent)));
    render(<ChatSidebar />);
    const field = within(drawer()).getByRole('textbox', { name: '问 AI' });
    fireEvent.change(field, { target: { value: '那太小呢？' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() =>
      expect(chatStream).toHaveBeenCalledWith(
        {
          question: '那太小呢？',
          scope: { documentIds: ['ws_paper'], sectionId: null },
          before: [{ question: '学习率太大会怎样？', answer: answerContent(record('').answer, record('').scope) }],
          canvas: expect.objectContaining({ title: store().snapshot!.workspace.title, cards: expect.arrayContaining([expect.objectContaining({ id: cardId('梯度下降') })]) }),
        },
        expect.any(Function),
      ),
    );
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(2));
  });
});

describe('a figure an answer comes from', () => {
  const crop = { x: 0.1, y: 0.2, w: 0.5, h: 0.3 };
  const about = (page: number | null): WorkspaceSnapshot => {
    const excerpt = { documentId: 'ws_paper', sourceId: 'src', page, cardId: figureId('Figure 2'), text: 'Figure 2: Training loss.' };
    const base = makePaper({ tree: [{ title: '实验', pages: [5, 6] }], figures: [{ label: 'Figure 2', page, home: '实验', payload: { cropRect: page === null ? null : crop } }] });
    return { ...base, asked: [{ ...record('结果怎样？'), answer: { excerpts: [excerpt], said: [{ text: 'Loss 更低。', from: [0] }], outside: [] } }] };
  };

  it('is lit where it stands on its page, should its words not be found there', () => {
    load(about(6));
    act(() => useSidebarPrefs.getState().setChatOpen(true));
    render(<ChatSidebar />);
    fireEvent.click(within(drawer()).getByRole('button', { name: 'P.6' }));
    expect(store().ui.pdfPreview).toEqual({ sourceId: 'src', page: 6 });
    expect(useAskAi.getState().lit).toMatchObject({ page: 6, texts: ['Figure 2: Training loss.'], figures: [crop] });
  });

  it('is shown on the canvas where its page is not known', () => {
    load(about(null));
    act(() => useSidebarPrefs.getState().setChatOpen(true));
    render(<ChatSidebar />);
    fireEvent.click(within(drawer()).getByRole('button', { name: '原文' }));
    expect(store().ui.pdfPreview).toBeNull();
    expect(store().ui.selectedBoxIds).toEqual([figureId('Figure 2')]);
  });
});

describe('the words an answer comes from, on their page', () => {
  const figure = { x: 0.1, y: 0.2, w: 0.5, h: 0.3 };
  const line = { x: 0.1, y: 0.6, w: 0.4, h: 0.02 };
  const lightUp = (texts: string[], figures = [figure]) => {
    const words = document.createElement('div');
    const find = vi.spyOn(measure, 'findOnPage').mockImplementation((_, { text }) => (text === 'Known words.' ? { at: { rects: [line], onDark: false }, isSure: true } : null));
    const scroller = { current: null };
    const { result } = renderHook(() => useLitLines('src', 4, scroller));
    expect(result.current.onWords).toBeUndefined(); // the page is not read for its words until some are to be lit
    act(() => useAskAi.setState({ lit: { sourceId: 'src', page: 4, texts, figures, nonce: 7 } }));
    act(() => result.current.onWords!(words));
    find.mockRestore();
    return result;
  };

  it('light up where they stand', () => {
    expect(lightUp(['Known words.', 'Others.']).current.flash).toEqual({ nonce: 7, rects: [line] });
  });

  it('or all of their figure, where they are not found', () => {
    expect(lightUp(['1.2 | 3.4']).current.flash).toEqual({ nonce: 7, rects: [figure] });
  });

  it('only on their page', () => {
    const result = lightUp(['Known words.']);
    act(() => useAskAi.setState((s) => ({ lit: { ...s.lit!, page: 5 } })));
    expect(result.current).toEqual({ onWords: undefined, flash: null });
  });
});

describe('the chat beside the dictionary and the local graph', () => {
  it('is a sidebar of its own: they open beside it, and do not take its place', () => {
    render(<Harness />);
    act(() => openAsk());
    act(() => store().openDictionaryDrawer({ scope: 'paper', tab: 'domain_term', entryId: null }));
    expect(useSidebarPrefs.getState().chatOpen).toBe(true);
    act(() => store().setGraphView('local'));
    expect(drawer()).toBeInTheDocument();
    act(() => closeAsk());
    expect(screen.queryByRole('complementary', { name: '问 AI' })).toBeNull();
    expect(store().ui.graphView).toBe('local');
  });

  it('a question asked from search leaves them open', async () => {
    answered();
    act(() => store().setGraphView('local'));
    act(() => askAi('学习率太大会怎样？'));
    expect(store().ui.graphView).toBe('local');
    expect(useSidebarPrefs.getState().chatOpen).toBe(true);
    await settled();
  });
});

describe('问答记录', () => {
  it('are offered in search before anything is typed, and shown in the chat', () => {
    load(paper({ asked: [record('学习率太大会怎样？'), record('那太小呢？')] }));
    render(<Harness />);
    expect(options()[0]).toHaveTextContent('问答记录');
    expect(options()[0]).toHaveTextContent('2');
    fireEvent.click(options()[0]);
    expect(drawer()).toHaveTextContent('学习率太大会怎样？');
    expect(drawer()).toHaveTextContent('那太小呢？');
  });

  it('the chat is hidden with its own button, and that is remembered; Escape closes only the original', () => {
    load(paper({ asked: [record('学习率太大会怎样？')] }));
    act(() => useSidebarPrefs.getState().setChatOpen(true));
    act(() => store().openPdfPreview('src', 4));
    render(<><ChatSidebar /><PdfDrawer top={60} bottom={60} /></>);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(store().ui.pdfPreview).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(drawer()).toBeInTheDocument();
    fireEvent.click(within(drawer()).getByRole('button', { name: '收起问 AI' }));
    expect(useSidebarPrefs.getState().chatOpen).toBe(false);
  });

  it('pinned to the canvas, one is a question card beside the page it is most about; that is one step to undo', async () => {
    load(paper({ asked: [record('学习率太大会怎样？')] }));
    act(() => useSidebarPrefs.getState().setChatOpen(true));
    render(<ChatSidebar />);
    fireEvent.click(within(drawer()).getByRole('button', { name: '钉到画布' }));
    const pinned = store().snapshot!.boxes.find((b): b is QABox => b.type === 'qa')!;
    expect(pinned).toMatchObject({ homeId: null, page: { sourceId: 'src', page: 4, y: 0 } });
    expect(pinned.payload.messages.map((m) => [m.role, m.content])).toEqual([['user', '学习率太大会怎样？'], ['assistant', '学习率太大会发散。（P.4）']]);
    expect(pinned.payload.messages[1].asked).toEqual(record('').answer);
    expect(store().snapshot!.asked![0].pinnedId).toBe(pinned.id);
    expect(store().ui.selectedBoxIds).toEqual([pinned.id]);
    expect(within(drawer()).getByRole('button', { name: '已钉到画布' })).toBeInTheDocument();
    act(() => store().undo());
    expect(findBox(store(), pinned.id)).toBeUndefined();
    expect(within(drawer()).getByRole('button', { name: '钉到画布' })).toBeInTheDocument();
  });
});

describe('a window too narrow for the canvas beside the original', () => {
  it('has the original step aside to show the card an answer was pinned as, and the words of a file without pages', () => {
    setWindowSize(960, 588);
    load(paper({ asked: [record('学习率太大会怎样？')] }));
    act(() => store().openPdfPreview('src', 4));
    render(<ChatSidebar />);
    fireEvent.click(within(drawer()).getByRole('button', { name: '钉到画布' }));
    expect(store().snapshot!.boxes.some((b) => b.type === 'qa')).toBe(true);
    expect(store().ui.pdfPreview).toBeNull();

    const text = '学习率决定每一步走多远。';
    const answer = { excerpts: [{ documentId: 'ws_paper', sourceId: 'src', page: null, cardId: cardId('定义'), text }], said: [{ text: '学习率决定步长。', from: [0] }], outside: [] };
    load({ ...makePaper({ kind: 'arxiv', pageCount: null, tree: [{ title: '定义', text: [text] }] }), asked: [{ ...record('学习率是什么？'), answer }] });
    act(() => store().openPdfPreview('src', 1));
    fireEvent.click(within(drawer()).getByRole('button', { name: '原文' }));
    expect(store().ui.goTo).toMatchObject({ kind: 'words' });
    expect(store().ui.pdfPreview).toBeNull();
  });

  it('keeps it where the canvas is beside it', () => {
    setWindowSize(1920, 900);
    load(paper({ asked: [record('学习率太大会怎样？')] }));
    act(() => store().openPdfPreview('src', 4));
    render(<ChatSidebar />);
    fireEvent.click(within(drawer()).getByRole('button', { name: '钉到画布' }));
    expect(store().ui.pdfPreview).not.toBeNull();
  });
});

describe('the chat, opened or asked in', () => {
  it('shows the last question at its top, to be read from there', async () => {
    load(paper({ asked: ['一', '二', '三'].map(record) }));
    const tops = new Map<string, number>([['一', 0], ['二', 300], ['三', 600]]);
    const rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const scroller = this.classList.contains('mx-ask-scroll');
      const turn = this.classList.contains('mx-ask-turn') ? tops.get(this.querySelector('.mx-ask-question')!.textContent!) : undefined;
      const top = scroller ? 100 : turn !== undefined ? 104 + turn - (this.closest<HTMLElement>('.mx-ask-scroll')?.scrollTop ?? 0) : 0;
      return { top, bottom: top + 200, left: 0, right: 400, width: 400, height: 200, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    act(() => useSidebarPrefs.getState().setChatOpen(true));
    render(<ChatSidebar />);
    const scroller = drawer().querySelector<HTMLElement>('.mx-ask-scroll')!;
    expect(scroller.scrollTop).toBe(600);
    rects.mockRestore();
  });
});

describe('a question card made from an answer', () => {
  it('shows its sentences with their pages, as the chat does', async () => {
    const answer = record('').answer;
    await openPaper(
      paper({
        boxes: [
          ...paper().boxes,
          createBox({
            type: 'qa', workspaceId: 'ws_paper', id: 'pinned', homeId: cardId('梯度下降'),
            payload: { status: 'ready', messages: [{ id: 'q', role: 'user', content: '学习率太大会怎样？', createdAt: '' }, { id: 'a', role: 'assistant', content: answerContent(answer, record('').scope), createdAt: '', asked: answer }] },
          }),
        ],
      }),
      'nested',
    );
    const card = document.querySelector<HTMLElement>('[data-box-id="pinned"]')!;
    expect(card).toHaveTextContent('学习率太大会发散。');
    fireEvent.click(within(card).getByRole('button', { name: 'P.4' }));
    expect(store().ui.pdfPreview).toEqual({ sourceId: 'src', page: 4 });
  });
});
