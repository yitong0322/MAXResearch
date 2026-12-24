// The sidebar's data in the web app: the tree of folders and documents, changed at once on screen and saved
// in the background, one request after another.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/web/api/client', () => ({
  api: {
    getLibrary: vi.fn(),
    saveLibrary: vi.fn(),
    createWorkspace: vi.fn(),
    renameWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    deleteFolder: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { SIDEBAR_DEFAULTS, SIDEBAR_WIDTH, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { findNode } from '../../src/shared/library';
import type { LibraryNode } from '../../src/shared/types';
import { deferred, installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, libraryShape, type FakeLibraryServer } from '../helpers/fakeLibraryServer';

const lib = () => useLibraryStore.getState();
const shape = () => libraryShape(lib().nodes);
const lastSavedShape = () => libraryShape(vi.mocked(api.saveLibrary).mock.calls.at(-1)![0]);

let server: FakeLibraryServer;

/** a, F1[b, c], F2[], d */
async function loaded() {
  server = installFakeLibraryServer(api, {
    documents: [
      { id: 'a', title: '论文一' },
      { id: 'b', title: '论文二' },
      { id: 'c', title: '论文三' },
      { id: 'd', title: '论文四' },
    ],
    layout: [doc('a'), folder('F1', '课', [doc('b'), doc('c')]), folder('F2', '空的'), doc('d')],
  });
  await lib().load();
}

beforeEach(() => {
  vi.clearAllMocks();
  lib().reset();
});

describe('loading', () => {
  it('reads the tree from the server', async () => {
    expect(lib().status).toBe('idle');
    await loaded();
    expect(lib().status).toBe('ready');
    expect(shape()).toBe('a,F1[b,c],F2[],d');
    expect(findNode(lib().nodes, 'b')!.node).toMatchObject({ kind: 'document', title: '论文二' });
  });

  it('says so when the server cannot be reached', async () => {
    vi.mocked(api.getLibrary).mockRejectedValue(new Error('Failed to fetch'));
    await expect(lib().load()).rejects.toThrow('Failed to fetch');
    expect(lib().status).toBe('error');
    expect(lib().error).toContain('Failed to fetch');
    expect(lib().nodes).toEqual([]);
  });
});

describe('moving', () => {
  it('changes the list at once and saves the whole arrangement', async () => {
    await loaded();
    expect(lib().move('d', { parentId: 'F1', index: 1 })).toBe(true);
    expect(shape()).toBe('a,F1[b,d,c],F2[]'); // before the server answered
    await lib().settled();
    expect(api.saveLibrary).toHaveBeenCalledTimes(1);
    expect(lastSavedShape()).toBe('a,F1[b,d,c],F2[]');
    expect(server.shape()).toBe('a,F1[b,d,c],F2[]');
    expect(shape()).toBe('a,F1[b,d,c],F2[]');
    expect(lib().error).toBeNull();
  });

  it('sends nothing when the move changes nothing or is not possible', async () => {
    await loaded();
    expect(lib().move('a', { parentId: null, index: 0 })).toBe(false); // where it already is
    expect(lib().move('F1', { parentId: 'F1', index: 0 })).toBe(false); // into itself
    expect(lib().move('a', { parentId: 'nope', index: 0 })).toBe(false);
    await lib().settled();
    expect(api.saveLibrary).not.toHaveBeenCalled();
    expect(shape()).toBe('a,F1[b,c],F2[],d');
  });

  it('saves one after another: a second move waits for the first save and is sent with the final arrangement', async () => {
    await loaded();
    const first = deferred<{ library: LibraryNode[] }>();
    const answer = vi.mocked(api.saveLibrary).getMockImplementation()!;
    vi.mocked(api.saveLibrary).mockImplementationOnce(async (layout) => {
      await first.promise;
      return answer(layout);
    });

    lib().move('d', { parentId: null, index: 0 });
    await vi.waitFor(() => expect(api.saveLibrary).toHaveBeenCalledTimes(1));
    lib().move('a', { parentId: 'F2', index: 0 }); // while the first save is on its way
    await Promise.resolve();
    expect(api.saveLibrary).toHaveBeenCalledTimes(1);

    first.resolve({ library: [] });
    await vi.waitFor(() => expect(api.saveLibrary).toHaveBeenCalledTimes(2));
    expect(shape()).toBe('d,F1[b,c],F2[a]'); // the first answer did not undo the second move
    await lib().settled();
    expect(lastSavedShape()).toBe('d,F1[b,c],F2[a]');
    expect(server.shape()).toBe('d,F1[b,c],F2[a]');
    expect(shape()).toBe('d,F1[b,c],F2[a]');
  });

  it('when a save fails: says so and shows what the server has', async () => {
    await loaded();
    vi.mocked(api.saveLibrary).mockRejectedValueOnce(new Error('disk full'));
    lib().move('d', { parentId: null, index: 0 });
    expect(shape()).toBe('d,a,F1[b,c],F2[]');
    await lib().settled();
    expect(lib().error).toContain('disk full');
    expect(shape()).toBe('a,F1[b,c],F2[],d');
    expect(lib().status).toBe('ready');
    lib().clearError();
    expect(lib().error).toBeNull();
  });
});

describe('folders', () => {
  it('a new folder gets a free default name, goes to the end of its level, and is saved', async () => {
    await loaded();
    const id = lib().createFolder(null);
    expect(id).toMatch(/^fld_/);
    expect(shape()).toBe(`a,F1[b,c],F2[],d,${id}[]`);
    expect(findNode(lib().nodes, id)!.node).toMatchObject({ kind: 'folder', name: '未命名文件夹' });

    const second = lib().createFolder(null);
    expect(findNode(lib().nodes, second)!.node).toMatchObject({ name: '未命名文件夹 2' });
    const inside = lib().createFolder('F1');
    expect(findNode(lib().nodes, inside)).toMatchObject({ parentId: 'F1', index: 2, node: { name: '未命名文件夹' } });

    await lib().settled();
    expect(server.shape()).toBe(`a,F1[b,c,${inside}[]],F2[],d,${id}[],${second}[]`);
  });

  it('a folder made in a folder that is gone lands on the top level', async () => {
    await loaded();
    const id = lib().createFolder('nope');
    expect(findNode(lib().nodes, id)).toMatchObject({ parentId: null });
  });

  it('renames a folder at once and saves it', async () => {
    await loaded();
    lib().renameFolder('F1', '  机器学习  ');
    expect(findNode(lib().nodes, 'F1')!.node).toMatchObject({ name: '机器学习' });
    await lib().settled();
    expect(findNode(server.library(), 'F1')!.node).toMatchObject({ name: '机器学习' });
  });

  it('ignores an empty name and an unchanged one', async () => {
    await loaded();
    lib().renameFolder('F1', '   ');
    lib().renameFolder('F1', '课');
    await lib().settled();
    expect(api.saveLibrary).not.toHaveBeenCalled();
    expect(findNode(lib().nodes, 'F1')!.node).toMatchObject({ name: '课' });
  });

  it('deletes a folder on the server and reports the documents that went with it', async () => {
    await loaded();
    await expect(lib().deleteFolder('F1')).resolves.toEqual(['b', 'c']);
    expect(shape()).toBe('a,F2[],d');
    expect(server.shape()).toBe('a,F2[],d');
    expect([...server.snapshots.keys()]).toEqual(['a', 'd']);
  });

  it('a move made just before deleting a folder reaches the server first, with the folder still in it', async () => {
    await loaded();
    lib().move('b', { parentId: null, index: 0 }); // take 论文二 out of the folder …
    const deleted = lib().deleteFolder('F1'); // … then delete the folder right away
    await expect(deleted).resolves.toEqual(['c']);
    expect(vi.mocked(api.saveLibrary).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.deleteFolder).mock.invocationCallOrder[0]);
    expect(libraryShape(vi.mocked(api.saveLibrary).mock.calls[0][0])).toBe('b,a,F1[c],F2[],d');
    expect([...server.snapshots.keys()]).toEqual(['a', 'b', 'd']); // 论文二 survived
    expect(shape()).toBe('b,a,F2[],d');
  });

  it('when deleting a folder fails: says so, keeps the folder, and tells the caller', async () => {
    await loaded();
    vi.mocked(api.deleteFolder).mockRejectedValueOnce(new Error('boom'));
    await expect(lib().deleteFolder('F1')).rejects.toThrow('boom');
    expect(lib().error).toContain('boom');
    expect(shape()).toBe('a,F1[b,c],F2[],d');
  });
});

describe('documents', () => {
  it('creates a document with a free default name at the end of the folder', async () => {
    await loaded();
    const ws = await lib().createDocument('F1');
    expect(ws.title).toBe('未命名文档');
    expect(api.createWorkspace).toHaveBeenCalledWith('未命名文档', 'F1');
    expect(shape()).toBe(`a,F1[b,c,${ws.id}],F2[],d`);
    expect(server.shape()).toBe(`a,F1[b,c,${ws.id}],F2[],d`);
    expect(findNode(lib().nodes, ws.id)!.node).toMatchObject({ kind: 'document', title: '未命名文档', updatedAt: ws.updatedAt });

    const second = await lib().createDocument('F1');
    expect(second.title).toBe('未命名文档 2');
  });

  it('creates on the top level, with a given title', async () => {
    await loaded();
    const ws = await lib().createDocument(null, '我的第一块画布');
    expect(api.createWorkspace).toHaveBeenCalledWith('我的第一块画布', null);
    expect(shape()).toBe(`a,F1[b,c],F2[],d,${ws.id}`);
  });

  it('when creating fails: says so and tells the caller', async () => {
    await loaded();
    vi.mocked(api.createWorkspace).mockRejectedValueOnce(new Error('boom'));
    await expect(lib().createDocument(null)).rejects.toThrow('boom');
    expect(lib().error).toContain('boom');
    expect(shape()).toBe('a,F1[b,c],F2[],d');
  });

  it('renames a document at once, then on the server', async () => {
    await loaded();
    const done = lib().renameDocument('b', '  线性回归 ');
    expect(findNode(lib().nodes, 'b')!.node).toMatchObject({ title: '线性回归' });
    await done;
    expect(api.renameWorkspace).toHaveBeenCalledWith('b', '线性回归');
    expect(server.snapshots.get('b')!.workspace.title).toBe('线性回归');
    expect(findNode(lib().nodes, 'b')!.node).toMatchObject({ title: '线性回归', updatedAt: server.snapshots.get('b')!.workspace.updatedAt });
  });

  it('does not rename to an empty or unchanged title', async () => {
    await loaded();
    await lib().renameDocument('b', '   ');
    await lib().renameDocument('b', '论文二');
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    expect(findNode(lib().nodes, 'b')!.node).toMatchObject({ title: '论文二' });
  });

  it('when renaming fails: says so and shows the old title again', async () => {
    await loaded();
    vi.mocked(api.renameWorkspace).mockRejectedValueOnce(new Error('boom'));
    await expect(lib().renameDocument('b', '新名字')).rejects.toThrow('boom');
    expect(lib().error).toContain('boom');
    expect(findNode(lib().nodes, 'b')!.node).toMatchObject({ title: '论文二' });
  });

  it('deletes a document', async () => {
    await loaded();
    await lib().deleteDocument('b');
    expect(api.deleteWorkspace).toHaveBeenCalledWith('b');
    expect(shape()).toBe('a,F1[c],F2[],d');
    expect(server.shape()).toBe('a,F1[c],F2[],d');
  });

  it('when deleting fails: says so, keeps the document, and tells the caller', async () => {
    await loaded();
    vi.mocked(api.deleteWorkspace).mockRejectedValueOnce(new Error('boom'));
    await expect(lib().deleteDocument('b')).rejects.toThrow('boom');
    expect(lib().error).toContain('boom');
    expect(shape()).toBe('a,F1[b,c],F2[],d');
  });
});

describe('after a failure', () => {
  it('requests that were waiting behind the failed one are not sent', async () => {
    await loaded();
    const first = deferred<{ library: LibraryNode[] }>();
    vi.mocked(api.saveLibrary).mockImplementationOnce(() => first.promise);

    lib().move('b', { parentId: null, index: 0 }); // 论文二 out of the folder: this save is going to fail
    await vi.waitFor(() => expect(api.saveLibrary).toHaveBeenCalledTimes(1));
    const deleted = lib().deleteFolder('F1'); // waits behind it
    const settled = expect(deleted).rejects.toThrow();

    first.reject(new Error('offline'));
    await settled;
    await lib().settled();
    expect(api.deleteFolder).not.toHaveBeenCalled(); // on the server 论文二 is still in that folder
    expect([...server.snapshots.keys()]).toEqual(['a', 'b', 'c', 'd']);
    expect(shape()).toBe('a,F1[b,c],F2[],d');
    expect(lib().error).toContain('offline');
  });

  it('works again afterwards', async () => {
    await loaded();
    vi.mocked(api.saveLibrary).mockRejectedValueOnce(new Error('offline'));
    lib().move('d', { parentId: null, index: 0 });
    await lib().settled();
    lib().move('d', { parentId: null, index: 0 });
    await lib().settled();
    expect(server.shape()).toBe('d,a,F1[b,c],F2[]');
    expect(shape()).toBe('d,a,F1[b,c],F2[]');
  });
});

describe('what the server did on its own', () => {
  it('refresh shows a document the server added by itself, where the server put it', async () => {
    await loaded();
    server.addDocument({ id: 'p', title: 'Attention Is All You Need' }, 'F1'); // a paper opened from a citation
    expect(shape()).toBe('a,F1[b,c],F2[],d');
    await lib().refresh();
    expect(shape()).toBe('a,F1[b,c,p],F2[],d');
    expect(findNode(lib().nodes, 'p')!.node).toMatchObject({ kind: 'document', title: 'Attention Is All You Need' });
  });

  it('refresh waits for the saves made before it, so it shows the result of both', async () => {
    await loaded();
    const hold = deferred<void>();
    const save = vi.mocked(api.saveLibrary).getMockImplementation()!;
    vi.mocked(api.saveLibrary).mockImplementationOnce(async (layout) => {
      await hold.promise;
      return save(layout);
    });
    lib().move('d', { parentId: null, index: 0 }); // being saved
    server.addDocument({ id: 'p', title: 'P' }, 'F1');
    const refreshed = lib().refresh();
    await Promise.resolve();
    expect(api.getLibrary).toHaveBeenCalledTimes(1); // only the first load so far: the refresh has not read yet
    hold.resolve();
    await refreshed;
    expect(shape()).toBe('d,a,F1[b,c,p],F2[]');
    expect(server.shape()).toBe('d,a,F1[b,c,p],F2[]');
  });

  it('refresh leaves the list, the status and the message alone when the server cannot be read', async () => {
    await loaded();
    vi.mocked(api.getLibrary).mockRejectedValueOnce(new Error('Failed to fetch'));
    await expect(lib().refresh()).resolves.toBeUndefined();
    expect(lib().status).toBe('ready');
    expect(lib().error).toBeNull();
    expect(shape()).toBe('a,F1[b,c],F2[],d');
    lib().move('d', { parentId: null, index: 0 }); // and later changes are still saved
    await lib().settled();
    expect(server.shape()).toBe('d,a,F1[b,c],F2[]');
  });

  it('refresh does not undo a change the user made while it was reading', async () => {
    await loaded();
    const hold = deferred<void>();
    const read = vi.mocked(api.getLibrary).getMockImplementation()!;
    vi.mocked(api.getLibrary).mockImplementationOnce(async () => {
      const answer = await read(); // what the server has now
      await hold.promise; // … arrives late
      return answer;
    });
    const refreshed = lib().refresh();
    await Promise.resolve();
    await Promise.resolve();
    lib().move('d', { parentId: null, index: 0 }); // the user drags while the answer is on its way
    hold.resolve();
    await refreshed;
    expect(shape()).toBe('d,a,F1[b,c],F2[]');
    await lib().settled();
    expect(server.shape()).toBe('d,a,F1[b,c],F2[]');
  });

  it('noteDocumentTitle shows a new title on the row without asking the server', async () => {
    await loaded();
    lib().noteDocumentTitle('b', 'FlashAttention: Fast and Memory-Efficient Exact Attention');
    expect(findNode(lib().nodes, 'b')!.node).toMatchObject({ title: 'FlashAttention: Fast and Memory-Efficient Exact Attention' });
    await lib().settled();
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    expect(api.saveLibrary).not.toHaveBeenCalled();
  });

  it('noteDocumentTitle does nothing for the same title, a folder, or a document that is not in the list', async () => {
    await loaded();
    const before = lib().nodes;
    lib().noteDocumentTitle('b', '论文二');
    lib().noteDocumentTitle('F1', '改不了');
    lib().noteDocumentTitle('nope', 'x');
    expect(lib().nodes).toBe(before);
  });
});

describe('sidebar preferences (kept in the browser)', () => {
  const KEY = 'maxresearch.sidebar.v1';
  const saved = () => JSON.parse(localStorage.getItem(KEY)!).state;
  const prefs = () => useSidebarPrefs.getState();

  beforeEach(() => {
    localStorage.clear();
    useSidebarPrefs.setState(SIDEBAR_DEFAULTS);
  });

  it('starts open, 260 wide, nothing collapsed; the argument tree on the right shown, 260 wide', () => {
    expect(SIDEBAR_WIDTH).toEqual({ min: 200, max: 480, default: 260 });
    expect(prefs()).toMatchObject({ open: true, width: 260, collapsedFolderIds: [], lastDocumentId: null, treeSidebarOpen: true, treeSidebarWidth: 260 });
  });

  it('writes every change to the browser storage', () => {
    prefs().setOpen(false);
    prefs().setWidth(320);
    prefs().setFolderCollapsed('F1', true);
    prefs().setFolderCollapsed('F2', true);
    prefs().setFolderCollapsed('F1', false);
    prefs().setLastDocumentId('ws_a');
    prefs().setTreeSidebarOpen(false);
    prefs().setTreeSidebarWidth(300);
    expect(saved()).toEqual({ open: false, width: 320, collapsedFolderIds: ['F2'], lastDocumentId: 'ws_a', treeSidebarOpen: false, treeSidebarWidth: 300, chatOpen: true, chatWidth: 360, recent: ['chat', 'documents', 'tree'] });
  });

  it('settings stored before the argument tree had a sidebar of its own: shown at 260, the rest kept, the folded section forgotten', async () => {
    useSidebarPrefs.setState({ treeSidebarOpen: false, treeSidebarWidth: 400 });
    const before = { open: false, width: 300, collapsedFolderIds: ['F9'], lastDocumentId: 'ws_z', treeSectionCollapsed: true };
    localStorage.setItem(KEY, JSON.stringify({ state: before, version: 0 }));
    await useSidebarPrefs.persist.rehydrate();
    expect(prefs()).toMatchObject({ open: false, width: 300, collapsedFolderIds: ['F9'], lastDocumentId: 'ws_z', treeSidebarOpen: true, treeSidebarWidth: 260 });
    expect(prefs()).not.toHaveProperty('treeSectionCollapsed');
  });

  it('keeps both widths between 200 and 480', () => {
    prefs().setWidth(50);
    expect(prefs().width).toBe(200);
    prefs().setWidth(9999);
    expect(prefs().width).toBe(480);
    prefs().setWidth(Number.NaN);
    expect(prefs().width).toBe(260);
    prefs().setTreeSidebarWidth(50);
    expect(prefs().treeSidebarWidth).toBe(200);
    prefs().setTreeSidebarWidth(9999);
    expect(prefs().treeSidebarWidth).toBe(480);
    prefs().setTreeSidebarWidth(Number.NaN);
    expect(prefs().treeSidebarWidth).toBe(260);
  });

  it('collapsing a folder twice lists it once', () => {
    prefs().setFolderCollapsed('F1', true);
    prefs().setFolderCollapsed('F1', true);
    expect(prefs().collapsedFolderIds).toEqual(['F1']);
  });

  it('takes over what MaxPaper stored, under its old name, until something is stored under the new one', async () => {
    localStorage.removeItem(KEY); // the first start of MaxResearch: nothing under the new name yet
    localStorage.setItem('maxpaper.sidebar.v1', JSON.stringify({ state: { open: false, width: 300, collapsedFolderIds: ['F9'], lastDocumentId: 'ws_z' }, version: 0 }));
    await useSidebarPrefs.persist.rehydrate();
    expect(prefs()).toMatchObject({ open: false, width: 300, collapsedFolderIds: ['F9'], lastDocumentId: 'ws_z' });
    prefs().setWidth(320);
    expect(saved()).toMatchObject({ width: 320, collapsedFolderIds: ['F9'] });
    localStorage.setItem('maxpaper.sidebar.v1', JSON.stringify({ state: { width: 400 }, version: 0 }));
    await useSidebarPrefs.persist.rehydrate();
    expect(prefs().width).toBe(320);
  });

  it('reads back what was stored', async () => {
    localStorage.setItem(KEY, JSON.stringify({ state: { open: false, width: 300, collapsedFolderIds: ['F9'], lastDocumentId: 'ws_z' }, version: 0 }));
    await useSidebarPrefs.persist.rehydrate();
    expect(prefs()).toMatchObject({ open: false, width: 300, collapsedFolderIds: ['F9'], lastDocumentId: 'ws_z' });
  });

  it.each([
    ['not JSON', '{oops'],
    ['wrong types', JSON.stringify({ state: { open: 'yes', width: 'wide', collapsedFolderIds: 'F1', lastDocumentId: 7, treeSidebarOpen: 'yes', treeSidebarWidth: 'wide' }, version: 0 })],
    ['out of range', JSON.stringify({ state: { open: true, width: 5000, collapsedFolderIds: ['F1', 3, null], lastDocumentId: null, treeSidebarWidth: -3 }, version: 0 })],
    ['no state', JSON.stringify({ version: 0 })],
  ])('falls back to usable values when the stored data is bad (%s)', async (_name, raw) => {
    localStorage.setItem(KEY, raw);
    await useSidebarPrefs.persist.rehydrate();
    const p = prefs();
    expect(typeof p.open).toBe('boolean');
    expect(p.width).toBeGreaterThanOrEqual(200);
    expect(p.width).toBeLessThanOrEqual(480);
    expect(p.collapsedFolderIds.every((id) => typeof id === 'string')).toBe(true);
    expect(p.lastDocumentId === null || typeof p.lastDocumentId === 'string').toBe(true);
    expect(typeof p.treeSidebarOpen).toBe('boolean');
    expect(p.treeSidebarWidth).toBeGreaterThanOrEqual(200);
    expect(p.treeSidebarWidth).toBeLessThanOrEqual(480);
  });
});
