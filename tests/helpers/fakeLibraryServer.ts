// A stand-in for the server's document library, for web tests that mock src/web/api/client.
// It answers the library calls the way the real routes do (same shared functions), keeps its own state, and
// leaves the mocks as vi.fn so a test can still look at the calls or make one of them slow or failing.
import type { Mock } from 'vitest';
import { createWorkspace, emptySnapshot } from '../../src/shared/factories';
import { documentIds, findNode, insertNode, keepUnmentioned, normalizeLibrary, removeNode, toLayout } from '../../src/shared/library';
import { purgeTime, type TrashItem } from '../../src/shared/safety';
import type { LibraryLayoutNode, LibraryNode, Workspace, WorkspaceSnapshot } from '../../src/shared/types';

export interface FakeDocument { id: string; title: string; updatedAt?: string }

export interface FakeLibraryServer {
  /** The documents of the sidebar (those in the trash are in `trash`). */
  snapshots: Map<string, WorkspaceSnapshot>;
  /** What was deleted, most recently first, with the documents it holds. */
  trash: { item: TrashItem; node: LibraryLayoutNode; parentId: string | null; index: number; snapshots: WorkspaceSnapshot[] }[];
  /** What the server does when a paper is opened from a citation: a document appears without the web asking the library for it. */
  addDocument(document: FakeDocument, parentFolderId?: string | null): Workspace;
  layout(): LibraryLayoutNode[];
  library(): LibraryNode[];
  /** `fld_1[ws_a],ws_b` */
  shape(): string;
}

/** `fld_1[ws_a],ws_b` for any library or layout tree. */
export const libraryShape = (nodes: (LibraryNode | LibraryLayoutNode)[]): string =>
  nodes.map((n) => (n.kind === 'folder' ? `${n.id}[${libraryShape(n.children)}]` : n.id)).join(',');

export const layoutDoc = (id: string): LibraryLayoutNode => ({ kind: 'document', id });
export const layoutFolder = (id: string, name: string, children: LibraryLayoutNode[] = []): LibraryLayoutNode => ({ kind: 'folder', id, name, children });

type Mocks = Record<string, Mock>;
const END = Number.MAX_SAFE_INTEGER;

export function installFakeLibraryServer(api: unknown, initial: { documents?: FakeDocument[]; layout?: LibraryLayoutNode[] } = {}): FakeLibraryServer {
  const mocks = api as Mocks;
  const snapshots = new Map<string, WorkspaceSnapshot>();
  let seq = 0;
  for (const d of initial.documents ?? []) {
    seq += 1;
    const updatedAt = d.updatedAt ?? `2026-01-${String(seq).padStart(2, '0')}T00:00:00.000Z`;
    snapshots.set(d.id, emptySnapshot({ ...createWorkspace(d.title, d.id), createdAt: updatedAt, updatedAt }));
  }
  const workspaces = (): Workspace[] => [...snapshots.values()].map((s) => s.workspace);
  let stored: LibraryLayoutNode[] | null = initial.layout ?? null;
  const library = (): LibraryNode[] => {
    const tree = normalizeLibrary(stored, workspaces());
    stored = toLayout(tree);
    return tree;
  };
  const notFound = (what: string) => Object.assign(new Error(`${what} not found`), { status: 404, code: 'NOT_FOUND' });

  // the trash, as src/server/library/trash.ts keeps it
  const trash: FakeLibraryServer['trash'] = [];
  const pathTo = (nodes: LibraryNode[], id: string | null): string[] => {
    for (const n of nodes) {
      if (n.kind !== 'folder') continue;
      if (n.id === id) return [n.name];
      const below = pathTo(n.children, id);
      if (below.length) return [n.name, ...below];
    }
    return [];
  };
  const putAway = (before: LibraryNode[], id: string) => {
    const found = findNode(before, id)!;
    const ids = found.node.kind === 'folder' ? documentIds(found.node.children) : [id];
    seq += 1;
    const deletedAt = `2026-12-20T09:00:${String(seq % 60).padStart(2, '0')}.000Z`;
    trash.unshift({
      item: {
        id: `trash_${seq}`,
        kind: found.node.kind,
        nodeId: id,
        name: found.node.kind === 'folder' ? found.node.name : found.node.title,
        from: pathTo(before, found.parentId),
        documents: ids.length,
        deletedAt,
        purgeAt: purgeTime(deletedAt),
      },
      node: toLayout([found.node])[0],
      parentId: found.parentId,
      index: found.index,
      snapshots: ids.flatMap((i) => (snapshots.has(i) ? [snapshots.get(i)!] : [])),
    });
    for (const i of ids) snapshots.delete(i);
    stored = toLayout(removeNode(before, id));
    return ids;
  };
  const items = () => structuredClone(trash.map((t) => t.item));

  mocks.getLibrary?.mockImplementation(async () => ({ library: library() }));
  mocks.saveLibrary?.mockImplementation(async (layout: LibraryLayoutNode[]) => {
    stored = toLayout(normalizeLibrary(keepUnmentioned(structuredClone(layout), stored), workspaces()));
    return { library: library() };
  });
  mocks.listWorkspaces?.mockImplementation(async () => ({ workspaces: structuredClone(workspaces()) }));
  mocks.getWorkspace?.mockImplementation(async (id: string) => {
    const snapshot = snapshots.get(id);
    if (!snapshot) throw notFound(`Workspace ${id}`);
    return { snapshot: structuredClone(snapshot) };
  });
  mocks.createWorkspace?.mockImplementation(async (title: string, parentFolderId?: string | null) => {
    const before = library();
    seq += 1;
    const workspace = { ...createWorkspace(title), updatedAt: `2026-06-01T00:00:${String(seq).padStart(2, '0')}.000Z` };
    snapshots.set(workspace.id, emptySnapshot(workspace));
    const parent = parentFolderId ? findNode(before, parentFolderId)?.node : undefined;
    const document: LibraryNode = { kind: 'document', id: workspace.id, title, updatedAt: workspace.updatedAt };
    stored = toLayout(insertNode(before, document, { parentId: parent?.kind === 'folder' ? parent.id : null, index: END }));
    return { workspace: structuredClone(workspace), snapshot: structuredClone(snapshots.get(workspace.id)!) };
  });
  mocks.renameWorkspace?.mockImplementation(async (id: string, title: string) => {
    const snapshot = snapshots.get(id);
    if (!snapshot) throw notFound(`Workspace ${id}`);
    seq += 1;
    snapshot.workspace = { ...snapshot.workspace, title: title.trim(), titleSetByUser: true, updatedAt: `2026-06-01T00:00:${String(seq).padStart(2, '0')}.000Z` };
    return { workspace: structuredClone(snapshot.workspace) };
  });
  mocks.saveSnapshot?.mockImplementation(async (snapshot: WorkspaceSnapshot) => {
    if (!snapshots.has(snapshot.workspace.id)) throw notFound(`Workspace ${snapshot.workspace.id}`);
    snapshots.set(snapshot.workspace.id, structuredClone(snapshot));
    return { workspace: structuredClone(snapshot.workspace) };
  });
  mocks.deleteWorkspace?.mockImplementation(async (id: string) => {
    const before = library();
    if (findNode(before, id)?.node.kind === 'document') putAway(before, id);
  });
  mocks.deleteFolder?.mockImplementation(async (folderId: string) => {
    const before = library();
    const folder = findNode(before, folderId)?.node;
    if (!folder || folder.kind !== 'folder') throw notFound(`Folder ${folderId}`);
    const deletedWorkspaceIds = putAway(before, folderId);
    return { library: library(), deletedWorkspaceIds };
  });
  mocks.getTrash?.mockImplementation(async () => ({ items: items() }));
  mocks.restoreFromTrash?.mockImplementation(async (itemId: string) => {
    const at = trash.findIndex((t) => t.item.id === itemId);
    if (at < 0) throw notFound(`Trash item ${itemId}`);
    const [entry] = trash.splice(at, 1);
    for (const s of entry.snapshots) snapshots.set(s.workspace.id, s);
    const layout = stored ?? [];
    const parent = entry.parentId ? findNode(layout, entry.parentId)?.node : undefined;
    const back = entry.parentId === null || parent?.kind === 'folder';
    stored = insertNode(layout, entry.node, back ? { parentId: entry.parentId, index: entry.index } : { parentId: null, index: END });
    return { library: library(), items: items() };
  });
  mocks.emptyTrash?.mockImplementation(async () => {
    trash.length = 0;
    return { items: [] };
  });
  mocks.getBackups?.mockImplementation(async () => ({ place: { where: 'local', dir: '/data/MaxResearch-备份' }, backups: [], busy: false, failed: null, totalBytes: 0 }));

  function addDocument(d: FakeDocument, parentFolderId: string | null = null): Workspace {
    const before = library();
    seq += 1;
    const updatedAt = d.updatedAt ?? `2026-06-01T00:00:${String(seq).padStart(2, '0')}.000Z`;
    const workspace = { ...createWorkspace(d.title, d.id), createdAt: updatedAt, updatedAt };
    snapshots.set(workspace.id, emptySnapshot(workspace));
    const parent = parentFolderId ? findNode(before, parentFolderId)?.node : undefined;
    const document: LibraryNode = { kind: 'document', id: workspace.id, title: workspace.title, updatedAt };
    stored = toLayout(insertNode(before, document, { parentId: parent?.kind === 'folder' ? parent.id : null, index: END }));
    return structuredClone(workspace);
  }

  return { snapshots, trash, addDocument, layout: () => toLayout(library()), library, shape: () => libraryShape(library()) };
}

/** A promise a test settles by hand, to hold a request "in flight". */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
