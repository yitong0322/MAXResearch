// The trash. A deleted document or folder leaves the sidebar
// and waits here TRASH_DAYS days with all that belongs to it (cards, notes, imported files): only its documents are
// left out of the list (StorageAdapter.addToTrash). Restoring puts it back where it was; emptying the trash, or its
// time running out, deletes it for good. Everything here takes turns with the other changes of the arrangement.
import type { StorageAdapter } from '../../shared/adapters';
import { newId, nowIso } from '../../shared/factories';
import { documentIds, findNode, insertNode, normalizeLibrary, removeNode, toLayout } from '../../shared/library';
import { purgeTime, type StoredTrashItem, type TrashItem } from '../../shared/safety';
import type { LibraryNode } from '../../shared/types';
import { libraryServiceFor } from './libraryService';

export interface TrashService {
  /** What is in the trash, most recently deleted first; what has waited its time is deleted for good first. */
  list(): Promise<TrashItem[]>;
  /** Puts a document of the sidebar in the trash. False when the sidebar has no such document. */
  deleteDocument(workspaceId: string): Promise<boolean>;
  /** Puts a folder in the trash with everything in it, at any depth. Null when there is no such folder. */
  deleteFolder(folderId: string): Promise<{ library: LibraryNode[]; deletedWorkspaceIds: string[] } | null>;
  /** Puts an item back where it was: its folder at its place; the end of the top level when that folder is gone. */
  restore(itemId: string): Promise<{ library: LibraryNode[]; items: TrashItem[] } | null>;
  /** Deletes everything in the trash for good. */
  empty(): Promise<void>;
  /** Deletes for good what has waited its time. The number of items deleted. */
  purgeExpired(): Promise<number>;
}

const END = Number.MAX_SAFE_INTEGER;

export const toTrashItem = (item: StoredTrashItem): TrashItem => ({
  id: item.id,
  kind: item.kind,
  nodeId: item.node.id,
  name: item.name,
  from: item.place.path,
  documents: item.workspaceIds.length,
  deletedAt: item.deletedAt,
  purgeAt: purgeTime(item.deletedAt),
});

/** The names of the folders from the top level down to `folderId`, which is included. */
function pathTo(nodes: LibraryNode[], folderId: string | null): string[] {
  if (folderId === null) return [];
  for (const n of nodes) {
    if (n.kind !== 'folder') continue;
    if (n.id === folderId) return [n.name];
    const below = pathTo(n.children, folderId);
    if (below.length) return [n.name, ...below];
  }
  return [];
}

export function createTrashService(storage: StorageAdapter): TrashService {
  const library = libraryServiceFor(storage);

  async function purge(item: StoredTrashItem) {
    // the documents first: a trash item without its documents shows what was deleted; documents without their item
    // would come back by themselves
    for (const id of item.workspaceIds) await storage.deleteWorkspace(id);
    await storage.removeFromTrash(item.id);
  }

  async function purgeExpired(): Promise<number> {
    const now = Date.now();
    const expired = (await storage.listTrash()).filter((item) => Date.parse(purgeTime(item.deletedAt)) <= now);
    for (const item of expired) await purge(item);
    return expired.length;
  }

  const items = async () => (await storage.listTrash()).map(toTrashItem);

  async function putAway(before: LibraryNode[], id: string, item: Omit<StoredTrashItem, 'id' | 'deletedAt' | 'place'>) {
    const found = findNode(before, id)!;
    await storage.addToTrash({
      id: newId('trash'),
      deletedAt: nowIso(),
      place: { parentId: found.parentId, index: found.index, path: pathTo(before, found.parentId) },
      ...item,
    });
    const after = removeNode(before, id);
    await storage.saveLibraryLayout(toLayout(after));
    return after;
  }

  return {
    list: () =>
      library.exclusive(async () => {
        await purgeExpired();
        return items();
      }),

    deleteDocument: (workspaceId) =>
      library.exclusive(async (current) => {
        const before = await current();
        const found = findNode(before, workspaceId)?.node;
        if (!found || found.kind !== 'document') return false;
        await putAway(before, workspaceId, { kind: 'document', name: found.title, node: { kind: 'document', id: workspaceId }, workspaceIds: [workspaceId] });
        return true;
      }),

    deleteFolder: (folderId) =>
      library.exclusive(async (current) => {
        const before = await current();
        const folder = findNode(before, folderId)?.node;
        if (!folder || folder.kind !== 'folder') return null;
        const deletedWorkspaceIds = documentIds(folder.children);
        const after = await putAway(before, folderId, { kind: 'folder', name: folder.name, node: toLayout([folder])[0], workspaceIds: deletedWorkspaceIds });
        return { library: after, deletedWorkspaceIds };
      }),

    restore: (itemId) =>
      library.exclusive(async () => {
        const item = await storage.removeFromTrash(itemId);
        if (!item) return null;
        const layout = (await storage.getLibraryLayout()) ?? [];
        const { parentId, index } = item.place;
        const parent = parentId ? findNode(layout, parentId)?.node : undefined;
        const place = parentId === null || parent?.kind === 'folder' ? { parentId, index } : { parentId: null, index: END };
        const restored = normalizeLibrary(insertNode(layout, item.node, place), await storage.listWorkspaces());
        await storage.saveLibraryLayout(toLayout(restored));
        return { library: restored, items: await items() };
      }),

    empty: () =>
      library.exclusive(async () => {
        for (const item of await storage.listTrash()) await purge(item);
      }),

    purgeExpired: () => library.exclusive(purgeExpired),
  };
}

const services = new WeakMap<StorageAdapter, TrashService>();

/** The one trash of a storage. */
export function trashServiceFor(storage: StorageAdapter): TrashService {
  let service = services.get(storage);
  if (!service) {
    service = createTrashService(storage);
    services.set(storage, service);
  }
  return service;
}
