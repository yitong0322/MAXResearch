// What the sidebar, and every other way of getting to another document, does to the open canvas: opening, creating,
// renaming and deleting documents. A document is a workspace (one paper's reading canvas); the canvas store holds
// the one that is open, the library store holds the list, the knowledge store its dictionary and read-next list.
import { api } from '../api/client';
import type { GuideLanguage } from '../../shared/api';
import { documentIds, findNode } from '../../shared/library';
import type { LibraryNode, WorkspaceSnapshot } from '../../shared/types';
import { collectMissed, stopIngest, takeMissed } from './ingestActivity';
import { useKnowledgeStore } from './knowledgeStore';
import { useLibraryStore } from './libraryStore';
import { useSidebarPrefs } from './sidebarPrefs';
import { useWorkspaceStore } from './workspaceStore';

/** The first document of someone who had documents before and has none now; someone new gets the guide (server/library/guide.ts). */
export const FIRST_DOCUMENT_TITLE = '我的第一篇论文';

/** The guide is in the language of the computer: Chinese, or English for all others. */
const guideLanguage = (): GuideLanguage => (/^zh\b/i.test(navigator.language) ? 'zh' : 'en');

const canvas = () => useWorkspaceStore.getState();
const library = () => useLibraryStore.getState();
const openDocumentId = () => canvas().snapshot?.workspace.id ?? null;
const causeOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Grows with every request to put a document on the canvas. The last one asked for wins, whichever is ready first. */
let lastOpenRequest = 0;

/**
 * The open document has changes the server did not take. Leaving it now would drop them, so it stays. The sidebar
 * asks whether to drop them; every other caller shows the message, which is written for the user.
 */
export class UnsavedChangesError extends Error {
  constructor(
    /** The name of the document that could not be saved. */
    readonly title: string,
  ) {
    super(`「${title}」有改动没能保存，所以没有切换。等它保存成功后再试；也可以在左边的文档列表里点要去的文档，然后选择放弃改动。`);
    this.name = 'UnsavedChangesError';
  }
}

export interface LeaveOptions {
  /** Leave the open document even when its changes could not be saved. They are lost. */
  discardUnsaved?: boolean;
}

/** How often a canvas that keeps changing while it is saved is saved again before it is left. */
const SAVE_ROUNDS = 5;

/**
 * Before the open document is taken off the canvas: save what is unsaved in it (a save that failed earlier is tried
 * once more). When the server still does not take it, stop with UnsavedChangesError unless told to drop the changes.
 *
 * A paper being taken apart changes the canvas at any moment, also while it is being saved. A canvas is saved
 * whole, so a card that arrived during the save is on the canvas only: the save that was on its way took it back
 * on the server. Hence the rounds: save until nothing changed meanwhile.
 */
async function saveBeforeLeaving(options: LeaveOptions): Promise<void> {
  for (let round = 0; round < SAVE_ROUNDS; round += 1) {
    await canvas().flushSave();
    if (canvas().saveStatus !== 'pending') break;
  }
  const open = canvas().snapshot;
  if (open && canvas().saveStatus === 'error' && !options.discardUnsaved) throw new UnsavedChangesError(open.workspace.title);
}

/** Puts a document on the canvas, with what the server made for it while it was being read. */
function show(snapshot: WorkspaceSnapshot): void {
  const id = snapshot.workspace.id;
  canvas().loadSnapshot(snapshot);
  const missed = takeMissed(id);
  if (missed) canvas().change(missed, { history: false });
  void useKnowledgeStore.getState().loadForWorkspace(id);
  useSidebarPrefs.getState().setLastDocumentId(id);
}

/**
 * Show a document on the canvas. Saves what is unsaved in the current one first, and refuses to leave it
 * (UnsavedChangesError) when that fails. When the user clicks several documents quickly, the last click wins
 * whichever answer arrives first. A paper that is being taken apart in the document being left goes on in the
 * background.
 */
export async function openDocument(id: string, options: LeaveOptions = {}): Promise<void> {
  const request = ++lastOpenRequest;
  if (openDocumentId() === id) return;
  const shown = collectMissed(id);
  try {
    await saveBeforeLeaving(options);
    await library().settled(); // a rename on its way to the server has to be in the copy that is read
    const { snapshot } = await api.getWorkspace(id);
    await saveBeforeLeaving(options); // whatever was changed on the old canvas while this one was loading
    if (request !== lastOpenRequest) return;
    show(snapshot);
  } catch (e) {
    if (e instanceof UnsavedChangesError) throw e; // nothing is wrong with the document asked for, nor with the list
    if (request === lastOpenRequest) {
      library().setError(`打不开这份文档（${causeOf(e)}）`);
      await library().load().catch(() => undefined); // it may be gone; show the list as it is now
    }
    throw e;
  } finally {
    shown();
  }
}

/** Show no document at all (the last one was deleted). */
async function closeDocument(): Promise<void> {
  lastOpenRequest += 1;
  await canvas().flushSave();
  canvas().reset();
  useKnowledgeStore.getState().reset();
  useSidebarPrefs.getState().setLastDocumentId(null);
}

const newest = (nodes: LibraryNode[]): Extract<LibraryNode, { kind: 'document' }> | null => {
  let best: Extract<LibraryNode, { kind: 'document' }> | null = null;
  for (const n of nodes) {
    const candidate = n.kind === 'folder' ? newest(n.children) : n;
    if (candidate && (!best || candidate.updatedAt > best.updatedAt)) best = candidate;
  }
  return best;
};

/**
 * App start: read the list, make a first document when there is none at all (the guide, for someone new), and open the document that was open
 * last time (the most recently changed one when that is unknown or gone). Throws when the server cannot be reached.
 * Asked again while it is still running (React runs effects twice in development), it is the same one start: two
 * of them side by side would each find the list empty and each make a first document.
 */
export function startSession(): Promise<void> {
  starting ??= start().finally(() => {
    starting = null;
  });
  return starting;
}

let starting: Promise<void> | null = null;

async function start(): Promise<void> {
  let nodes = await library().load();
  if (documentIds(nodes).length === 0) {
    await library().createDocument(null, FIRST_DOCUMENT_TITLE, guideLanguage());
    nodes = library().nodes;
  }
  const last = useSidebarPrefs.getState().lastDocumentId;
  const target = last && documentIds(nodes).includes(last) ? last : newest(nodes)?.id;
  // A canvas the server does not know (the local draft shown when it could not be reached, or a document deleted
  // elsewhere) can never be saved: starting again replaces it.
  const open = openDocumentId();
  if (target) await openDocument(target, { discardUnsaved: open !== null && !documentIds(nodes).includes(open) });
}

/** The sidebar folder the open document is in: where a document made from it goes. Null for the top level. */
export function openDocumentFolderId(): string | null {
  const open = openDocumentId();
  return open ? (findNode(library().nodes, open)?.parentId ?? null) : null;
}

/**
 * New document at the end of a folder (null: the top level), opened right away. Returns its id. With a `title`
 * (the file name of a PDF that is about to be imported into it) it gets that name instead of the default one.
 */
export async function createAndOpenDocument(parentFolderId: string | null, options: LeaveOptions & { title?: string } = {}): Promise<string> {
  await saveBeforeLeaving(options); // before anything is made: a refused switch must not leave a new document behind
  const workspace = await library().createDocument(parentFolderId, options.title);
  await openDocument(workspace.id, options);
  return workspace.id;
}

/**
 * Before the server is asked to make a document that is to be shown when it is ready (a paper opened from a
 * citation: fetching it takes a while). Saves the open document, and refuses like openDocument when that fails, so
 * that nothing is made for a switch that cannot happen. Returns a ticket for showCreatedDocument.
 */
export async function prepareToLeave(options: LeaveOptions = {}): Promise<number> {
  const request = ++lastOpenRequest;
  await saveBeforeLeaving(options);
  return request;
}

/**
 * Shows a document the server made whole, and brings the list up to date with it. Returns false when it is not
 * shown because the user has opened another document since the ticket was given: that one stays, the new document
 * is in the list. Throws UnsavedChangesError when what was changed meanwhile in the open document cannot be saved;
 * the new document is in the list then too.
 */
export async function showCreatedDocument(snapshot: WorkspaceSnapshot, ticket: number): Promise<boolean> {
  try {
    if (ticket !== lastOpenRequest) return false;
    await saveBeforeLeaving({});
    if (ticket !== lastOpenRequest) return false;
    show(snapshot);
    return true;
  } finally {
    void library().refresh();
  }
}

export async function renameDocument(id: string, title: string): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) return;
  // The open canvas carries its own copy of the name and saves it with every autosave: keep the two in step.
  const open = canvas().snapshot;
  const previous = open?.workspace.id === id ? open.workspace : null;
  // The list first: the canvas's name is mirrored into the list (see the end of this file), and a list that already
  // shows the new name has nothing to send.
  const sent = library().renameDocument(id, trimmed);
  if (previous !== null) canvas().setWorkspaceTitle(trimmed);
  try {
    await sent;
  } catch (e) {
    if (previous !== null && openDocumentId() === id) canvas().setWorkspaceTitle(previous.title, previous.titleSetByUser === true);
    throw e;
  }
}

/**
 * Before the documents in `leaving` are deleted: if one of them is open, move to the nearest document that stays
 * (the next one in the list, else the one before), or to no document when none stays. Done first, so that no
 * autosave of the open canvas can arrive after its document is gone.
 */
async function leave(leaving: string[]): Promise<void> {
  const open = openDocumentId();
  if (!open || !leaving.includes(open)) return;
  const all = documentIds(library().nodes);
  const at = all.indexOf(open);
  const stays = (id: string) => !leaving.includes(id);
  const next = all.slice(at + 1).find(stays) ?? all.slice(0, Math.max(at, 0)).reverse().find(stays);
  if (next) await openDocument(next, { discardUnsaved: true }); // what could not be saved goes with the document
  else await closeDocument();
}

/** Deletes a document. A paper being taken apart in it is stopped first. */
export async function deleteDocument(id: string): Promise<void> {
  stopIngest(id);
  await leave([id]);
  await library().deleteDocument(id);
}

/** Deletes a folder with every document in it. */
export async function deleteFolder(id: string): Promise<void> {
  const folder = findNode(library().nodes, id)?.node;
  const inside = folder?.kind === 'folder' ? documentIds(folder.children) : [];
  for (const document of inside) stopIngest(document);
  await leave(inside);
  await library().deleteFolder(id);
}

// The name on the open canvas is the one the sidebar shows for it: a title the canvas takes from an imported paper,
// or turns out to have when it is read from the server, appears in the list without a request of its own.
useWorkspaceStore.subscribe((state, before) => {
  const now = state.snapshot?.workspace;
  const was = before.snapshot?.workspace;
  if (now && (now.id !== was?.id || now.title !== was?.title)) library().noteDocumentTitle(now.id, now.title);
});
