// The document sidebar as the user meets it: a tree of folders and documents with create, rename, delete.
// (Dragging has its own group at the end.) Only the HTTP client is replaced; stores and components are real.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../src/web/api/client', () => ({
  api: {
    getLibrary: vi.fn(),
    saveLibrary: vi.fn(),
    listWorkspaces: vi.fn(),
    getWorkspace: vi.fn(),
    createWorkspace: vi.fn(),
    renameWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    deleteFolder: vi.fn(),
    saveSnapshot: vi.fn(),
    getPaperDictionary: vi.fn(),
    listReadNext: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import { LibrarySidebar, type LibrarySidebarProps } from '../../src/web/components/panels/LibrarySidebar';
import { ConfirmDialog } from '../../src/web/components/ui/ConfirmDialog';
import { ContextMenu } from '../../src/web/components/ui/ContextMenu';
import { openDocument } from '../../src/web/store/documents';
import { isIngestRunning, useIngestActivity } from '../../src/web/store/ingestActivity';
import { useKnowledgeStore } from '../../src/web/store/knowledgeStore';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox } from '../../src/shared/factories';
import { findNode } from '../../src/shared/library';
import type { LibraryLayoutNode, WorkspaceSnapshot } from '../../src/shared/types';
import { deferred, installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, type FakeDocument, type FakeLibraryServer } from '../helpers/fakeLibraryServer';

const canvas = () => useWorkspaceStore.getState();
const openId = () => canvas().snapshot?.workspace.id ?? null;
const lib = () => useLibraryStore.getState();
const prefs = () => useSidebarPrefs.getState();
const row = (name: string) => screen.getByRole('treeitem', { name });
const queryRow = (name: string) => screen.queryByRole('treeitem', { name });
const rowNames = () => screen.getAllByRole('treeitem').map((r) => `${r.getAttribute('aria-level')}:${r.getAttribute('aria-label')}`);
const nameInput = () => screen.getByRole('textbox', { name: '名称' }) as HTMLInputElement;
const focusRow = (name: string) => act(() => row(name).focus());

let server: FakeLibraryServer;

const DOCUMENTS: FakeDocument[] = [
  { id: 'a', title: 'Attention' },
  { id: 'b', title: 'BERT' },
  { id: 'c', title: 'Longformer' },
  { id: 'd', title: 'FlashAttention' },
];
/** Attention, Transformer 系列[BERT, 还没读的[Longformer]], 空文件夹[], FlashAttention */
const LAYOUT: LibraryLayoutNode[] = [doc('a'), folder('F1', 'Transformer 系列', [doc('b'), folder('F2', '还没读的', [doc('c')])]), folder('F3', '空文件夹'), doc('d')];

async function mount(
  options: { open?: string; documents?: FakeDocument[]; layout?: LibraryLayoutNode[]; props?: LibrarySidebarProps } = {},
) {
  server = installFakeLibraryServer(api, { documents: options.documents ?? DOCUMENTS, layout: options.layout ?? LAYOUT });
  await lib().load();
  if (options.open) await openDocument(options.open);
  const user = userEvent.setup();
  render(<LibrarySidebar {...options.props} />);
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  // wide enough for the sidebar's whole range of widths (200 to 480) while no document is open; with one open, the
  // argument tree on the right takes its share of the window as well
  window.innerWidth = 1440;
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS, chatOpen: false });
  lib().reset();
  configureWorkspaceStore({ save: (snapshot) => api.saveSnapshot(snapshot), saveDebounceMs: 10_000 });
  canvas().reset();
  useKnowledgeStore.getState().reset();
  useIngestActivity.setState({ running: {} });
  vi.mocked(api.getPaperDictionary).mockResolvedValue({ items: [] });
  vi.mocked(api.listReadNext).mockResolvedValue({ items: [] });
});

describe('the tree', () => {
  it('shows folders and documents in their order, nested, and marks the open document', async () => {
    await mount({ open: 'b' });
    expect(rowNames()).toEqual(['1:Attention', '1:Transformer 系列', '2:BERT', '2:还没读的', '3:Longformer', '1:空文件夹', '1:FlashAttention']);
    expect(row('Transformer 系列')).toHaveAttribute('aria-expanded', 'true');
    expect(row('Attention')).not.toHaveAttribute('aria-expanded');
    expect(row('BERT')).toHaveAttribute('aria-current', 'page');
    expect(row('Attention')).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('tree', { name: '文档列表' })).toBeInTheDocument();
  });

  it('is marked so that keys pressed in it never reach the canvas (React Flow skips .nokey)', async () => {
    await mount({ open: 'a' });
    expect(screen.getByRole('complementary', { name: '文档侧栏' })).toHaveClass('nokey');
  });

  it('a click on a folder hides and shows what is in it, and that is remembered', async () => {
    const user = await mount({ open: 'a' });
    await user.click(row('Transformer 系列'));
    expect(queryRow('BERT')).not.toBeInTheDocument();
    expect(queryRow('Longformer')).not.toBeInTheDocument();
    expect(row('Transformer 系列')).toHaveAttribute('aria-expanded', 'false');
    expect(prefs().collapsedFolderIds).toEqual(['F1']);
    await user.click(row('Transformer 系列'));
    expect(row('BERT')).toBeInTheDocument();
    expect(prefs().collapsedFolderIds).toEqual([]);
  });

  it('a click on a document opens it', async () => {
    const user = await mount({ open: 'a' });
    await user.click(row('FlashAttention'));
    await waitFor(() => expect(openId()).toBe('d'));
    expect(row('FlashAttention')).toHaveAttribute('aria-current', 'page');
    expect(row('Attention')).not.toHaveAttribute('aria-current');
  });

  it('opens the folders around a document that gets opened, so its row can be seen', async () => {
    useSidebarPrefs.setState({ collapsedFolderIds: ['F1', 'F2', 'F3'] });
    await mount({ open: 'a' });
    await act(() => openDocument('c')); // Longformer, two folders deep: as when the open document was deleted and this one is next
    await waitFor(() => expect(row('Longformer')).toHaveAttribute('aria-current', 'page'));
    expect(prefs().collapsedFolderIds).toEqual(['F3']);
  });

  it('leaves the folders as they were around the document that is already open when the sidebar appears', async () => {
    useSidebarPrefs.setState({ collapsedFolderIds: ['F1', 'F2', 'F3'] });
    await mount({ open: 'c' }); // the sidebar was hidden and is shown again, with Longformer open
    expect(rowNames()).toEqual(['1:Attention', '1:Transformer 系列', '1:空文件夹', '1:FlashAttention']);
    expect(row('Transformer 系列')).toHaveAttribute('data-holds-open', 'true');
    expect(prefs().collapsedFolderIds).toEqual(['F1', 'F2', 'F3']);
  });

  it('leaves the folders as they were around the document the app opens at start', async () => {
    useSidebarPrefs.setState({ collapsedFolderIds: ['F1', 'F2', 'F3'] });
    await mount(); // the sidebar is there first, the document from last time is opened a moment later
    await act(() => openDocument('c'));
    expect(rowNames()).toEqual(['1:Attention', '1:Transformer 系列', '1:空文件夹', '1:FlashAttention']);
    expect(row('Transformer 系列')).toHaveAttribute('data-holds-open', 'true');
    expect(prefs().collapsedFolderIds).toEqual(['F1', 'F2', 'F3']);
    // from then on, opening another document shows where it is
    await act(() => openDocument('b'));
    await waitFor(() => expect(row('BERT')).toHaveAttribute('aria-current', 'page'));
    expect(prefs().collapsedFolderIds).toEqual(['F2', 'F3']);
  });

  it('lets the user close a folder that holds the open document, and marks that folder instead', async () => {
    const user = await mount({ open: 'b' });
    await user.click(row('Transformer 系列'));
    expect(queryRow('BERT')).not.toBeInTheDocument();
    expect(row('Transformer 系列')).toHaveAttribute('data-holds-open', 'true');
    expect(row('空文件夹')).not.toHaveAttribute('data-holds-open');
  });

  it('shows names that look like markup as plain text', async () => {
    const title = '<script>alert(1)</script><b>粗</b>';
    await mount({ open: 'a', documents: [{ id: 'a', title }], layout: [doc('a')] });
    expect(row(title)).toHaveTextContent(title);
    const aside = screen.getByRole('complementary', { name: '文档侧栏' });
    expect(aside.querySelector('script, b')).toBeNull();
  });

  it('keeps a very long name on one line, cut with an ellipsis, with the whole name as its tooltip', async () => {
    const title = '很长的名字'.repeat(40); // 200 characters, the longest the server takes
    await mount({ open: 'a', documents: [{ id: 'a', title }], layout: [doc('a')] });
    const text = within(row(title)).getByText(title);
    expect(text).toHaveStyle({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
    expect(text).toHaveAttribute('title', title);
  });

  it('with no documents the list says nothing (the canvas area says it, once)', async () => {
    await mount({ documents: [], layout: [] });
    expect(screen.queryByText(/还没有文档/)).not.toBeInTheDocument();
    expect(screen.queryAllByRole('treeitem')).toEqual([]);
  });

  it('the list fills the sidebar under its title, with only the foot with the trash after it (the argument tree has a sidebar of its own)', async () => {
    await mount({ open: 'a' });
    const list = screen.getByRole('tree', { name: '文档列表' });
    expect([list.style.flex, list.style.maxHeight]).toEqual(['1 1 0%', '']); // flex: 1, as the browser writes it out
    const foot = list.nextElementSibling!;
    expect([...foot.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['回收站']);
    expect(foot.nextElementSibling).toHaveAttribute('role', 'separator');
  });

  it('the header row sits on the centre line of the top row over the canvas', async () => {
    await mount();
    // its 28-high buttons centre at 24 + 14 = 38, as the 44-high controls 16 below the window's top do
    expect(screen.getByText('文档').parentElement!.style.padding).toBe('24px 8px 9px 14px');
  });

  it('the settings of the app are a gear at its foot, as in Obsidian: after the list, on the centre line of the bottom row', async () => {
    const onOpenSettings = vi.fn();
    const user = await mount({ props: { onOpenSettings } });
    const list = screen.getByRole('tree', { name: '文档列表' });
    const gear = screen.getByRole('button', { name: '设置' });
    // after the list, which takes the rest of the height: at the foot however long the list is
    expect(list.compareDocumentPosition(gear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(list.nextElementSibling).toBe(gear.parentElement);
    expect(gear).toHaveTextContent(/^$/);
    expect(gear).toHaveAttribute('title', '设置（⌘,）');
    // the 28-high button centres 24 + 14 = 38 above the bottom, as the 44-high controls 16 above the window's bottom do
    expect(gear.parentElement!.style.padding).toBe('9px 8px 24px'); // 8 on either side
    await user.click(gear);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('the gear is switched off while the settings cannot be reached, and is not there when nothing opens them', async () => {
    const onOpenSettings = vi.fn();
    await mount({ props: { onOpenSettings, settingsDisabled: true } });
    expect(screen.getByRole('button', { name: '设置' })).toBeDisabled();
    cleanup();
    await mount();
    expect(screen.queryByRole('button', { name: '设置' })).not.toBeInTheDocument();
  });

  it('shows what went wrong and lets the user dismiss it', async () => {
    const user = await mount({ open: 'a' });
    act(() => lib().setError('排列没有保存成功，列表已恢复成保存过的样子（offline）'));
    expect(screen.getByRole('alert')).toHaveTextContent('排列没有保存成功');
    await user.click(screen.getByRole('button', { name: '关闭提示' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(lib().error).toBeNull();
  });

  it('when the list cannot be read at all: says so and offers to try again', async () => {
    server = installFakeLibraryServer(api, { documents: DOCUMENTS, layout: LAYOUT });
    vi.mocked(api.getLibrary).mockRejectedValueOnce(new Error('Failed to fetch'));
    await lib().load().catch(() => undefined);
    const user = userEvent.setup();
    render(<LibrarySidebar />);
    expect(screen.getByRole('alert')).toHaveTextContent('读不到文档列表');
    await user.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(row('Attention')).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // trying again is starting again: a document gets opened too, as it would have been at start
    await waitFor(() => expect(openId()).not.toBeNull());
    expect(row(server.snapshots.get(openId()!)!.workspace.title)).toHaveAttribute('aria-current', 'page');
  });
});

describe('a click back on the open document while another one is still loading', () => {
  it('calls the switch off: the open document stays', async () => {
    const user = await mount({ open: 'a' });
    const answer = deferred<{ snapshot: WorkspaceSnapshot }>();
    vi.mocked(api.getWorkspace).mockImplementationOnce(() => answer.promise);

    await user.click(row('FlashAttention')); // slow to load…
    expect(openId()).toBe('a');
    await user.click(row('Attention')); // …so the user goes back to where they were
    await act(async () => answer.resolve({ snapshot: structuredClone(server.snapshots.get('d')!) }));

    expect(openId()).toBe('a');
    expect(row('Attention')).toHaveAttribute('aria-current', 'page');
  });
});

describe('moving to another document while a paper is being ingested', () => {
  it('does not ask: the document is left and the paper goes on being taken apart', async () => {
    const user = await mount({ open: 'a' });
    const stop = vi.fn();
    const end = useIngestActivity.getState().begin('a', stop);

    await user.click(row('FlashAttention'));
    await waitFor(() => expect(openId()).toBe('d'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(stop).not.toHaveBeenCalled();
    expect(isIngestRunning('a')).toBe(true);
    end();
  });

  it('does not ask before making a new document either', async () => {
    const user = await mount({ open: 'a' });
    const end = useIngestActivity.getState().begin('a');
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.createWorkspace).toHaveBeenCalledTimes(1);
    expect(openId()).not.toBe('a');
    end();
  });
});

describe('leaving a document whose changes could not be saved', () => {
  /** Attention open with a note the server refuses to save. */
  async function mountUnsaved() {
    const user = await mount({ open: 'a' });
    const accept = vi.mocked(api.saveSnapshot).getMockImplementation()!;
    vi.mocked(api.saveSnapshot).mockImplementation(async (snapshot) => {
      if (snapshot.workspace.id === 'a') throw new Error('disk full');
      return accept(snapshot);
    });
    act(() => canvas().addBox(createBox({ type: 'note', workspaceId: 'a', id: 'n_unsaved' })));
    await act(async () => canvas().flushSave());
    expect(canvas().saveStatus).toBe('error');
    return user;
  }

  it('asks before dropping them; 留下 keeps the document and what is on it', async () => {
    const user = await mountUnsaved();
    await user.click(row('FlashAttention'));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Attention');
    expect(dialog).toHaveTextContent('没能保存');
    expect(openId()).toBe('a');

    await user.click(within(dialog).getByRole('button', { name: '留下' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(openId()).toBe('a');
    expect(canvas().snapshot!.boxes.map((b) => b.id)).toEqual(['n_unsaved']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument(); // nothing is wrong with the list
  });

  it('放弃改动并切换 opens the other document', async () => {
    const user = await mountUnsaved();
    await user.click(row('FlashAttention'));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '放弃改动并切换' }));
    await waitFor(() => expect(openId()).toBe('d'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('asks before making a new document too, and makes none when the answer is 留下', async () => {
    const user = await mountUnsaved();
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(api.createWorkspace).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: '留下' }));
    expect(api.createWorkspace).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '新建文档' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '放弃改动并切换' }));
    await waitFor(() => expect(api.createWorkspace).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(openId()).not.toBe('a'));
    expect(nameInput()).toBeInTheDocument(); // and the new one is ready to be named, as always
  });
});

describe('creating', () => {
  it('新建文档 adds one next to the open document, opens it, and lets the user name it right away', async () => {
    const user = await mount({ open: 'b' }); // BERT, inside Transformer 系列
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    const input = (await screen.findByRole('textbox', { name: '名称' })) as HTMLInputElement;
    expect(input.value).toBe('未命名文档');
    expect(input).toHaveFocus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, '未命名文档'.length]);
    const id = openId()!;
    expect(id).not.toBe('b');
    expect(server.shape()).toBe(`a,F1[b,F2[c],${id}],F3[],d`);

    await user.keyboard('RoBERTa 精读{Enter}');
    await waitFor(() => expect(server.snapshots.get(id)!.workspace.title).toBe('RoBERTa 精读'));
    expect(screen.queryByRole('textbox', { name: '名称' })).not.toBeInTheDocument();
    expect(row('RoBERTa 精读')).toHaveAttribute('aria-current', 'page');
    expect(row('RoBERTa 精读')).toHaveFocus();
    expect(canvas().snapshot!.workspace.title).toBe('RoBERTa 精读');
  });

  it('新建文档 goes to the end of the top level when the open document is on the top level', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    expect(server.shape()).toBe(`a,F1[b,F2[c]],F3[],d,${openId()}`);
  });

  it('Esc keeps the default name', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    await user.keyboard('不要这个名字{Escape}');
    expect(screen.queryByRole('textbox', { name: '名称' })).not.toBeInTheDocument();
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    expect(row('未命名文档')).toHaveFocus();
  });

  it('Enter on the default name keeps it, and it is not taken for a name the user gave', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    await user.keyboard('{Enter}');
    await lib().settled();
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    expect(row('未命名文档')).toHaveFocus();
    // so a paper imported into it later still gives the document its title
    expect(canvas().snapshot!.workspace.titleSetByUser).not.toBe(true);
  });

  it('an empty name changes nothing', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    const input = await screen.findByRole('textbox', { name: '名称' });
    await user.clear(input);
    await user.keyboard('   {Enter}');
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    expect(row('未命名文档')).toBeInTheDocument();
  });

  it('clicking elsewhere keeps what was typed', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    await user.keyboard('读书笔记');
    act(() => nameInput().blur());
    await waitFor(() => expect(row('读书笔记')).toBeInTheDocument());
    expect(api.renameWorkspace).toHaveBeenCalledTimes(1);
  });

  it('Enter that only confirms a Chinese input-method candidate does not finish the rename', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    const input = await screen.findByRole('textbox', { name: '名称' });
    fireEvent.change(input, { target: { value: 'jingdu' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(nameInput()).toBeInTheDocument();
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '精读' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(row('精读')).toBeInTheDocument());
  });

  it('新建文件夹 adds one at the end of the top level and lets the user name it', async () => {
    const user = await mount({ open: 'b' });
    await user.click(screen.getByRole('button', { name: '新建文件夹' }));
    const input = (await screen.findByRole('textbox', { name: '名称' })) as HTMLInputElement;
    expect(input.value).toBe('未命名文件夹');
    expect(input).toHaveFocus();
    await user.keyboard('综述{Enter}');
    await lib().settled();
    expect(rowNames().at(-1)).toBe('1:综述');
    const created = server.library().at(-1)!;
    expect(created).toMatchObject({ kind: 'folder', name: '综述', children: [] });
    expect(openId()).toBe('b'); // making a folder does not change what is open
  });
});

describe('renaming', () => {
  it('F2 renames the focused document', async () => {
    const user = await mount({ open: 'a' });
    focusRow('FlashAttention');
    await user.keyboard('{F2}');
    expect(nameInput().value).toBe('FlashAttention');
    await user.keyboard('FlashAttention 精读{Enter}');
    await waitFor(() => expect(server.snapshots.get('d')!.workspace.title).toBe('FlashAttention 精读'));
    expect(row('FlashAttention 精读')).toHaveFocus();
    expect(openId()).toBe('a'); // renaming does not open it
  });

  it('a name typed again as it was, with spaces around it, is no rename', async () => {
    const user = await mount({ open: 'a' });
    focusRow('Attention');
    await user.keyboard('{F2}');
    await user.keyboard(' Attention {Enter}');
    await lib().settled();
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    expect(canvas().snapshot!.workspace.titleSetByUser).not.toBe(true);
    expect(canvas().saveStatus).toBe('idle'); // nothing changed on the canvas either
  });

  it('a click in the name field places the caret: it neither opens the document nor folds the folder', async () => {
    const user = await mount({ open: 'a' });
    const reads = vi.mocked(api.getWorkspace).mock.calls.length;
    focusRow('FlashAttention');
    await user.keyboard('{F2}');
    await user.click(nameInput());
    await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
    expect(nameInput()).toHaveFocus();
    expect(api.getWorkspace).toHaveBeenCalledTimes(reads);
    expect(openId()).toBe('a');
    await user.keyboard('{Escape}');

    focusRow('Transformer 系列');
    await user.keyboard('{F2}');
    await user.click(nameInput());
    expect(row('Transformer 系列')).toHaveAttribute('aria-expanded', 'true');
  });

  it('F2 renames the focused folder', async () => {
    const user = await mount({ open: 'a' });
    focusRow('Transformer 系列');
    await user.keyboard('{F2}');
    await user.keyboard('ML{Enter}');
    await lib().settled();
    expect(findNode(server.library(), 'F1')!.node).toMatchObject({ name: 'ML' });
    expect(row('ML')).toHaveAttribute('aria-expanded', 'true'); // renaming did not fold it
  });

  it('the name field takes no more than the 200 characters the server accepts', async () => {
    const user = await mount({ open: 'a' });
    focusRow('FlashAttention');
    await user.keyboard('{F2}');
    expect(nameInput()).toHaveAttribute('maxlength', '200');
  });

  it('typing in the name field does not move the selection or trigger other keys', async () => {
    const user = await mount({ open: 'a' });
    focusRow('FlashAttention');
    await user.keyboard('{F2}');
    await user.keyboard('{ArrowUp}{ArrowDown}{Home}{End}{Delete}{Backspace} a');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(nameInput()).toHaveFocus();
  });
});

describe('deleting', () => {
  const DOCUMENT_GOES = '文档会放进回收站，30 天内可以在侧栏下方的回收站里恢复。';
  const FOLDER_GOES = '里面的 2 份文档会一起放进回收站，30 天内可以在侧栏下方的回收站里恢复。';

  it('asks before deleting a document, says where it goes, and starts on 取消', async () => {
    const user = await mount({ open: 'a' });
    focusRow('FlashAttention');
    await user.keyboard('{Delete}');
    const dialog = screen.getByRole('alertdialog', { name: '删除文档「FlashAttention」？' });
    expect(dialog).toHaveAccessibleDescription(DOCUMENT_GOES);
    expect(within(dialog).getByRole('button', { name: '取消' })).toHaveFocus();

    await user.click(within(dialog).getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(server.snapshots.has('d')).toBe(true);
    expect(row('FlashAttention')).toHaveFocus();

    await user.keyboard('{Delete}');
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(queryRow('FlashAttention')).not.toBeInTheDocument());
    expect(server.snapshots.has('d')).toBe(false);
    expect(openId()).toBe('a');
  });

  it('⌘⌫ deletes too, and Esc in the question means no', async () => {
    const user = await mount({ open: 'a' });
    focusRow('FlashAttention');
    await user.keyboard('{Meta>}{Backspace}{/Meta}');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(server.snapshots.has('d')).toBe(true);
  });

  it('a plain Backspace deletes nothing', async () => {
    const user = await mount({ open: 'a' });
    focusRow('FlashAttention');
    await user.keyboard('{Backspace}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('deleting the open document shows the next one', async () => {
    const user = await mount({ open: 'b' });
    focusRow('BERT');
    await user.keyboard('{Delete}');
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(openId()).toBe('c'));
    expect(queryRow('BERT')).not.toBeInTheDocument();
    expect(row('Longformer')).toHaveAttribute('aria-current', 'page');
  });

  it('deletes an empty folder without asking', async () => {
    const user = await mount({ open: 'a' });
    focusRow('空文件夹');
    await user.keyboard('{Delete}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() => expect(queryRow('空文件夹')).not.toBeInTheDocument());
    expect(api.deleteFolder).toHaveBeenCalledWith('F3');
    expect(server.snapshots.size).toBe(4);
  });

  it('asks before deleting a folder with documents in it, and says how many go with it', async () => {
    const user = await mount({ open: 'a' });
    focusRow('Transformer 系列');
    await user.keyboard('{Delete}');
    const dialog = screen.getByRole('alertdialog', { name: '删除文件夹「Transformer 系列」？' });
    expect(dialog).toHaveAccessibleDescription(FOLDER_GOES);
    await user.click(within(dialog).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(queryRow('Transformer 系列')).not.toBeInTheDocument());
    expect([...server.snapshots.keys()]).toEqual(['a', 'd']);
    expect(rowNames()).toEqual(['1:Attention', '1:空文件夹', '1:FlashAttention']);
  });

  it('counts the documents in the folder however deep they are, not the entries of the folder', async () => {
    // Transformer 系列 holds one entry (the folder 还没读的), and two documents in it
    const layout = [doc('a'), folder('F1', 'Transformer 系列', [folder('F2', '还没读的', [doc('b'), doc('c')])]), folder('F3', '空文件夹'), doc('d')];
    const user = await mount({ open: 'a', layout });
    focusRow('Transformer 系列');
    await user.keyboard('{Delete}');
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(FOLDER_GOES);
  });

  it('the confirm says that the ingest will stop, and deleting stops it', async () => {
    const user = await mount({ open: 'a' });
    const stop = vi.fn();
    useIngestActivity.getState().begin('b', stop); // BERT is being taken apart while Attention is read
    focusRow('BERT');
    await user.keyboard('{Delete}');
    const dialog = screen.getByRole('alertdialog', { name: '删除文档「BERT」？' });
    expect(dialog).toHaveAccessibleDescription(`${DOCUMENT_GOES}这篇论文正在拆解，删除后拆解会停止。`);
    expect(stop).not.toHaveBeenCalled(); // asking stops nothing
    await user.click(within(dialog).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(queryRow('BERT')).not.toBeInTheDocument());
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('says nothing about an ingest when it is another document that is being taken apart', async () => {
    const user = await mount({ open: 'a' });
    const end = useIngestActivity.getState().begin('b');
    focusRow('FlashAttention');
    await user.keyboard('{Delete}');
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(DOCUMENT_GOES);
    end();
  });

  it('the confirm for a folder says so when a paper in it, however deep, is being taken apart', async () => {
    const user = await mount({ open: 'a' });
    const stop = vi.fn();
    useIngestActivity.getState().begin('c', stop); // Longformer, two folders deep
    focusRow('Transformer 系列');
    await user.keyboard('{Delete}');
    const dialog = screen.getByRole('alertdialog', { name: '删除文件夹「Transformer 系列」？' });
    expect(dialog).toHaveAccessibleDescription(`${FOLDER_GOES}其中有论文正在拆解，删除后拆解会停止。`);
    await user.click(within(dialog).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(queryRow('Transformer 系列')).not.toBeInTheDocument());
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('the confirm for a folder says nothing about an ingest when the paper being taken apart is outside it', async () => {
    const user = await mount({ open: 'a' });
    const end = useIngestActivity.getState().begin('d');
    focusRow('Transformer 系列');
    await user.keyboard('{Delete}');
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(FOLDER_GOES);
    end();
  });

  it('after a delete the focus goes to the row that took its place', async () => {
    const user = await mount({ open: 'a' });
    focusRow('空文件夹');
    await user.keyboard('{Delete}');
    await waitFor(() => expect(queryRow('空文件夹')).not.toBeInTheDocument());
    await waitFor(() => expect(row('FlashAttention')).toHaveFocus());
  });
});

describe('the menu of a row', () => {
  const items = () => within(screen.getByRole('menu')).getAllByRole('menuitem').map((i) => i.textContent);

  it('right-click on a document: 打开 / 重命名 / 删除', async () => {
    const user = await mount({ open: 'a' });
    fireEvent.contextMenu(row('FlashAttention'), { clientX: 40, clientY: 50 });
    expect(items()).toEqual(['打开', '重命名', '删除']);
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '打开' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await waitFor(() => expect(openId()).toBe('d'));
  });

  it('right-click on a folder: 新建文档 puts it inside, and opens the folder if it was closed', async () => {
    const user = await mount({ open: 'a' });
    await user.click(row('空文件夹')); // close it
    expect(row('空文件夹')).toHaveAttribute('aria-expanded', 'false');
    fireEvent.contextMenu(row('空文件夹'), { clientX: 40, clientY: 50 });
    expect(items()).toEqual(['新建文档', '新建文件夹', '重命名', '删除']);
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    expect(server.shape()).toBe(`a,F1[b,F2[c]],F3[${openId()}],d`);
    expect(row('空文件夹')).toHaveAttribute('aria-expanded', 'true');
  });

  it('right-click on a folder: 新建文件夹 puts it inside', async () => {
    const user = await mount({ open: 'a' });
    fireEvent.contextMenu(row('Transformer 系列'), { clientX: 40, clientY: 50 });
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '新建文件夹' }));
    expect(nameInput().value).toBe('未命名文件夹');
    await user.keyboard('{Enter}');
    await lib().settled();
    expect(findNode(server.library(), 'F1')!.node).toMatchObject({ children: [{ id: 'b' }, { id: 'F2' }, { kind: 'folder', name: '未命名文件夹' }] });
  });

  it('right-click on a closed folder: 新建文件夹 opens the folder, so that the new one can be named', async () => {
    const user = await mount({ open: 'a' });
    await user.click(row('Transformer 系列')); // close it
    fireEvent.contextMenu(row('Transformer 系列'), { clientX: 40, clientY: 50 });
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '新建文件夹' }));
    expect(row('Transformer 系列')).toHaveAttribute('aria-expanded', 'true');
    expect(nameInput().value).toBe('未命名文件夹');
  });

  it('新建文档 in a closed folder shows the new row also when no document was open before', async () => {
    useSidebarPrefs.setState({ collapsedFolderIds: ['F3'] });
    const user = await mount(); // nothing is open: the document made now is the first one this sidebar sees opened
    fireEvent.contextMenu(row('空文件夹'), { clientX: 40, clientY: 50 });
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '新建文档' }));
    expect(await screen.findByRole('textbox', { name: '名称' })).toHaveValue('未命名文档');
    expect(row('空文件夹')).toHaveAttribute('aria-expanded', 'true');
  });

  it('重命名 and 删除 from the menu do what the keys do', async () => {
    const user = await mount({ open: 'a' });
    fireEvent.contextMenu(row('FlashAttention'), { clientX: 40, clientY: 50 });
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '重命名' }));
    expect(nameInput().value).toBe('FlashAttention');
    await user.keyboard('{Escape}');
    fireEvent.contextMenu(row('FlashAttention'), { clientX: 40, clientY: 50 });
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '删除' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('FlashAttention');
  });

  it('right-click on the empty part of the list: new things for the top level', async () => {
    const user = await mount({ open: 'b' });
    fireEvent.contextMenu(screen.getByRole('tree', { name: '文档列表' }), { clientX: 40, clientY: 500 });
    expect(items()).toEqual(['新建文档', '新建文件夹']);
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    expect(server.shape()).toBe(`a,F1[b,F2[c]],F3[],d,${openId()}`);
  });

  it('the ⋯ button of a row opens the same menu, without opening the document', async () => {
    const user = await mount({ open: 'a' });
    await user.click(within(row('FlashAttention')).getByRole('button', { name: '更多操作' }));
    expect(items()).toEqual(['打开', '重命名', '删除']);
    expect(openId()).toBe('a');
  });

  it('Esc closes it and gives the focus back to the row; Shift+F10 opens it from the keyboard', async () => {
    const user = await mount({ open: 'a' });
    focusRow('FlashAttention');
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(row('FlashAttention')).toHaveFocus();
    expect(openId()).toBe('a');
  });

  it('leaves the right-click menu of the name field to the system (copy, paste)', async () => {
    const user = await mount({ open: 'a' });
    focusRow('FlashAttention');
    await user.keyboard('{F2}');
    const notPrevented = fireEvent.contextMenu(nameInput(), { clientX: 40, clientY: 50 });
    expect(notPrevented).toBe(true);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});

describe('the keyboard', () => {
  it('arrows walk the rows; right opens a folder then steps in; left closes it or goes to its folder', async () => {
    const user = await mount({ open: 'a' });
    await user.click(row('Transformer 系列')); // close it; it now has the focus
    expect(row('Transformer 系列')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(row('Attention')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(row('Transformer 系列')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(row('Transformer 系列')).toHaveAttribute('aria-expanded', 'true');
    expect(row('Transformer 系列')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(row('BERT')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(row('Transformer 系列')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(row('Transformer 系列')).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{End}');
    expect(row('FlashAttention')).toHaveFocus();
    await user.keyboard('{ArrowDown}'); // already the last row
    expect(row('FlashAttention')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(row('Attention')).toHaveFocus();
    expect(openId()).toBe('a'); // walking does not open anything
  });

  it('Enter opens the focused document, or opens and closes the focused folder', async () => {
    const user = await mount({ open: 'a' });
    focusRow('FlashAttention');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(openId()).toBe('d'));
    focusRow('Transformer 系列');
    await user.keyboard('{Enter}');
    expect(row('Transformer 系列')).toHaveAttribute('aria-expanded', 'false');
  });

  it('right on a document, or on an open folder with nothing in it, stays where it is', async () => {
    const user = await mount({ open: 'a' });
    focusRow('Attention');
    await user.keyboard('{ArrowRight}');
    expect(row('Attention')).toHaveFocus();
    focusRow('空文件夹');
    await user.keyboard('{ArrowRight}');
    expect(row('空文件夹')).toHaveFocus();
  });

  it('takes the keys it handles (the list does not scroll) and leaves the rest to the window: digits, ⌘Z, ⌘K', async () => {
    await mount({ open: 'a' });
    /** true: the sidebar took the key (the browser and the window's own shortcuts leave it alone). */
    const taken = (init: KeyboardEventInit) => !fireEvent.keyDown(row('FlashAttention'), init);
    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'ArrowLeft', 'ArrowRight', 'F2']) expect(taken({ key }), key).toBe(true);
    await userEvent.setup().keyboard('{Escape}'); // leave the name field F2 opened
    for (const key of ['1', '5', 'a', 'Tab', 'Backspace']) expect(taken({ key }), key).toBe(false);
    expect(taken({ key: 'z', metaKey: true })).toBe(false);
    expect(taken({ key: 'z', metaKey: true, shiftKey: true })).toBe(false);
    expect(taken({ key: 'k', ctrlKey: true })).toBe(false);
    expect(openId()).toBe('a');
  });

  it('only one row is in the tab order', async () => {
    await mount({ open: 'b' });
    const tabbable = screen.getAllByRole('treeitem').filter((r) => r.tabIndex === 0);
    expect(tabbable.map((r) => r.getAttribute('aria-label'))).toEqual(['BERT']);
  });
});

describe('dragging rows', () => {
  const START = 'a,F1[b,F2[c]],F3[],d';
  const tree = () => screen.getByRole('tree', { name: '文档列表' });

  /** What the browser hands every event of one drag: the row puts its mark in at the start, later events see it. */
  function dataTransfer(types: string[] = []) {
    const data = new Map<string, string>(types.map((t) => [t, '']));
    return {
      effectAllowed: 'uninitialized',
      dropEffect: 'none',
      get types() {
        return [...data.keys()];
      },
      setData: (type: string, value: string) => void data.set(type, value),
      getData: (type: string) => data.get(type) ?? '',
      setDragImage: () => undefined,
    };
  }

  /** jsdom has no DragEvent, so the event is put together by hand: a position and the data transfer. */
  function drag(type: 'dragStart' | 'dragEnter' | 'dragOver' | 'drop' | 'dragEnd' | 'dragLeave', on: Element, transfer: object, clientY = 0) {
    const event = createEvent[type](on, { dataTransfer: transfer });
    Object.defineProperty(event, 'clientY', { value: clientY });
    fireEvent(on, event);
    return event;
  }

  /** jsdom lays nothing out: give the row the place it would have on screen, from y = 100 to y = 130. */
  function placed(name: string) {
    const el = row(name);
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 130, height: 30, left: 8, right: 252, width: 244, x: 8, y: 100, toJSON: () => ({}) } as DOMRect);
    return el;
  }

  /** Drag the row `from` onto `to` (`part`: 0 is its top edge, 1 its bottom edge) or onto the empty part of the list. */
  async function dragRow(from: string, to: string | 'empty', part = 0.5) {
    const transfer = dataTransfer();
    const source = row(from);
    drag('dragStart', source, transfer);
    const target = to === 'empty' ? tree() : placed(to);
    const y = to === 'empty' ? 600 : 100 + 30 * part;
    const over = drag('dragOver', target, transfer, y);
    if (over.defaultPrevented) drag('drop', target, transfer, y); // the browser only drops where dragover said yes
    drag('dragEnd', source, transfer);
    await lib().settled();
    return over;
  }

  it('onto the upper half of a document: lands before it', async () => {
    await mount({ open: 'a' });
    const over = await dragRow('FlashAttention', 'Attention', 0.25);
    expect(over.defaultPrevented).toBe(true);
    expect(server.shape()).toBe('d,a,F1[b,F2[c]],F3[]');
    expect(rowNames()[0]).toBe('1:FlashAttention');
  });

  it('onto the lower half of a document: lands after it, in the folder that document is in', async () => {
    await mount({ open: 'a' });
    await dragRow('FlashAttention', 'BERT', 0.75);
    expect(server.shape()).toBe('a,F1[b,d,F2[c]],F3[]');
    expect(rowNames()).toContain('2:FlashAttention');
  });

  it('onto the middle of a folder: goes inside, at the end', async () => {
    await mount({ open: 'a' });
    await dragRow('Attention', 'Transformer 系列', 0.5);
    expect(server.shape()).toBe('F1[b,F2[c],a],F3[],d');
  });

  it('onto the top third of a folder: lands before the folder', async () => {
    await mount({ open: 'a' });
    await dragRow('FlashAttention', 'Transformer 系列', 0.1);
    expect(server.shape()).toBe('a,d,F1[b,F2[c]],F3[]');
  });

  it('onto the bottom third of an open folder with things in it: becomes its first entry', async () => {
    await mount({ open: 'a' });
    await dragRow('FlashAttention', 'Transformer 系列', 0.9);
    expect(server.shape()).toBe('a,F1[d,b,F2[c]],F3[]');
  });

  it('onto the bottom third of an empty folder: lands after the folder', async () => {
    await mount({ open: 'a' });
    await dragRow('Attention', '空文件夹', 0.9);
    expect(server.shape()).toBe('F1[b,F2[c]],F3[],a,d');
  });

  it('onto the bottom third of a closed folder: lands after the folder', async () => {
    const user = await mount({ open: 'a' });
    await user.click(row('Transformer 系列'));
    await dragRow('Attention', 'Transformer 系列', 0.9);
    expect(server.shape()).toBe('F1[b,F2[c]],a,F3[],d');
  });

  it('onto the empty part below the list: goes to the end of the top level', async () => {
    await mount({ open: 'a' });
    await dragRow('BERT', 'empty');
    expect(server.shape()).toBe('a,F1[F2[c]],F3[],d,b');
    expect(rowNames().at(-1)).toBe('1:BERT');
  });

  it('a folder moves with everything in it', async () => {
    await mount({ open: 'a' });
    await dragRow('Transformer 系列', 'FlashAttention', 0.75);
    expect(server.shape()).toBe('a,F3[],d,F1[b,F2[c]]');
  });

  it('a folder cannot go into itself or into anything inside it', async () => {
    await mount({ open: 'a' });
    for (const [onto, part] of [['还没读的', 0.5], ['还没读的', 0.1], ['BERT', 0.25], ['Longformer', 0.75], ['Transformer 系列', 0.5]] as const) {
      const over = await dragRow('Transformer 系列', onto, part);
      expect(over.defaultPrevented, `${onto} ${part}`).toBe(false);
      expect(row(onto)).not.toHaveAttribute('data-drop');
    }
    expect(api.saveLibrary).not.toHaveBeenCalled();
    expect(server.shape()).toBe(START);
  });

  it('dropping a row where it already is changes nothing and sends nothing', async () => {
    await mount({ open: 'a' });
    const same: [string, string, number][] = [
      ['Attention', 'Attention', 0.25], // onto itself
      ['Attention', 'Transformer 系列', 0.1], // before the row that already follows it
      ['FlashAttention', '空文件夹', 0.9], // after the row that already precedes it
      ['FlashAttention', 'empty', 0], // the end, and it is the last one
      ['BERT', 'Transformer 系列', 0.9], // first in its folder, and it is the first
    ];
    for (const [from, to, part] of same) {
      const over = await dragRow(from, to, part);
      expect(over.defaultPrevented, `${from} → ${to}`).toBe(false);
    }
    expect(api.saveLibrary).not.toHaveBeenCalled();
    expect(server.shape()).toBe(START);
  });

  it('marks the place as soon as the row is dragged onto another row, before the first move over it', async () => {
    // A browser tells a row "something is being dragged onto you" (dragenter) before the first "…is moving over
    // you" (dragover), and may hold the second back for a while. The mark must not wait for it, and neither must
    // the browser's answer to "may it be let go here": a row let go right after it was reached would be refused.
    await mount({ open: 'a' });
    const transfer = dataTransfer();
    const source = row('Longformer');
    drag('dragStart', source, transfer);

    const document = placed('Attention');
    const entered = drag('dragEnter', document, transfer, 105);
    expect(document).toHaveAttribute('data-drop', 'before');
    expect(entered.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe('move');

    drag('drop', document, transfer, 105);
    drag('dragEnd', source, transfer);
    await lib().settled();
    expect(server.shape()).toBe('c,a,F1[b,F2[]],F3[],d');
  });

  it('shows where the row will land while it is dragged, and clears the marks afterwards', async () => {
    await mount({ open: 'a' });
    const transfer = dataTransfer();
    const source = row('Longformer'); // two folders deep, so every place tried below is a real move
    drag('dragStart', source, transfer);
    expect(transfer.effectAllowed).toBe('move');
    // marked as a row of this list and nothing else: let go over a text field elsewhere, it must not type its name
    expect(transfer.types).toEqual(['application/x-maxresearch-library-node']);
    expect(source).toHaveAttribute('data-dragging', 'true');

    const document = placed('Attention');
    drag('dragOver', document, transfer, 105);
    expect(document).toHaveAttribute('data-drop', 'before');
    drag('dragOver', document, transfer, 125);
    expect(document).toHaveAttribute('data-drop', 'after');

    const folder = placed('Transformer 系列');
    drag('dragOver', folder, transfer, 115);
    expect(folder).toHaveAttribute('data-drop', 'inside');
    expect(document).not.toHaveAttribute('data-drop');
    drag('dragOver', folder, transfer, 128);
    expect(folder).toHaveAttribute('data-drop', 'inside-first');

    drag('dragOver', tree(), transfer, 600);
    expect(tree()).toHaveAttribute('data-drop', 'end');
    expect(folder).not.toHaveAttribute('data-drop');

    drag('dragEnd', source, transfer); // let go outside the list: nothing moves
    expect(source).not.toHaveAttribute('data-dragging');
    expect(tree()).not.toHaveAttribute('data-drop');
    await lib().settled();
    expect(api.saveLibrary).not.toHaveBeenCalled();
  });

  it('after the drop the marks are gone, also when the browser never says that the drag ended', async () => {
    await mount({ open: 'a' });
    const transfer = dataTransfer();
    drag('dragStart', row('FlashAttention'), transfer);
    const target = placed('Attention');
    drag('dragOver', target, transfer, 105);
    drag('drop', target, transfer, 105);
    await lib().settled();
    expect(server.shape()).toBe('d,a,F1[b,F2[c]],F3[]');
    expect(row('FlashAttention')).not.toHaveAttribute('data-dragging');
    expect(row('Attention')).not.toHaveAttribute('data-drop');
    expect(tree()).not.toHaveAttribute('data-drag-active');
  });

  it('the mark goes away when the pointer leaves the list', async () => {
    await mount({ open: 'a' });
    const transfer = dataTransfer();
    drag('dragStart', row('FlashAttention'), transfer);
    const document = placed('Attention');
    drag('dragOver', document, transfer, 105);
    expect(document).toHaveAttribute('data-drop', 'before');
    drag('dragLeave', tree(), transfer);
    expect(document).not.toHaveAttribute('data-drop');
  });

  it('beside a row, in the side padding of the list, counts as that row (not as the empty part)', async () => {
    await mount({ open: 'a' });
    const transfer = dataTransfer();
    drag('dragStart', row('FlashAttention'), transfer);
    const document = placed('Attention');
    drag('dragOver', tree(), transfer, 105);
    expect(document).toHaveAttribute('data-drop', 'before');
    expect(tree()).not.toHaveAttribute('data-drop');
  });

  it('takes no notice of things dragged in from elsewhere (a file, a page of a PDF)', async () => {
    await mount({ open: 'a' });
    const document = placed('Attention');
    const over = drag('dragOver', document, dataTransfer(['Files']), 105);
    expect(over.defaultPrevented).toBe(false);
    expect(document).not.toHaveAttribute('data-drop');
    const overList = drag('dragOver', tree(), dataTransfer(['Files']), 600);
    expect(overList.defaultPrevented).toBe(false);
    expect(tree()).not.toHaveAttribute('data-drop');
  });

  it('a drag of something else is not taken for the row that was dragged last', async () => {
    await mount({ open: 'a' });
    drag('dragStart', row('FlashAttention'), dataTransfer()); // a row drag whose end never arrived here
    const document = placed('Attention');
    const over = drag('dragOver', document, dataTransfer(['Files']), 105);
    expect(over.defaultPrevented).toBe(false);
    expect(document).not.toHaveAttribute('data-drop');
  });

  it('holding the row over a closed folder for a moment opens the folder', async () => {
    const user = await mount({ open: 'a' });
    await user.click(row('Transformer 系列'));
    expect(row('Transformer 系列')).toHaveAttribute('aria-expanded', 'false');
    vi.useFakeTimers();
    try {
      const transfer = dataTransfer();
      drag('dragStart', row('FlashAttention'), transfer);
      const folder = placed('Transformer 系列');
      drag('dragOver', folder, transfer, 115);
      act(() => void vi.advanceTimersByTime(300));
      drag('dragOver', folder, transfer, 116); // still there: the wait does not start again
      act(() => void vi.advanceTimersByTime(299));
      expect(folder).toHaveAttribute('aria-expanded', 'false');
      act(() => void vi.advanceTimersByTime(1));
      expect(folder).toHaveAttribute('aria-expanded', 'true');
      expect(row('BERT')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('moving on before that leaves the folder closed', async () => {
    const user = await mount({ open: 'a' });
    await user.click(row('Transformer 系列'));
    vi.useFakeTimers();
    try {
      const transfer = dataTransfer();
      const source = row('FlashAttention');
      drag('dragStart', source, transfer);
      drag('dragOver', placed('Transformer 系列'), transfer, 115);
      act(() => void vi.advanceTimersByTime(400));
      drag('dragOver', placed('Attention'), transfer, 105);
      act(() => void vi.advanceTimersByTime(1000));
      expect(row('Transformer 系列')).toHaveAttribute('aria-expanded', 'false');

      drag('dragOver', placed('Transformer 系列'), transfer, 115);
      act(() => void vi.advanceTimersByTime(400));
      drag('dragEnd', source, transfer); // let go
      act(() => void vi.advanceTimersByTime(1000));
      expect(row('Transformer 系列')).toHaveAttribute('aria-expanded', 'false');
    } finally {
      vi.useRealTimers();
    }
  });

  it('moving the open document leaves it open (it is not loaded again)', async () => {
    await mount({ open: 'a' });
    const loads = vi.mocked(api.getWorkspace).mock.calls.length;
    await dragRow('Attention', 'FlashAttention', 0.75);
    expect(server.shape()).toBe('F1[b,F2[c]],F3[],d,a');
    expect(openId()).toBe('a');
    expect(row('Attention')).toHaveAttribute('aria-current', 'page');
    expect(api.getWorkspace).toHaveBeenCalledTimes(loads);
  });

  it('a row can be dragged, except while its name is being typed', async () => {
    const user = await mount({ open: 'a' });
    expect(row('FlashAttention')).toHaveAttribute('draggable', 'true');
    focusRow('FlashAttention');
    await user.keyboard('{F2}');
    expect(row('FlashAttention')).toHaveAttribute('draggable', 'false');
    expect(row('Attention')).toHaveAttribute('draggable', 'true');
  });

  it('Alt+↓ and Alt+↑ move the focused row among its neighbours and keep the keyboard on it', async () => {
    const user = await mount({ open: 'a' });
    focusRow('Attention');
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await lib().settled();
    expect(server.shape()).toBe('F1[b,F2[c]],a,F3[],d'); // past the whole folder, not into it
    expect(row('Attention')).toHaveFocus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await lib().settled();
    expect(server.shape()).toBe('F1[b,F2[c]],F3[],a,d');
    expect(row('Attention')).toHaveFocus();
    await user.keyboard('{Alt>}{ArrowUp}{ArrowUp}{/Alt}');
    await lib().settled();
    expect(server.shape()).toBe(START);
    expect(row('Attention')).toHaveFocus();
  });

  it('Alt+arrows stop at the ends of the folder the row is in', async () => {
    const user = await mount({ open: 'a' });
    focusRow('Attention');
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}'); // already first
    focusRow('BERT'); // first of two in Transformer 系列
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await lib().settled();
    expect(server.shape()).toBe('a,F1[F2[c],b],F3[],d');
    const saves = vi.mocked(api.saveLibrary).mock.calls.length;
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}'); // already last in the folder: it does not leave it
    await lib().settled();
    expect(server.shape()).toBe('a,F1[F2[c],b],F3[],d');
    expect(api.saveLibrary).toHaveBeenCalledTimes(saves);
    expect(saves).toBe(1);
  });
});

describe('the frame around the tree', () => {
  it('shows the save state next to the title', async () => {
    await mount({ open: 'a' });
    const state = screen.getByRole('status', { name: '保存状态' });
    expect(state).toBeEmptyDOMElement(); // just opened: nothing to say yet

    act(() => canvas().addBox(createBox({ type: 'note', workspaceId: 'a', id: 'n1' })));
    expect(state).toHaveTextContent('未保存');

    const held = deferred<{ workspace: WorkspaceSnapshot['workspace'] }>();
    vi.mocked(api.saveSnapshot).mockImplementationOnce(() => held.promise);
    let saved!: Promise<void>;
    act(() => void (saved = canvas().flushSave()));
    expect(state).toHaveTextContent('保存中…');
    await act(async () => {
      held.resolve({ workspace: canvas().snapshot!.workspace });
      await saved;
    });
    expect(state).toHaveTextContent('已保存');

    expect(state.style.color).toBe('var(--sk-ink3)');

    vi.mocked(api.saveSnapshot).mockRejectedValueOnce(new Error('disk full'));
    act(() => canvas().addBox(createBox({ type: 'note', workspaceId: 'a', id: 'n2' })));
    await act(async () => canvas().flushSave());
    expect(state).toHaveTextContent('保存失败');
    expect(state.style.color).toBe('var(--sk-danger)'); // the one state that needs the user
  });

  it('shows no save state while no document is open', async () => {
    await mount();
    expect(screen.getByRole('complementary', { name: '文档侧栏' })).toHaveTextContent('文档');
    expect(screen.queryByRole('status', { name: '保存状态' })).not.toBeInTheDocument();
  });

  it('收起侧栏 hides the sidebar (remembered)', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '收起侧栏' }));
    expect(prefs().open).toBe(false);
  });

  it('is as wide as the stored width', async () => {
    useSidebarPrefs.setState({ width: 297 });
    await mount({ open: 'a' });
    expect(screen.getByRole('complementary', { name: '文档侧栏' })).toHaveStyle({ width: '297px' });
  });

  it('dragging its right edge changes the width, between 200 and 480', async () => {
    await mount() // no document open: no argument tree beside the canvas;
    const edge = screen.getByRole('separator', { name: '调整侧栏宽度' });
    fireEvent.mouseDown(edge, { clientX: 260, button: 0 });
    fireEvent.mouseMove(window, { clientX: 320 });
    expect(prefs().width).toBe(320);
    expect(edge).toHaveAttribute('aria-valuenow', '320');
    fireEvent.mouseMove(window, { clientX: 9999 });
    expect(prefs().width).toBe(480);
    fireEvent.mouseMove(window, { clientX: 0 });
    expect(prefs().width).toBe(200);
    fireEvent.mouseUp(window);
    fireEvent.mouseMove(window, { clientX: 300 }); // not dragging any more
    expect(prefs().width).toBe(200);
  });

  it('only the main mouse button drags the edge', async () => {
    await mount() // no document open: no argument tree beside the canvas;
    fireEvent.mouseDown(screen.getByRole('separator', { name: '调整侧栏宽度' }), { clientX: 260, button: 2 });
    fireEvent.mouseMove(window, { clientX: 320 });
    expect(prefs().width).toBe(260);
  });

  it('the edge works from the keyboard', async () => {
    const user = await mount() // no document open: no argument tree beside the canvas;
    const edge = screen.getByRole('separator', { name: '调整侧栏宽度' });
    expect(edge).toHaveAttribute('aria-valuemin', '200');
    expect(edge).toHaveAttribute('aria-valuemax', '480');
    act(() => edge.focus());
    await user.keyboard('{ArrowRight}');
    expect(prefs().width).toBe(276);
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(prefs().width).toBe(244);
    await user.keyboard('{End}');
    expect(prefs().width).toBe(480);
    await user.keyboard('{Home}');
    expect(prefs().width).toBe(200);
  });

  it('a double click on the edge puts the width back', async () => {
    await mount() // no document open: no argument tree beside the canvas;
    act(() => prefs().setWidth(400));
    const edge = screen.getByRole('separator', { name: '调整侧栏宽度' });
    // What a browser sends for a double click here: press, release, second press, release. While the button is
    // down a full-window layer is up (it keeps the drag ours over embedded frames), so the releases land on that
    // layer and the browser's own dblclick event never reaches the edge. The second press is what tells us.
    fireEvent.mouseDown(edge, { clientX: 400, button: 0, detail: 1 });
    fireEvent.mouseUp(window, { clientX: 400 });
    expect(prefs().width).toBe(400);
    fireEvent.mouseDown(edge, { clientX: 400, button: 0, detail: 2 });
    expect(prefs().width).toBe(260);
    fireEvent.mouseMove(window, { clientX: 470 }); // a shaky second click is not a drag
    fireEvent.mouseUp(window, { clientX: 470 });
    expect(prefs().width).toBe(260);
  });
});

describe('a window too narrow for the stored width', () => {
  const aside = () => screen.getByRole('complementary', { name: '文档侧栏' });
  const edge = () => screen.getByRole('separator', { name: '调整侧栏宽度' });
  /** A window 1100 wide leaves the sidebar 220 (the canvas keeps 880); the user had set 480 in a wider window. No
   * document is open, so there is no argument tree on the right to share the window with. */
  async function mountNarrow() {
    window.innerWidth = 1100;
    useSidebarPrefs.setState({ width: 480 });
    return mount();
  }

  it('a wide stored width is drawn narrower in a narrow window and kept as stored', async () => {
    await mountNarrow();
    expect(aside().style.width).toBe('220px');
    expect(prefs().width).toBe(480);
    expect(edge()).toHaveAttribute('aria-valuemax', '220');
    expect(edge()).toHaveAttribute('aria-valuenow', '220');
  });

  it('is drawn at the stored width again once the window is wide enough', async () => {
    await mountNarrow();
    act(() => {
      window.innerWidth = 1300; // leaves 420
      window.dispatchEvent(new Event('resize'));
    });
    expect(aside().style.width).toBe('420px');
    act(() => {
      window.innerWidth = 1440;
      window.dispatchEvent(new Event('resize'));
    });
    expect(aside().style.width).toBe('480px');
    expect(prefs().width).toBe(480); // resizing the window never changed what the user had set
  });

  it('dragging the edge starts from the width that is drawn, and stops at what the window leaves', async () => {
    await mountNarrow();
    fireEvent.mouseDown(edge(), { clientX: 220, button: 0 });
    expect(prefs().width).toBe(480); // pressing changes nothing yet
    fireEvent.mouseMove(window, { clientX: 210 });
    expect(prefs().width).toBe(210);
    expect(aside().style.width).toBe('210px');
    fireEvent.mouseMove(window, { clientX: 9999 });
    expect(prefs().width).toBe(220);
    fireEvent.mouseUp(window);
  });

  it('the keys of the edge start from the width that is drawn, and End goes to what the window leaves', async () => {
    const user = await mountNarrow();
    act(() => edge().focus());
    await user.keyboard('{ArrowLeft}');
    expect(prefs().width).toBe(204);
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(prefs().width).toBe(220);
    await user.keyboard('{Home}');
    expect(prefs().width).toBe(200);
    await user.keyboard('{End}');
    expect(prefs().width).toBe(220);
  });
});

describe('beside the argument tree of an open document', () => {
  const aside = () => screen.getByRole('complementary', { name: '文档侧栏' });
  const edge = () => screen.getByRole('separator', { name: '调整侧栏宽度' });

  it('the tree beside it shares the window: the documents may push it to its narrowest, 200, and no further', async () => {
    useSidebarPrefs.setState({ width: 480 });
    await mount({ open: 'a' });
    // 1440 − 880 − the button of the hidden chat on the top row (53) leaves 507 for both: the tree gives way first
    expect(aside().style.width).toBe('307px');
    expect([edge().getAttribute('aria-valuenow'), edge().getAttribute('aria-valuemax')]).toEqual(['307', '307']);
    expect(prefs().width).toBe(480);
    fireEvent.mouseDown(edge(), { clientX: 307, button: 0 });
    fireEvent.mouseMove(window, { clientX: 9999 });
    expect(prefs().width).toBe(480); // as wide as it is drawn already: nothing to store
    fireEvent.mouseMove(window, { clientX: 300 });
    expect(prefs().width).toBe(300);
    fireEvent.mouseUp(window);
  });

  it('with the tree hidden it may take that room too, less the button that brings the tree back', async () => {
    useSidebarPrefs.setState({ width: 480, treeSidebarOpen: false });
    window.innerWidth = 1300;
    await mount({ open: 'a' });
    expect(aside().style.width).toBe('314px'); // 1300 − 880 − 53 − 53 (the buttons of the tree and the chat)
    expect(edge()).toHaveAttribute('aria-valuemax', '314');
  });
});

describe('ConfirmDialog', () => {
  const setup = () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const user = userEvent.setup();
    const before = document.createElement('button');
    document.body.append(before);
    before.focus();
    const view = render(<ConfirmDialog title="删除「Attention」？" message="无法恢复。" confirmLabel="删除" danger onConfirm={onConfirm} onCancel={onCancel} />);
    return { onConfirm, onCancel, user, before, view };
  };

  it('is an alert dialog named by its title and described by its message', () => {
    setup();
    const dialog = screen.getByRole('alertdialog', { name: '删除「Attention」？' });
    expect(dialog).toHaveAccessibleDescription('无法恢复。');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  it('starts on 取消, keeps Tab inside, and confirms only on the confirm button', async () => {
    const { user, onConfirm, onCancel } = setup();
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: '删除' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: '删除' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('Esc and a click beside it mean no', async () => {
    const { user, onCancel, onConfirm } = setup();
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByRole('alertdialog').parentElement!);
    expect(onCancel).toHaveBeenCalledTimes(2);
    fireEvent.mouseDown(screen.getByRole('alertdialog'));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('gives the focus back when it goes away', () => {
    const { before, view } = setup();
    view.unmount();
    expect(before).toHaveFocus();
    before.remove();
  });

  it('leaves the focus alone when something else has taken it meanwhile', () => {
    const { before, view } = setup();
    const other = document.createElement('button');
    document.body.append(other);
    other.focus(); // what the answer started has put the keyboard somewhere (a name field, say)
    view.unmount();
    expect(other).toHaveFocus();
    other.remove();
    before.remove();
  });

  it('keys pressed in it answer the question only: they reach neither the canvas nor the shortcuts of the window', async () => {
    const { user, before } = setup();
    expect(screen.getByRole('alertdialog').closest('.nokey')).not.toBeNull(); // React Flow skips keys from inside .nokey
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    try {
      await user.keyboard('1{Delete}{Meta>}z{/Meta}');
      expect(behind).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', behind);
      before.remove();
    }
  });
});

describe('ContextMenu', () => {
  const setup = () => {
    const onClose = vi.fn();
    const open = vi.fn();
    const remove = vi.fn();
    const user = userEvent.setup();
    render(
      <div>
        <button type="button">外面</button>
        <ContextMenu
          x={10}
          y={20}
          onClose={onClose}
          items={[
            { label: '打开', onSelect: open },
            { label: '删除', danger: true, onSelect: remove },
          ]}
        />
      </div>,
    );
    return { onClose, open, remove, user };
  };

  it('starts on its first item and moves with the arrows, around the ends', async () => {
    const { user } = setup();
    expect(screen.getByRole('menuitem', { name: '打开' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: '删除' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: '打开' })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: '删除' })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByRole('menuitem', { name: '打开' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('menuitem', { name: '删除' })).toHaveFocus();
  });

  it('Enter picks the item and closes the menu', async () => {
    const { user, remove, onClose } = setup();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(remove).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Esc, Tab and a press outside close it without picking anything', async () => {
    const { user, open, remove, onClose } = setup();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.keyboard('{Tab}');
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.mouseDown(screen.getByRole('button', { name: '外面' }));
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.mouseDown(screen.getByRole('menu'));
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(open).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('goes away when the window loses the focus or is resized, and when what is behind it is scrolled', () => {
    const { onClose } = setup();
    fireEvent.blur(window);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent(window, new Event('resize'));
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.wheel(screen.getByRole('button', { name: '外面' }));
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.wheel(screen.getByRole('menu')); // scrolling the menu itself is not a reason
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('keys pressed in it reach neither the canvas nor the shortcuts of the window, and it has no menu of its own', async () => {
    const { user } = setup();
    expect(screen.getByRole('menu')).toHaveClass('nokey'); // React Flow skips keys from inside .nokey
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    try {
      await user.keyboard('1{Delete}{ArrowDown}');
      expect(behind).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', behind);
    }
    const notPrevented = fireEvent.contextMenu(screen.getByRole('menu'));
    expect(notPrevented).toBe(false);
  });

  it('is kept inside the window when it is opened near an edge', () => {
    // jsdom lays nothing out: say what the menu measures (148 by 100), in a window of 1440 by 900
    const measured = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 148, height: 100, top: 0, left: 0, right: 148, bottom: 100, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    try {
      expect([window.innerWidth, window.innerHeight]).toEqual([1440, 900]);
      const item = { label: '打开', onSelect: () => undefined };
      const { rerender } = render(<ContextMenu x={1430} y={890} items={[item]} onClose={() => undefined} />);
      const menu = screen.getByRole('menu');
      expect([menu.style.left, menu.style.top]).toEqual(['1284px', '792px']); // 1440 - 148 - 8 and 900 - 100 - 8
      rerender(<ContextMenu x={2} y={3} items={[item]} onClose={() => undefined} />);
      expect([menu.style.left, menu.style.top]).toEqual(['8px', '8px']);
      rerender(<ContextMenu x={300} y={200} items={[item]} onClose={() => undefined} />);
      expect([menu.style.left, menu.style.top]).toEqual(['300px', '200px']); // room enough: where it was asked for
    } finally {
      measured.mockRestore();
    }
  });
});
