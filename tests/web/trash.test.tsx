// The trash at the foot of the document sidebar: what was deleted waits there 30 days, comes back with one click to
// where it was, and goes for good when the trash is emptied, after a question. Only the HTTP client is replaced.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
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
    getTrash: vi.fn(),
    restoreFromTrash: vi.fn(),
    emptyTrash: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import { LibrarySidebar } from '../../src/web/components/panels/LibrarySidebar';
import { openDocument } from '../../src/web/store/documents';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import type { LibraryLayoutNode } from '../../src/shared/types';
import { installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, type FakeLibraryServer } from '../helpers/fakeLibraryServer';

const lib = () => useLibraryStore.getState();
const row = (name: string) => screen.getByRole('treeitem', { name });
const queryRow = (name: string) => screen.queryByRole('treeitem', { name });
const rowNames = () => screen.getAllByRole('treeitem').map((r) => `${r.getAttribute('aria-level')}:${r.getAttribute('aria-label')}`);
const trashButton = () => screen.getByRole('button', { name: '回收站' });
const panel = () => screen.getByRole('dialog', { name: '回收站' });

let server: FakeLibraryServer;
/** Attention, Transformer 系列[BERT, 还没读的[Longformer]], FlashAttention */
const LAYOUT: LibraryLayoutNode[] = [doc('a'), folder('F1', 'Transformer 系列', [doc('b'), folder('F2', '还没读的', [doc('c')])]), doc('d')];

async function mount() {
  server = installFakeLibraryServer(api, {
    documents: [
      { id: 'a', title: 'Attention' },
      { id: 'b', title: 'BERT' },
      { id: 'c', title: 'Longformer' },
      { id: 'd', title: 'FlashAttention' },
    ],
    layout: LAYOUT,
  });
  await lib().load();
  await openDocument('a');
  const user = userEvent.setup();
  render(<LibrarySidebar />);
  return user;
}

/** Deletes a row with the keyboard and confirms. */
async function deleteRow(user: ReturnType<typeof userEvent.setup>, name: string) {
  act(() => row(name).focus());
  await user.keyboard('{Delete}');
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }));
  await waitFor(() => expect(queryRow(name)).not.toBeInTheDocument());
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useSidebarPrefs.setState(SIDEBAR_DEFAULTS);
  lib().reset();
  configureWorkspaceStore({ save: (snapshot) => api.saveSnapshot(snapshot), saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
});

describe('deleting', () => {
  it('says the document goes to the trash and can come back', async () => {
    const user = await mount();
    act(() => row('FlashAttention').focus());
    await user.keyboard('{Delete}');
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('回收站');
    expect(dialog).toHaveTextContent('30 天');
    expect(dialog).not.toHaveTextContent('无法恢复');
  });
});

describe('the trash', () => {
  it('is read only when it is opened', async () => {
    const user = await mount();
    expect(api.getTrash).not.toHaveBeenCalled();
    await user.click(trashButton());
    expect(api.getTrash).toHaveBeenCalledTimes(1);
  });

  it('says so when it is empty, and empties nothing', async () => {
    const user = await mount();
    await user.click(trashButton());
    expect(await within(panel()).findByText(/回收站是空的/)).toBeInTheDocument();
    expect(within(panel()).queryByRole('button', { name: '清空回收站' })).not.toBeInTheDocument();
  });

  it('lists what was deleted, newest first, with where it was and how long it stays', async () => {
    const user = await mount();
    await deleteRow(user, 'BERT');
    await deleteRow(user, 'FlashAttention');
    await user.click(trashButton());
    const items = await within(panel()).findAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([expect.stringContaining('FlashAttention'), expect.stringContaining('BERT')]);
    expect(items[1]).toHaveTextContent('Transformer 系列');
    expect(items[0]).toHaveTextContent(/还剩 \d+ 天/);
  });

  it('puts a document back in its folder with one click, and opens the folder to show it', async () => {
    const user = await mount();
    await deleteRow(user, 'Longformer');
    act(() => useSidebarPrefs.getState().setFolderCollapsed('F2', true));
    await user.click(trashButton());
    await user.click(await within(panel()).findByRole('button', { name: '恢复「Longformer」' }));
    await waitFor(() => expect(row('Longformer')).toBeInTheDocument());
    expect(rowNames()).toEqual(['1:Attention', '1:Transformer 系列', '2:BERT', '2:还没读的', '3:Longformer', '1:FlashAttention']);
    expect(server.shape()).toBe('a,F1[b,F2[c]],d');
    expect(await within(panel()).findByText(/回收站是空的/)).toBeInTheDocument();
  });

  it('puts a folder back with everything in it', async () => {
    const user = await mount();
    await deleteRow(user, 'Transformer 系列');
    expect(rowNames()).toEqual(['1:Attention', '1:FlashAttention']);
    await user.click(trashButton());
    const item = (await within(panel()).findAllByRole('listitem'))[0];
    expect(item).toHaveTextContent('2 份文档');
    await user.click(within(item).getByRole('button', { name: '恢复「Transformer 系列」' }));
    await waitFor(() => expect(rowNames()).toEqual(['1:Attention', '1:Transformer 系列', '2:BERT', '2:还没读的', '3:Longformer', '1:FlashAttention']));
  });

  it('empties only after a question that says it cannot be undone', async () => {
    const user = await mount();
    await deleteRow(user, 'BERT');
    await deleteRow(user, 'FlashAttention');
    await user.click(trashButton());
    await within(panel()).findAllByRole('listitem');
    await user.click(within(panel()).getByRole('button', { name: '清空回收站' }));
    const question = screen.getByRole('alertdialog');
    expect(question).toHaveTextContent('2 份文档');
    expect(question).toHaveTextContent('无法恢复');
    await user.click(within(question).getByRole('button', { name: '取消' }));
    expect(api.emptyTrash).not.toHaveBeenCalled();
    expect(within(panel()).getAllByRole('listitem')).toHaveLength(2);

    await user.click(within(panel()).getByRole('button', { name: '清空回收站' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '清空' }));
    expect(await within(panel()).findByText(/回收站是空的/)).toBeInTheDocument();
    expect(server.trash).toEqual([]);
  });

  it('takes the keyboard when it opens, closes with Escape and gives the keyboard back to its button', async () => {
    const user = await mount();
    await user.click(trashButton());
    await within(panel()).findByText(/回收站是空的/);
    expect(panel()).toHaveFocus(); // a real browser cannot focus what is hidden: checked there too (the design doc)
    expect(panel().style.visibility).not.toBe('hidden');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '回收站' })).not.toBeInTheDocument();
    expect(trashButton()).toHaveFocus();
  });

  it('the Escape that closes it is used up: it closes nothing else that listens for one', async () => {
    const user = await mount();
    const seen: boolean[] = [];
    const listen = (e: KeyboardEvent) => void (e.key === 'Escape' && seen.push(e.defaultPrevented));
    window.addEventListener('keydown', listen); // as the 问 AI drawer does, from before the trash was opened
    await user.click(trashButton());
    await user.keyboard('{Escape}');
    expect(seen).toEqual([true]);
    window.removeEventListener('keydown', listen);
  });

  it('says so when it cannot be read', async () => {
    const user = await mount();
    vi.mocked(api.getTrash).mockRejectedValueOnce(new Error('offline'));
    await user.click(trashButton());
    expect(await within(panel()).findByText(/读不到回收站/)).toBeInTheDocument();
  });
});
