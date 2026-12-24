// The document sidebar's tree: folders and documents in the order the user arranged them.
//
// - Arrangement changes (move, new folder, rename folder) show at once and are saved in the background by sending
//   the whole arrangement. A save sends the tree as it is when the request starts, so several quick changes may
//   go out as one save.
// - Creating, renaming and deleting documents, and deleting a folder, change things on the server, so they wait
//   for its answer. A deleted row stays until the server confirms. What is deleted goes to the trash, which is read
//   when it is opened (TrashPanel) and from which an item comes back to where it was.
// - All requests go out one after another, in the order the user acted. When one fails, the ones waiting behind it
//   are dropped (they were decided on a list that did not get saved), the tree is read again from the server, and
//   `error` says what happened.
// - The server also changes the list on its own: a paper opened from a citation becomes a new document, and an
//   import gives a document its paper's title. `refresh` and `noteDocumentTitle` bring those in.
import { create } from 'zustand';
import { api } from '../api/client';
import type { GuideLanguage } from '../../shared/api';
import { newId } from '../../shared/factories';
import { findNode, insertNode, moveNode, removeNode, renameFolder, siblingNames, toLayout, uniqueName, type Placement } from '../../shared/library';
import type { TrashItem } from '../../shared/safety';
import type { LibraryNode, Workspace } from '../../shared/types';

export const DEFAULT_DOCUMENT_TITLE = '未命名文档';
export const DEFAULT_FOLDER_NAME = '未命名文件夹';

export interface LibraryState {
  nodes: LibraryNode[];
  /** idle: not read yet. error: the list could not be read at all. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** What went wrong last, in words for the user. Stays until cleared. */
  error: string | null;

  load(): Promise<LibraryNode[]>;
  /**
   * Reads the tree again, after the requests made so far, to show what the server did on its own. Leaves `status`
   * and `error` alone and never rejects: when it cannot be read the list stays as it is.
   */
  refresh(): Promise<void>;
  /** Shows a title the server gave a document (its paper's). Local only: nothing is sent. */
  noteDocumentTitle(id: string, title: string): void;

  /** Returns whether anything changed. */
  move(id: string, to: Placement): boolean;
  /** Adds a folder with a free default name at the end of `parentFolderId` (null: the top level); returns its id. */
  createFolder(parentFolderId: string | null): string;
  renameFolder(id: string, name: string): void;

  /** `title` defaults to a free 「未命名文档」 among the folder's entries. `guide`: it is the first one; someone new gets the guide in this language. */
  createDocument(parentFolderId: string | null, title?: string, guide?: GuideLanguage): Promise<Workspace>;
  renameDocument(id: string, title: string): Promise<void>;
  deleteDocument(id: string): Promise<void>;
  /** Resolves to the ids of the documents that were deleted with the folder. */
  deleteFolder(id: string): Promise<string[]>;

  /** What the trash holds, most recently deleted first; null until it is read. */
  trash: TrashItem[] | null;
  /** Reads the trash, after every request made before. A failure is the caller's to show. */
  loadTrash(): Promise<TrashItem[]>;
  /** Puts an item of the trash back where it was (the end of the top level when its folder is gone). */
  restoreFromTrash(itemId: string): Promise<void>;
  /** Deletes everything in the trash for good. */
  emptyTrash(): Promise<void>;

  /** Resolves when every request made so far has been answered. */
  settled(): Promise<void>;
  setError(message: string): void;
  clearError(): void;
  reset(): void;
}

const END = Number.MAX_SAFE_INTEGER;
const causeOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

class Superseded extends Error {
  constructor() {
    super('没有执行：前一步没有保存成功');
    this.name = 'Superseded';
  }
}

export const useLibraryStore = create<LibraryState>()((set, get) => {
  let tail: Promise<unknown> = Promise.resolve();
  /** Grows with every local change of the tree, so an answer to an older request does not overwrite a newer change. */
  let version = 0;
  /** Grows when a request fails or the store is reset: requests queued before that are not sent. */
  let epoch = 0;
  let layoutSaveWaiting = false;

  const change = (nodes: LibraryNode[]) => {
    version += 1;
    set({ nodes });
  };

  async function readFromServer(): Promise<LibraryNode[]> {
    const { library } = await api.getLibrary();
    change(library);
    set({ status: 'ready' });
    return library;
  }

  /** Run `work` after everything queued before it. `failed` is the message for the user when it throws. */
  function enqueue<T>(failed: string, work: () => Promise<T>): Promise<T> {
    const queuedIn = epoch;
    const run = async (): Promise<T> => {
      if (queuedIn !== epoch) throw new Superseded();
      try {
        return await work();
      } catch (e) {
        epoch += 1;
        layoutSaveWaiting = false;
        set({ error: `${failed}（${causeOf(e)}）` });
        // show what the server really has; if even that fails the list stays as it is and the message stands
        await readFromServer().catch(() => undefined);
        throw e;
      }
    };
    const result = tail.then(run, run);
    tail = result.catch(() => undefined);
    return result;
  }

  function saveLayoutSoon() {
    if (layoutSaveWaiting) return;
    layoutSaveWaiting = true;
    void enqueue('排列没有保存成功，列表已恢复成保存过的样子', async () => {
      layoutSaveWaiting = false;
      const sent = version;
      const { library } = await api.saveLibrary(toLayout(get().nodes));
      if (sent === version) change(library);
    }).catch(() => undefined);
  }

  const isFolder = (id: string | null) => id !== null && findNode(get().nodes, id)?.node.kind === 'folder';

  return {
    nodes: [],
    status: 'idle',
    error: null,
    trash: null,

    async load() {
      if (get().status === 'idle') set({ status: 'loading' });
      const queuedIn = epoch;
      const run = async () => {
        if (queuedIn !== epoch) throw new Superseded();
        try {
          return await readFromServer();
        } catch (e) {
          set({ status: 'error', error: `读不到文档列表（${causeOf(e)}）` });
          throw e;
        }
      };
      const result = tail.then(run, run);
      tail = result.catch(() => undefined);
      return result;
    },

    refresh() {
      const queuedIn = epoch;
      const run = async (): Promise<void> => {
        if (queuedIn !== epoch) return;
        const sent = version;
        try {
          const { library } = await api.getLibrary();
          // a change the user made meanwhile stands; its own save brings the server's list
          if (queuedIn === epoch && sent === version) change(library);
        } catch {
          // the list stays as it is
        }
      };
      const result = tail.then(run, run);
      tail = result;
      return result;
    },

    noteDocumentTitle(id, title) {
      const found = findNode(get().nodes, id);
      if (!found || found.node.kind !== 'document' || found.node.title === title) return;
      change(mapDocument(get().nodes, id, (d) => ({ ...d, title })));
    },

    move(id, to) {
      const next = moveNode(get().nodes, id, to);
      if (next === get().nodes) return false;
      change(next);
      saveLayoutSoon();
      return true;
    },

    createFolder(parentFolderId) {
      const parentId = isFolder(parentFolderId) ? parentFolderId : null;
      const id = newId('fld');
      const name = uniqueName(DEFAULT_FOLDER_NAME, siblingNames(get().nodes, parentId));
      change(insertNode(get().nodes, { kind: 'folder', id, name, children: [] }, { parentId, index: END }));
      saveLayoutSoon();
      return id;
    },

    renameFolder(id, name) {
      const trimmed = name.trim();
      if (!trimmed) return;
      const next = renameFolder(get().nodes, id, trimmed);
      if (next === get().nodes) return;
      change(next);
      saveLayoutSoon();
    },

    createDocument(parentFolderId, title, guide) {
      const parentId = isFolder(parentFolderId) ? parentFolderId : null;
      const name = title ?? uniqueName(DEFAULT_DOCUMENT_TITLE, siblingNames(get().nodes, parentId));
      return enqueue('新建文档没有成功', async () => {
        const { workspace } = await (guide ? api.createWorkspace(name, parentId, guide) : api.createWorkspace(name, parentId));
        // same place the server put it: the end of the folder, or of the top level when the folder is gone
        const into = isFolder(parentId) ? parentId : null;
        change(insertNode(get().nodes, { kind: 'document', id: workspace.id, title: workspace.title, updatedAt: workspace.updatedAt }, { parentId: into, index: END }));
        return workspace;
      });
    },

    async renameDocument(id, title) {
      const trimmed = title.trim();
      const found = findNode(get().nodes, id);
      if (!trimmed || !found || found.node.kind !== 'document' || found.node.title === trimmed) return;
      const retitle = (patch: { title: string; updatedAt?: string }) =>
        change(mapDocument(get().nodes, id, (d) => ({ ...d, ...patch })));
      retitle({ title: trimmed });
      await enqueue('重命名没有成功', async () => {
        const { workspace } = await api.renameWorkspace(id, trimmed);
        if (findNode(get().nodes, id)) retitle({ title: workspace.title, updatedAt: workspace.updatedAt });
      });
    },

    deleteDocument(id) {
      return enqueue('删除没有成功', async () => {
        await api.deleteWorkspace(id);
        change(removeNode(get().nodes, id));
        set({ trash: null });
      });
    },

    deleteFolder(id) {
      return enqueue('删除没有成功', async () => {
        const sent = version;
        const { library, deletedWorkspaceIds } = await api.deleteFolder(id);
        change(sent === version ? library : removeNode(get().nodes, id));
        set({ trash: null });
        return deletedWorkspaceIds;
      });
    },

    loadTrash() {
      const run = async () => {
        const { items } = await api.getTrash();
        set({ trash: items });
        return items;
      };
      const result = tail.then(run, run);
      tail = result.catch(() => undefined);
      return result;
    },

    restoreFromTrash(itemId) {
      return enqueue('恢复没有成功', async () => {
        // the server's tree has it in its place (a drag made in the moment this was on its way is undone by it)
        const { library, items } = await api.restoreFromTrash(itemId);
        change(library);
        set({ trash: items });
      });
    },

    emptyTrash() {
      return enqueue('清空回收站没有成功', async () => {
        const { items } = await api.emptyTrash();
        set({ trash: items });
      });
    },

    settled: async () => {
      // requests may queue more requests (a failed one reads the list again), so wait until the tail stops moving
      for (let seen: Promise<unknown> | null = null; seen !== tail; ) {
        seen = tail;
        await seen;
      }
    },

    setError: (message) => set({ error: message }),
    clearError: () => set({ error: null }),

    reset() {
      epoch += 1;
      version += 1;
      layoutSaveWaiting = false;
      tail = Promise.resolve();
      set({ nodes: [], status: 'idle', error: null, trash: null });
    },
  };
});

function mapDocument(nodes: LibraryNode[], id: string, fn: (d: Extract<LibraryNode, { kind: 'document' }>) => LibraryNode): LibraryNode[] {
  let changed = false;
  const out = nodes.map((n) => {
    if (n.kind === 'document') {
      if (n.id !== id) return n;
      changed = true;
      return fn(n);
    }
    const children = mapDocument(n.children, id, fn);
    if (children === n.children) return n;
    changed = true;
    return { ...n, children };
  });
  return changed ? out : nodes;
}
