// The document sidebar on the server: keeps the stored arrangement and the workspaces that exist in step.
// A document is a workspace (one reading canvas, usually one paper).
// The arrangement is one stored value that is read, changed and written back, so everything that changes it runs
// one after another (two documents created at the same moment must both end up in it).
import type { StorageAdapter } from '../../shared/adapters';
import type { GuideLanguage } from '../../shared/api';
import { findNode, insertNode, keepUnmentioned, normalizeLibrary, toLayout } from '../../shared/library';
import type { LibraryLayoutNode, LibraryNode, Workspace } from '../../shared/types';
import { guideSnapshot, guideTitle } from './guide';

export interface LibraryService {
  /** The tree the sidebar shows. Stores it when it differs from what is stored, so the order stays as it was first shown. */
  getLibrary(): Promise<LibraryNode[]>;
  /** Stores an arrangement sent by the web, made complete first (see normalizeLibrary), and returns what was stored. */
  saveLayout(layout: LibraryLayoutNode[]): Promise<LibraryNode[]>;
  /**
   * Creates a workspace at the end of a folder; at the end of the top level when the folder is absent or unknown.
   * With `guide`, for someone who never had a document, it is the guide in that language (guide.ts).
   */
  createDocument(input: { title: string; parentFolderId?: string | null; guide?: GuideLanguage }): Promise<Workspace>;
  /**
   * Runs `work` in turn with every other change of the arrangement (the trash, src/server/library/trash.ts).
   * `library()` reads the tree as getLibrary does.
   */
  exclusive<T>(work: (library: () => Promise<LibraryNode[]>) => Promise<T>): Promise<T>;
}

const END = Number.MAX_SAFE_INTEGER;

export function createLibraryService(storage: StorageAdapter): LibraryService {
  let tail: Promise<unknown> = Promise.resolve();
  function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const result = tail.then(work, work);
    tail = result.catch(() => undefined);
    return result;
  }

  async function store(library: LibraryNode[], stored: LibraryLayoutNode[] | null): Promise<LibraryNode[]> {
    const layout = toLayout(library);
    // nothing stored means that there never was a document (see createDocument): looking at the empty list does not change that
    if (stored === null && layout.length === 0) return library;
    if (JSON.stringify(layout) !== JSON.stringify(stored)) await storage.saveLibraryLayout(layout);
    return library;
  }

  async function current(): Promise<LibraryNode[]> {
    const stored = await storage.getLibraryLayout();
    return store(normalizeLibrary(stored, await storage.listWorkspaces()), stored);
  }

  return {
    getLibrary: () => oneAtATime(current),

    saveLayout: (layout) =>
      oneAtATime(async () => {
        const stored = await storage.getLibraryLayout();
        return store(normalizeLibrary(keepUnmentioned(layout, stored), await storage.listWorkspaces()), stored);
      }),

    createDocument: ({ title, parentFolderId, guide }) =>
      oneAtATime(async () => {
        const isNew = (await storage.getLibraryLayout()) === null;
        const before = await current(); // first, so that documents never arranged before keep their place ahead of the new one
        const language = isNew && before.length === 0 ? guide : undefined;
        const empty = await storage.createWorkspace({ title: language ? guideTitle(language) : title });
        const workspace = language ? (await storage.saveWorkspaceSnapshot(guideSnapshot(language, empty))).workspace : empty;
        const parent = parentFolderId ? findNode(before, parentFolderId)?.node : undefined;
        const document: LibraryNode = { kind: 'document', id: workspace.id, title: workspace.title, updatedAt: workspace.updatedAt };
        const next = insertNode(before, document, { parentId: parent?.kind === 'folder' ? parent.id : null, index: END });
        await storage.saveLibraryLayout(toLayout(next));
        return workspace;
      }),

    exclusive: (work) => oneAtATime(() => work(current)),
  };
}

const services = new WeakMap<StorageAdapter, LibraryService>();

/** The one service of a storage: route plugins that change the arrangement must share it to take turns. */
export function libraryServiceFor(storage: StorageAdapter): LibraryService {
  let service = services.get(storage);
  if (!service) {
    service = createLibraryService(storage);
    services.set(storage, service);
  }
  return service;
}
