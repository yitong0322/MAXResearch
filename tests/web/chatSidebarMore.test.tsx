// The chat on the right: which model answers it, picked in its header; files sent with a message; replies
// made into cards, by their button or in words.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));

import type { AskRecord, ChatAttachment, ChatStreamEvent } from '../../src/shared/ask';
import type { EditOp } from '../../src/shared/edits';
import type { ModelProviderStatus, ModelSettings, WorkspaceSnapshot } from '../../src/shared/types';
import { api } from '../../src/web/api/client';
import { ChatSidebar } from '../../src/web/components/panels/ChatSidebar';
import { ModelSettingsModal } from '../../src/web/components/panels/ModelSettingsModal';
import { summaryPlace, useAskAi } from '../../src/web/store/askAi';
import { useChatModel } from '../../src/web/store/chatModel';
import { useSelected } from '../../src/web/store/selected';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, findBox, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { setWindowSize } from '../helpers/windowSize';
import { cardId, makePaper, nodeId } from '../helpers/paper';

const chatStream = vi.spyOn(api, 'chatStream');
const modelStatus = vi.spyOn(api, 'modelStatus');
const updateModelSettings = vi.spyOn(api, 'updateModelSettings');
const testModel = vi.spyOn(api, 'testModel');
const uploadChatFile = vi.spyOn(api, 'uploadChatFile');
const deleteChatFile = vi.spyOn(api, 'deleteChatFile');
vi.spyOn(api, 'getBackups').mockReturnValue(new Promise(() => {}));
const store = () => useWorkspaceStore.getState();
const chat = () => screen.getByRole('complementary', { name: '问 AI' });

const PROVIDERS: ModelProviderStatus[] = [
  { id: 'claude-cli', label: 'Claude Code', channel: 'local-subscription', available: true, configured: true, images: true, models: [{ id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet' }], defaultModels: { fast: 'haiku', strong: 'sonnet' } },
  { id: 'codex-cli', label: 'Codex', channel: 'local-subscription', available: true, configured: true, images: true, models: [{ id: 'gpt-x', label: 'GPT-X' }], defaultModels: { fast: 'gpt-x', strong: 'gpt-x' } },
  { id: 'deepseek', label: 'DeepSeek', channel: 'api-key', available: true, configured: true, images: false, models: [{ id: 'deepseek-chat', label: 'deepseek-chat' }], defaultModels: { fast: 'deepseek-chat', strong: 'deepseek-chat' } },
  { id: 'openai', label: 'OpenAI', channel: 'api-key', available: false, configured: false, images: true },
];
let settings: ModelSettings;

const paper = (more: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot => ({
  ...makePaper({ tree: [{ title: '引言', pages: [1, 2] }, { title: '优化', kids: [{ title: '梯度下降', pages: [3, 4] }] }] }),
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
  const field = within(chat()).getByRole('textbox', { name: '问 AI' });
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

const answering = (provider: 'codex-cli' | 'claude-cli' = 'codex-cli', model = 'gpt-x') =>
  chatStream.mockImplementation(async (_body, onEvent: (e: ChatStreamEvent) => void) => {
    onEvent({ type: 'model', provider, model, fellBack: false });
    onEvent({ type: 'excerpts', excerpts: [{ documentId: 'ws_paper', sourceId: 'src', page: 3, text: '梯度下降沿负梯度方向更新参数。' }] });
    onEvent({ type: 'done', text: '沿负梯度方向更新。[1]' });
  });
const editing = (ops: EditOp[], reply = '做了一张卡片。') =>
  chatStream.mockImplementation(async (_body, onEvent: (e: ChatStreamEvent) => void) => {
    onEvent({ type: 'editing' });
    onEvent({ type: 'edit', reply, ops, refused: [] });
    onEvent({ type: 'done', text: reply });
  });

// jsdom has no pictures from files: a preview is an address only
URL.createObjectURL = () => 'blob:preview';
URL.revokeObjectURL = () => undefined;

beforeEach(() => {
  for (const m of [chatStream, updateModelSettings, testModel, uploadChatFile, deleteChatFile]) m.mockReset();
  settings = { tiers: { fast: null, strong: { provider: 'claude-cli', model: 'sonnet' } }, chat: null, providers: {} };
  modelStatus.mockImplementation(async () => ({ providers: structuredClone(PROVIDERS), settings: structuredClone(settings) }));
  updateModelSettings.mockImplementation(async (patch) => {
    if (patch.chat !== undefined) settings = { ...settings, chat: patch.chat };
    return { settings: structuredClone(settings) };
  });
  testModel.mockResolvedValue({ ok: true, text: 'ok', provider: 'codex-cli', model: 'gpt-x', tier: 'strong' });
  setWindowSize(1440, 900);
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(paper());
  useAskAi.setState({ pending: [], lit: null, focus: 0 });
  useChatModel.setState({ providers: [], settings: null });
  useSelected.setState({ now: null } as never);
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS });
});

const picker = () => within(chat()).getByRole('button', { name: /问 AI 用的模型/ });

describe('the model of the chat, in its header', () => {
  it('follows 追问与演示 until one is picked from the accounts that can be used, grouped by account', async () => {
    render(<ChatSidebar />);
    await waitFor(() => expect(picker()).toHaveTextContent('Claude Code · Sonnet'));
    fireEvent.click(picker());
    const menu = screen.getByRole('menu');
    expect(within(menu).getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Claude Code', 'Codex', 'DeepSeek']);
    expect(within(menu).getByRole('menuitemradio', { name: '跟随设置（Claude Code · Sonnet）' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'GPT-X' }));
    await waitFor(() => expect(updateModelSettings).toHaveBeenCalledWith({ chat: { provider: 'codex-cli', model: 'gpt-x' } }));
    expect(picker()).toHaveTextContent('Codex · GPT-X');

    fireEvent.click(picker());
    // what following would be is said while something else is chosen too
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitemradio', { name: '跟随设置（Claude Code · Sonnet）' }));
    await waitFor(() => expect(updateModelSettings).toHaveBeenLastCalledWith({ chat: null }));
    expect(picker()).toHaveTextContent('Claude Code · Sonnet');
  });

  it('holds its place while the accounts are still being read, rather than appearing later', async () => {
    let tell: (v: Awaited<ReturnType<typeof api.modelStatus>>) => void = () => undefined;
    modelStatus.mockImplementation(() => new Promise((r) => (tell = r)));
    render(<ChatSidebar />);
    expect(picker()).toBeDisabled();
    expect(picker()).toHaveAccessibleName('问 AI 用的模型：正在看有哪些模型…');
    act(() => tell({ providers: structuredClone(PROVIDERS), settings: structuredClone(settings) }));
    await waitFor(() => expect(picker()).toHaveTextContent('Claude Code · Sonnet'));
    expect(picker()).toBeEnabled();
  });

  it('where the account picked cannot be used now, shows what answers instead, and why', async () => {
    settings.chat = { provider: 'openai', model: 'gpt-5' };
    render(<ChatSidebar />);
    await waitFor(() => expect(picker()).toHaveTextContent('Claude Code · Sonnet'));
    expect(picker().getAttribute('title')).toContain('OpenAI');
    expect(picker()).toHaveAttribute('data-fell-back', 'true');
  });

  it('the settings show it as a third row; picking there changes the picker too', async () => {
    render(
      <>
        <ChatSidebar />
        <ModelSettingsModal open onClose={() => undefined} />
      </>,
    );
    const row = await screen.findByRole('combobox', { name: '问 AI用的模型' });
    expect((row as HTMLSelectElement).value).toBe('');
    fireEvent.change(row, { target: { value: 'codex-cli|gpt-x' } });
    await waitFor(() => expect(updateModelSettings).toHaveBeenCalledWith({ chat: { provider: 'codex-cli', model: 'gpt-x' } }));
    await waitFor(() => expect(testModel).toHaveBeenCalledWith({ tier: 'strong', route: 'chat' }));
    await waitFor(() => expect(picker()).toHaveTextContent('Codex · GPT-X'));
  });

  it('a turn says which model answered it', async () => {
    answering();
    render(<ChatSidebar />);
    send('梯度下降是什么？');
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(1));
    expect(store().snapshot!.asked![0].by).toEqual({ provider: 'codex-cli', model: 'gpt-x' });
    expect(within(chat()).getByText('Codex · GPT-X')).toBeInTheDocument();
  });
});

describe('files sent with a message', () => {
  const PICTURE: ChatAttachment = { id: 'chf_pic', name: '板书.png', kind: 'image', mime: 'image/png', size: 4 };
  const NOTES: ChatAttachment = { id: 'chf_doc', name: 'notes.md', kind: 'document', mime: 'text/markdown', size: 20 };
  const attach = (...files: File[]) => fireEvent.change(within(chat()).getByLabelText('添加文件'), { target: { files } });
  const file = (name: string, type: string, size = 4) => new File([new Uint8Array(size)], name, { type });

  it('are uploaded at once, shown above the line, can be let go of, and go with the message', async () => {
    uploadChatFile.mockImplementation(async (_ws, f: File) => ({ attachment: f.name.endsWith('.png') ? PICTURE : NOTES }));
    deleteChatFile.mockResolvedValue(undefined);
    answering();
    render(<ChatSidebar />);
    await waitFor(() => expect(picker()).toBeInTheDocument());
    attach(file('板书.png', 'image/png'), file('notes.md', 'text/markdown'), file('more.md', 'text/markdown'));
    await waitFor(() => expect(uploadChatFile).toHaveBeenCalledTimes(3));
    expect(uploadChatFile.mock.calls[0][0]).toBe('ws_paper');
    const tray = within(chat()).getByRole('list', { name: '要发送的文件' });
    await waitFor(() => expect(within(tray).getAllByRole('listitem')).toHaveLength(3));
    fireEvent.click(within(tray).getAllByRole('button', { name: /移除/ })[2]);
    await waitFor(() => expect(deleteChatFile).toHaveBeenCalledWith('ws_paper', 'chf_doc'));
    send('这张图讲的是什么？');
    await waitFor(() => expect(chatStream).toHaveBeenCalled());
    expect(chatStream.mock.calls[0][0].attachments).toEqual({ workspaceId: 'ws_paper', ids: ['chf_pic', 'chf_doc'] });
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(1));
    expect(store().snapshot!.asked![0].attachments).toEqual([PICTURE, NOTES]);
    expect(within(chat()).queryByRole('list', { name: '要发送的文件' })).toBeNull();
    const sent = within(chat()).getByRole('list', { name: '发送的文件' });
    expect(within(sent).getByRole('img', { name: '板书.png' })).toHaveAttribute('src', expect.stringContaining('/api/workspaces/ws_paper/chat-files/chf_pic'));
    expect(within(sent).getByText('notes.md')).toBeInTheDocument();
  });

  it('dropped on the chat, a file is to be sent, not imported: the drop of the window finds it taken', async () => {
    uploadChatFile.mockResolvedValue({ attachment: PICTURE });
    render(<ChatSidebar />);
    // the window's drop (useWindowPdfDrop) imports only a drop nobody took
    let taken: boolean | null = null;
    const onDrop = (e: Event) => void (taken = e.defaultPrevented);
    window.addEventListener('drop', onDrop);
    const dataTransfer = { types: ['Files'], files: [file('板书.png', 'image/png')], items: [] };
    fireEvent.dragOver(chat(), { dataTransfer });
    fireEvent.drop(chat(), { dataTransfer });
    window.removeEventListener('drop', onDrop);
    expect(taken).toBe(true);
    await waitFor(() => expect(uploadChatFile).toHaveBeenCalledTimes(1));
    expect(within(chat()).getByRole('list', { name: '要发送的文件' })).toBeInTheDocument();
  });

  it('too big, too many, or of a kind that cannot be read: said at once, not uploaded', async () => {
    uploadChatFile.mockImplementation(async (_ws, f: File) => ({ attachment: { ...NOTES, id: `chf_${f.name}`, name: f.name } }));
    render(<ChatSidebar />);
    attach(file('big.png', 'image/png', 10 * 1024 * 1024 + 1));
    expect(within(chat()).getByRole('alert')).toHaveTextContent('big.png 超过 10 MB，不能发送。');
    attach(file('song.mp3', 'audio/mpeg'));
    expect(within(chat()).getByRole('alert')).toHaveTextContent('不能发送这种文件：song.mp3');
    attach(...['1', '2', '3', '4', '5', '6'].map((n) => file(`${n}.md`, 'text/markdown')));
    expect(within(chat()).getByRole('alert')).toHaveTextContent('一次最多发 5 个文件');
    await waitFor(() => expect(uploadChatFile).toHaveBeenCalledTimes(5));
  });

  it('a picture for a model that cannot see one: said, with a way to change it, and not sent', async () => {
    settings.chat = { provider: 'deepseek', model: 'deepseek-chat' };
    uploadChatFile.mockResolvedValue({ attachment: PICTURE });
    render(<ChatSidebar />);
    await waitFor(() => expect(picker()).toHaveTextContent('DeepSeek'));
    attach(file('板书.png', 'image/png'));
    await waitFor(() => expect(within(chat()).getByRole('alert')).toHaveTextContent('DeepSeek 看不了图片'));
    send('看图');
    expect(chatStream).not.toHaveBeenCalled();
    fireEvent.click(within(chat()).getByRole('button', { name: '换一个模型' }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });
});

describe('replies made into cards', () => {
  const CARD: EditOp[] = [{ op: 'add_card', ref: 'c1', title: '梯度下降小结', takeaway: '沿负梯度走。', points: ['步长要合适'], in: null }];

  it('a reply\'s button makes it into a card as a change of the chat: one step to undo; then it leads to the card', async () => {
    store().loadSnapshot(paper({ asked: [record(1), record(2)] }));
    editing(CARD);
    render(<ChatSidebar />);
    const second = within(chat()).getAllByRole('article')[1];
    fireEvent.click(within(second).getByRole('button', { name: '总结成卡片' }));
    await waitFor(() => expect(chatStream).toHaveBeenCalled());
    const body = chatStream.mock.calls[0][0];
    expect(body.summarize).toEqual({ replies: [{ n: 2, question: '问题 2', answer: expect.stringContaining('回答 2') }], count: 1, in: null });
    expect(body.question).toBe('把第 2 个回答总结成一张卡片');
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(3));
    const made = store().snapshot!.boxes.find((b) => (b.payload as { title?: string }).title === '梯度下降小结')!;
    expect(made).toBeDefined();
    expect(store().snapshot!.asked![2].edit!.from).toEqual(['ask_2']);
    const done = within(within(chat()).getAllByRole('article')[1]).getByRole('button', { name: '到卡片' });
    fireEvent.click(done);
    expect(store().ui.selectedBoxIds).toEqual([made.id]);
    act(() => store().undo());
    expect(findBox(store(), made.id)).toBeUndefined();
    expect(within(within(chat()).getAllByRole('article')[1]).getByRole('button', { name: '总结成卡片' })).toBeInTheDocument();
  });

  it('works under a change of the canvas too', () => {
    const edit = { reply: '改好了。', changes: [], refused: [] };
    store().loadSnapshot(paper({ asked: [record(1, { answer: { excerpts: [], said: [], outside: [] }, edit })] }));
    render(<ChatSidebar />);
    expect(within(chat()).getByRole('button', { name: '总结成卡片' })).toBeInTheDocument();
  });

  it('in words: the replies they name and how many cards go to the model', async () => {
    store().loadSnapshot(paper({ asked: [record(1), record(2), record(3), record(4)] }));
    editing(CARD);
    render(<ChatSidebar />);
    send('把第2到第3个回答做成两张卡片');
    await waitFor(() => expect(chatStream).toHaveBeenCalled());
    expect(chatStream.mock.calls[0][0].summarize).toMatchObject({ replies: [{ n: 2 }, { n: 3 }], count: 2 });
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(5));
    expect(store().snapshot!.asked![4].edit!.from).toEqual(['ask_2', 'ask_3']);

    send('把全部回答总结成卡片');
    await waitFor(() => expect(chatStream).toHaveBeenCalledTimes(2));
    expect(chatStream.mock.calls[1][0].summarize).toMatchObject({ count: 'some' });
    expect(chatStream.mock.calls[1][0].summarize!.replies.map((r) => r.n)).toEqual([1, 2, 3, 4, 5]);
  });

  it('go beside the card in sight, never into it; into a section in sight that has no card of its own; else at the top', () => {
    const snapshot = paper();
    expect(summaryPlace(snapshot, nodeId('梯度下降'))).toEqual({ in: nodeId('优化'), after: cardId('梯度下降') });
    expect(summaryPlace(snapshot, nodeId('优化'))).toEqual({ in: nodeId('优化') });
    expect(summaryPlace(snapshot, null)).toEqual({ in: null });
    expect(summaryPlace(snapshot, 'node gone')).toEqual({ in: null });
  });

  it('with no reply to make cards of, says so', async () => {
    render(<ChatSidebar />);
    send('把上一段回复总结成卡片');
    await waitFor(() => expect(within(chat()).getByText('还没有可以总结的回答')).toBeInTheDocument());
    expect(chatStream).not.toHaveBeenCalled();
    expect(cardId('梯度下降')).toBeTruthy();
  });
});
