// The chat on the right, as the owner asked on 2026-12-21: live steps and the answer as it is written; conversations
// kept with the paper they were started in, each remembering its earlier turns; one composer whose
// send button is only live with something to send, Enter sending and ⇧Enter a new line; examples to start from.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));

import type { AskRecord, ChatStreamEvent } from '../../src/shared/ask';
import type { WorkspaceSnapshot } from '../../src/shared/types';
import { api } from '../../src/web/api/client';
import { ChatSidebar } from '../../src/web/components/panels/ChatSidebar';
import { useAskAi } from '../../src/web/store/askAi';
import { chooseThread, useChatThreads } from '../../src/web/store/chatThreads';
import { useChatModel } from '../../src/web/store/chatModel';
import { useSelected } from '../../src/web/store/selected';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { setWindowSize } from '../helpers/windowSize';
import { makePaper } from '../helpers/paper';

const chatStream = vi.spyOn(api, 'chatStream');
vi.spyOn(api, 'modelStatus').mockReturnValue(new Promise(() => {}));
const store = () => useWorkspaceStore.getState();
const chat = () => screen.getByRole('complementary', { name: '问 AI' });
const field = () => within(chat()).getByRole('textbox', { name: '问 AI' });
const sendButton = () => within(chat()).getByRole('button', { name: '发送' });

const paper = (more: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot => ({
  ...makePaper({ tree: [{ title: '引言', pages: [1, 2] }, { title: '梯度下降', pages: [3, 4] }] }),
  ...more,
});
const record = (n: number, more: Partial<AskRecord> = {}): AskRecord => ({
  id: `ask_${n}`,
  question: `问题 ${n}`,
  scope: { documentIds: ['ws_paper'], sectionId: null },
  answer: { excerpts: [{ documentId: 'ws_paper', sourceId: 'src', page: 3, text: '梯度下降沿负梯度方向更新参数。' }], said: [{ text: `回答 ${n}`, from: [0] }], outside: [] },
  createdAt: '2026-12-21T00:00:00.000Z',
  ...more,
});

function send(text: string) {
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.keyDown(field(), { key: 'Enter' });
}

/** A stream the test feeds by hand, one event at a time. */
function heldStream() {
  let emit: (e: ChatStreamEvent) => void = () => undefined;
  let finish: () => void = () => undefined;
  chatStream.mockImplementation((_body, onEvent) => {
    emit = onEvent as (e: ChatStreamEvent) => void;
    return new Promise<void>((resolve) => (finish = resolve));
  });
  return { emit: (e: ChatStreamEvent) => act(() => emit(e)), finish: async () => act(async () => finish()) };
}

const steps = () => within(within(chat()).getByRole('list', { name: '进度' })).getAllByRole('listitem').map((li) => `${li.textContent!.replace('·', '')} ${li.getAttribute('data-state')}`);
/** Sent, and on its way to the server: the save before it is done. */
const sent = () => waitFor(() => expect(chatStream).toHaveBeenCalled());

beforeEach(() => {
  chatStream.mockReset();
  setWindowSize(1440, 900);
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(paper());
  useAskAi.setState({ pending: [], lit: null, focus: 0 });
  useChatThreads.setState({ open: {} });
  useChatModel.setState({ providers: [], settings: null });
  useSelected.setState({ now: null } as never);
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS });
});

describe('steps while a message is answered', () => {
  it('shows the first step at once, then each as the server says, and the answer as it is written', async () => {
    const stream = heldStream();
    render(<ChatSidebar />);
    send('梯度下降是什么？');
    // before anything came back
    // what comes next is not known until it is told apart
    expect(steps()).toEqual(['判断要做什么 running']);
    await sent();
    stream.emit({ type: 'asking' });
    expect(steps()).toEqual(['判断要做什么 done', '找相关的页 running', '写回答 waiting']);
    stream.emit({ type: 'excerpts', excerpts: [{ documentId: 'ws_paper', sourceId: 'src', page: 3, text: '梯度下降沿负梯度方向更新参数。' }] });
    expect(steps()).toEqual(['判断要做什么 done', '找相关的页 done', '写回答 running']);
    stream.emit({ type: 'delta', text: '沿负梯度' });
    expect(within(chat()).getByText(/沿负梯度/)).toBeInTheDocument();
    stream.emit({ type: 'delta', text: '方向走。[1]' });
    expect(within(chat()).getByText(/沿负梯度方向走。/)).toBeInTheDocument();
    stream.emit({ type: 'done', text: '沿负梯度方向走。[1]' });
    await stream.finish();
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(1));
    expect(within(chat()).queryByRole('list', { name: '进度' })).toBeNull();
  });

  it('a model that does not stream still shows the steps, then the whole answer', async () => {
    const stream = heldStream();
    render(<ChatSidebar />);
    send('梯度下降是什么？');
    await sent();
    stream.emit({ type: 'asking' });
    stream.emit({ type: 'excerpts', excerpts: [] });
    expect(steps()[2]).toBe('写回答 running');
    stream.emit({ type: 'done', text: '论文没讲。\n<outside>\n这是补充。' });
    await stream.finish();
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(1));
  });

  it('a change of the canvas has its own steps', async () => {
    const stream = heldStream();
    render(<ChatSidebar />);
    send('加一张卡片');
    await sent();
    stream.emit({ type: 'editing' });
    expect(steps()).toEqual(['判断要做什么 done', '想怎么改画布 running', '改画布 waiting']);
  });

  it('where it stopped is marked, with the reason and 重试', async () => {
    const stream = heldStream();
    render(<ChatSidebar />);
    send('梯度下降是什么？');
    await sent();
    stream.emit({ type: 'asking' });
    stream.emit({ type: 'error', code: 'MODEL_ERROR', message: '模型没有回答' });
    await stream.finish();
    await waitFor(() => expect(steps()).toEqual(['判断要做什么 done', '找相关的页 error', '写回答 waiting']));
    expect(within(chat()).getByText('模型没有回答')).toBeInTheDocument();
    expect(within(chat()).getByRole('button', { name: '重试' })).toBeInTheDocument();
    // sending another lets go of it, rather than leaving it under the newer turns
    chatStream.mockImplementation(async (_b, onEvent) => onEvent({ type: 'done', text: '答。' }));
    send('再问一个');
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(1));
    expect(within(chat()).queryByText('模型没有回答')).toBeNull();
  });
});

describe('conversations', () => {
  const threadMenu = () => within(chat()).getByRole('button', { name: /对话：/ });

  it('the newest is open; 新对话 starts a clean one, which remembers nothing of the others', async () => {
    store().loadSnapshot(paper({ asked: [record(1, { thread: 'a' }), record(2, { thread: 'a' }), record(3, { thread: 'b' })] }));
    chatStream.mockImplementation(async (_b, onEvent) => onEvent({ type: 'done', text: '答。' }));
    render(<ChatSidebar />);
    expect(within(chat()).getAllByRole('article').map((a) => a.querySelector('.mx-ask-question')!.textContent)).toEqual(['问题 3']);
    fireEvent.click(within(chat()).getByRole('button', { name: '新对话' }));
    expect(within(chat()).queryAllByRole('article')).toHaveLength(0);
    send('从头问');
    await waitFor(() => expect(chatStream).toHaveBeenCalled());
    expect(chatStream.mock.calls[0][0].before).toBeUndefined();
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(4));
    const made = store().snapshot!.asked![3];
    expect(made.thread).toBeTruthy();
    expect(['a', 'b']).not.toContain(made.thread);
  });

  it('every earlier turn of the conversation goes with the next message, and only those', async () => {
    store().loadSnapshot(paper({ asked: [record(1, { thread: 'a' }), record(2, { thread: 'b' }), record(3, { thread: 'a' }), record(4, { thread: 'a' }), record(5, { thread: 'a' })] }));
    chatStream.mockImplementation(async (_b, onEvent) => onEvent({ type: 'done', text: '答。' }));
    render(<ChatSidebar />);
    send('接着说');
    await waitFor(() => expect(chatStream).toHaveBeenCalled());
    expect(chatStream.mock.calls[0][0].before!.map((b) => b.question)).toEqual(['问题 1', '问题 3', '问题 4', '问题 5']);
    await waitFor(() => expect(store().snapshot!.asked!.at(-1)!.thread).toBe('a'));
  });

  it('switches between them from the menu, named by their first question until renamed', async () => {
    store().loadSnapshot(paper({ asked: [record(1, { thread: 'a' }), record(2, { thread: 'b' })] }));
    render(<ChatSidebar />);
    expect(threadMenu()).toHaveTextContent('问题 2');
    fireEvent.click(threadMenu());
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitemradio', { name: '问题 1' }));
    expect(within(chat()).getAllByRole('article').map((a) => a.querySelector('.mx-ask-question')!.textContent)).toEqual(['问题 1']);

    fireEvent.click(threadMenu());
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '重命名对话' }));
    const name = within(chat()).getByRole('textbox', { name: '对话名' });
    fireEvent.change(name, { target: { value: '复习梯度' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(threadMenu()).toHaveTextContent('复习梯度');
    expect(store().snapshot!.asked!.find((r) => r.id === 'ask_1')!.threadTitle).toBe('复习梯度');
  });

  it('deletes one after asking, with its turns; the newest left opens', async () => {
    store().loadSnapshot(paper({ asked: [record(1, { thread: 'a' }), record(2, { thread: 'b' }), record(3, { thread: 'b' })] }));
    render(<ChatSidebar />);
    fireEvent.click(threadMenu());
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '删除对话' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }));
    expect(store().snapshot!.asked!.map((r) => r.id)).toEqual(['ask_1']);
    expect(threadMenu()).toHaveTextContent('问题 1');
  });

  it('a reply made into a card is counted in its own conversation', async () => {
    store().loadSnapshot(paper({ asked: [record(1, { thread: 'a' }), record(2, { thread: 'b' }), record(3, { thread: 'b' })] }));
    chatStream.mockImplementation(async (_b, onEvent) => onEvent({ type: 'done', text: '{"reply":"","ops":[]}' }));
    render(<ChatSidebar />);
    fireEvent.click(within(within(chat()).getAllByRole('article')[1]).getByRole('button', { name: '总结成卡片' }));
    await waitFor(() => expect(chatStream).toHaveBeenCalled());
    expect(chatStream.mock.calls[0][0].question).toBe('把第 2 个回答总结成一张卡片');
  });

  it('a conversation chosen and then deleted elsewhere gives way to the newest left', () => {
    store().loadSnapshot(paper({ asked: [record(1, { thread: 'a' }), record(2, { thread: 'b' })] }));
    chooseThread(store().snapshot!.workspace.id, 'a');
    act(() => store().change((s) => ({ ...s, asked: s.asked!.filter((r) => r.thread !== 'a') }), { history: false }));
    render(<ChatSidebar />);
    expect(within(chat()).getAllByRole('article').map((a) => a.querySelector('.mx-ask-question')!.textContent)).toEqual(['问题 2']);
  });

  it('records from before conversations are one conversation', () => {
    store().loadSnapshot(paper({ asked: [record(1), record(2)] }));
    render(<ChatSidebar />);
    expect(within(chat()).getAllByRole('article')).toHaveLength(2);
  });

  it('each paper opens its own newest conversation', () => {
    store().loadSnapshot(paper({ asked: [record(1, { thread: 'a' })] }));
    const { unmount } = render(<ChatSidebar />);
    fireEvent.click(within(chat()).getByRole('button', { name: '新对话' }));
    unmount();
    const other = paper({ asked: [record(7, { thread: 'z' })] });
    store().loadSnapshot({ ...other, workspace: { ...other.workspace, id: 'ws_other' } });
    render(<ChatSidebar />);
    expect(within(chat()).getAllByRole('article')).toHaveLength(1);
  });
});

describe('the composer', () => {
  it('send is live only with something to send; Enter sends, ⇧Enter does not', async () => {
    chatStream.mockImplementation(async (_b, onEvent) => onEvent({ type: 'done', text: '答。' }));
    render(<ChatSidebar />);
    expect(sendButton()).toBeDisabled();
    fireEvent.change(field(), { target: { value: '   ' } });
    expect(sendButton()).toBeDisabled();
    fireEvent.change(field(), { target: { value: '第一行' } });
    expect(sendButton()).toBeEnabled();
    fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true });
    expect(chatStream).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: 'Enter' });
    await waitFor(() => expect(chatStream).toHaveBeenCalledTimes(1));
    expect(field()).toHaveValue('');
  });

  it('an empty conversation offers examples that fill the line, not send it', () => {
    render(<ChatSidebar />);
    fireEvent.click(within(chat()).getByRole('button', { name: '总结这篇论文' }));
    expect(field()).toHaveValue('总结这篇论文');
    expect(chatStream).not.toHaveBeenCalled();
    expect(within(chat()).queryByText(/问这篇论文里的任何问题/)).toBeNull();
  });

  it('copies a reply', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    store().loadSnapshot(paper({ asked: [record(1)] }));
    render(<ChatSidebar />);
    fireEvent.click(within(chat()).getByRole('button', { name: '复制' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('回答 1'));
    expect(within(chat()).getByRole('button', { name: '已复制' })).toBeInTheDocument();
  });
});
