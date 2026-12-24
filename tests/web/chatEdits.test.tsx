// The chat on the right changes the canvas when asked to: what the model wrote is done as one step to undo, each change
// is listed and leads to what it changed, and 撤销 takes them all back while nothing was done after them.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));

import type { ChatStreamEvent } from '../../src/shared/ask';
import type { EditOp, Refusal } from '../../src/shared/edits';
import type { WorkspaceSnapshot } from '../../src/shared/types';
import { api } from '../../src/web/api/client';
import { ChatSidebar } from '../../src/web/components/panels/ChatSidebar';
import { useAskAi } from '../../src/web/store/askAi';
import { useSelected } from '../../src/web/store/selected';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, findBox, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { setWindowSize } from '../helpers/windowSize';
import { cardId, makePaper, nodeId } from '../helpers/paper';

const chatStream = vi.spyOn(api, 'chatStream');
const store = () => useWorkspaceStore.getState();
const chat = () => screen.getByRole('complementary', { name: '问 AI' });

const paper = (): WorkspaceSnapshot =>
  makePaper({ tree: [{ title: '引言', pages: [1, 2] }, { title: '优化', kids: [{ title: '梯度下降', pages: [3, 4] }, { title: '为什么要归一化', pages: [5, 5] }] }] });

const OPS: EditOp[] = [
  { op: 'add_card', ref: 'n1', title: '学习率', in: nodeId('优化') },
  { op: 'rename', id: cardId('引言'), title: '开场' },
  { op: 'link', from: 'n1', to: cardId('梯度下降'), kind: 'supports_claim' },
  { op: 'delete', id: cardId('为什么要归一化') },
];
/** The model wrote a fifth, about a card that is not there: the server did not keep it. */
const REFUSED: Refusal[] = [{ index: 4, op: 'delete', why: 'unknown', id: 'card_nope' }];

const editing = (ops = OPS, refused = REFUSED) =>
  chatStream.mockImplementation(async (_body, onEvent: (e: ChatStreamEvent) => void) => {
    onEvent({ type: 'editing' });
    onEvent({ type: 'edit', reply: '加了「学习率」，也理了一下。', ops, refused });
    onEvent({ type: 'done', text: '加了「学习率」，也理了一下。' });
  });

function send(text: string) {
  const field = within(chat()).getByRole('textbox', { name: '问 AI' });
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

const titleOf = (id: string) => (findBox(store(), id)?.payload as { title?: string } | undefined)?.title;
const added = () => store().snapshot!.boxes.find((b) => (b.payload as { title?: string }).title === '学习率');

beforeEach(() => {
  chatStream.mockReset();
  setWindowSize(1440, 900);
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(paper());
  useAskAi.setState({ pending: [], lit: null, focus: 0 });
  useSelected.setState({ now: null } as never);
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS });
});

describe('a message that asks to change the canvas', () => {
  it('sends the canvas as it is, with what is picked', async () => {
    editing();
    act(() => store().setSelectedBoxIds([cardId('梯度下降')]));
    render(<ChatSidebar />);
    expect(within(chat()).getByText('已选 1 项')).toBeInTheDocument();
    send('加一张学习率的卡片');
    await waitFor(() => expect(chatStream).toHaveBeenCalled());
    const body = chatStream.mock.calls[0][0];
    expect(body.question).toBe('加一张学习率的卡片');
    expect(body.canvas.picked).toEqual([cardId('梯度下降')]);
    expect(body.canvas.sections.map((s) => s.id)).toContain(nodeId('优化'));
  });

  it('is done as one step to undo: a card made, one renamed, a line drawn, one deleted', async () => {
    editing();
    render(<ChatSidebar />);
    send('整理一下');
    await waitFor(() => expect(added()).toBeDefined());
    const card = added()!;
    // a new section of its own, inside 优化
    const own = store().snapshot!.treeNodes.find((n) => n.id === (card as { treeNodeId: string | null }).treeNodeId);
    expect(own?.parentId).toBe(nodeId('优化'));
    expect(titleOf(cardId('引言'))).toBe('开场');
    expect(store().snapshot!.edges.some((e) => e.sourceBoxId === card.id && e.targetBoxId === cardId('梯度下降'))).toBe(true);
    expect(findBox(store(), cardId('为什么要归一化'))).toBeUndefined();
    act(() => store().undo());
    expect(added()).toBeUndefined();
    expect(titleOf(cardId('引言'))).toBe('引言');
    expect(findBox(store(), cardId('为什么要归一化'))).toBeDefined();
    expect(store().canUndo()).toBe(false);
  });

  it('lists each change, and what was not done and why; a change leads to what it changed', async () => {
    editing();
    render(<ChatSidebar />);
    send('整理一下');
    const changes = await within(chat()).findByRole('list', { name: '改了什么' });
    expect(chat()).toHaveTextContent('加了「学习率」，也理了一下。');
    expect(within(changes).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '新建卡片「学习率」',
      '「引言」改名为「开场」',
      '连线：「学习率」→「梯度下降」（实验数据支撑）',
      '删除「为什么要归一化」',
    ]);
    expect(chat()).toHaveTextContent('第 5 项没有做：画布上没有它要改的那一项');
    fireEvent.click(within(changes).getByRole('button', { name: '新建卡片「学习率」' }));
    expect(store().ui.selectedBoxIds).toEqual([added()!.id]);
    expect(within(changes).queryByRole('button', { name: '删除「为什么要归一化」' })).toBeNull(); // gone: nothing to lead to
  });

  it('what the web could not do is numbered as in the list the model wrote, past what the server did not keep', async () => {
    // the model wrote three: the server did not keep the second, and the third changes nothing here
    editing([{ op: 'add_card', ref: 'n1', title: '学习率', in: nodeId('优化') }, { op: 'rename', id: cardId('引言'), title: '引言' }], [{ index: 1, op: 'delete', why: 'unknown', id: 'card_nope' }]);
    render(<ChatSidebar />);
    send('整理一下');
    await waitFor(() => expect(added()).toBeDefined());
    expect(chat()).toHaveTextContent('第 2 项没有做：画布上没有它要改的那一项');
    expect(chat()).toHaveTextContent('第 3 项没有做：改了也没有变化');
  });

  it('撤销 takes all of it back, and says so; it is not offered once something else was done', async () => {
    editing();
    render(<ChatSidebar />);
    send('整理一下');
    await waitFor(() => expect(added()).toBeDefined());
    fireEvent.click(within(chat()).getByRole('button', { name: '撤销' }));
    expect(added()).toBeUndefined();
    expect(titleOf(cardId('引言'))).toBe('引言');
    expect(within(chat()).getByText('已撤销')).toBeInTheDocument();
    expect(store().snapshot!.asked!.at(-1)!.edit!.undone).toBe(true);

    send('再来一次');
    await waitFor(() => expect(added()).toBeDefined());
    expect(within(chat()).getByRole('button', { name: '撤销' })).toBeInTheDocument();
    act(() => store().updateBoxPayload(added()!.id, { title: '步长' } as never));
    expect(within(chat()).queryByRole('button', { name: '撤销' })).toBeNull();
  });

  it('a question is answered as before, with no change made', async () => {
    chatStream.mockImplementation(async (_body, onEvent: (e: ChatStreamEvent) => void) => {
      onEvent({ type: 'excerpts', excerpts: [{ documentId: 'ws_paper', sourceId: 'src', page: 3, cardId: cardId('梯度下降'), text: '沿负梯度走。' }] });
      onEvent({ type: 'done', text: '沿负梯度方向走。[#1]' });
    });
    render(<ChatSidebar />);
    send('梯度下降怎么走？');
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(1));
    expect(within(chat()).getByRole('button', { name: 'P.3' })).toBeInTheDocument();
    expect(store().canUndo()).toBe(false);
  });
});

describe('the chat sidebar', () => {
  it('hides with its own button, remembered', () => {
    render(<ChatSidebar />);
    fireEvent.click(within(chat()).getByRole('button', { name: '收起问 AI' }));
    expect(useSidebarPrefs.getState().chatOpen).toBe(false);
  });

  it('its edge on the left: pulled left it gets wider, between 280 and 560', () => {
    setWindowSize(1920, 900); // at 1440 all three are at their narrowest: see chromeLayout.test.ts
    render(<ChatSidebar />);
    const edge = within(chat()).getByRole('separator', { name: '调整问 AI 宽度' });
    expect(chat()).toHaveStyle({ width: '360px' });
    fireEvent.mouseDown(edge, { clientX: 1100, button: 0 });
    fireEvent.mouseMove(window, { clientX: 1080 });
    expect(useSidebarPrefs.getState().chatWidth).toBe(380);
    fireEvent.mouseMove(window, { clientX: 9999 });
    expect(useSidebarPrefs.getState().chatWidth).toBe(280);
    fireEvent.mouseUp(window);
  });
});
