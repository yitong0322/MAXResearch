// What happens to the open canvas when documents are opened, created, renamed and deleted from the sidebar.
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import {
  FIRST_DOCUMENT_TITLE,
  UnsavedChangesError,
  createAndOpenDocument,
  deleteDocument,
  deleteFolder,
  openDocument,
  openDocumentFolderId,
  prepareToLeave,
  renameDocument,
  showCreatedDocument,
  startSession,
} from '../../src/web/store/documents';
import { added, withPaper } from '../../src/web/store/fromServer';
import { collectMissed, rememberMissed, takeMissed, useIngestActivity } from '../../src/web/store/ingestActivity';
import { useKnowledgeStore } from '../../src/web/store/knowledgeStore';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox, createWorkspace, emptyPaperMeta, emptySnapshot } from '../../src/shared/factories';
import { findNode } from '../../src/shared/library';
import type { WorkspaceSnapshot } from '../../src/shared/types';
import { makeSampleDictionary, makeSampleReadNext } from '../helpers';
import { deferred, installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, libraryShape, type FakeLibraryServer } from '../helpers/fakeLibraryServer';

const canvas = () => useWorkspaceStore.getState();
const openId = () => canvas().snapshot?.workspace.id ?? null;
const lib = () => useLibraryStore.getState();
const prefs = () => useSidebarPrefs.getState();
const knowledge = () => useKnowledgeStore.getState();
const note = () => createBox({ type: 'note', workspaceId: openId()! });
const titleInList = (id: string) => {
  const found = findNode(lib().nodes, id)?.node;
  return found?.kind === 'document' ? found.title : null;
};

let server: FakeLibraryServer;
/** Calls in the order they happened: `save:<id>`, `get:<id>`, `delete:<id>`. */
let calls: string[];

/** a (oldest), F1[b, c], d (newest), all empty canvases. */
function serve(documents = ['a', 'b', 'c', 'd'], layout = [doc('a'), folder('F1', '论文', [doc('b'), doc('c')]), doc('d')]) {
  server = installFakeLibraryServer(api, { documents: documents.map((id) => ({ id, title: `文档 ${id}` })), layout });
  calls = [];
  const record = (name: string, mock: unknown) => {
    const fn = vi.mocked(mock as typeof api.getWorkspace);
    const answer = fn.getMockImplementation()!;
    fn.mockImplementation(async (arg: unknown) => {
      calls.push(`${name}:${typeof arg === 'string' ? arg : (arg as WorkspaceSnapshot).workspace.id}`);
      return answer(arg as never);
    });
  };
  record('save', api.saveSnapshot);
  record('get', api.getWorkspace);
  record('delete', api.deleteWorkspace);
}

/** The app as it is after start: the list read from the server, and optionally one document open. */
async function ready(open?: string, ...served: Parameters<typeof serve>) {
  serve(...served);
  await lib().load();
  if (open) await openDocument(open);
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useSidebarPrefs.setState(SIDEBAR_DEFAULTS);
  lib().reset();
  configureWorkspaceStore({ save: (snapshot) => api.saveSnapshot(snapshot), saveDebounceMs: 10_000 });
  canvas().reset();
  knowledge().reset();
  useIngestActivity.setState({ running: {} });
  vi.mocked(api.getPaperDictionary).mockResolvedValue({ items: [] });
  vi.mocked(api.listReadNext).mockResolvedValue({ items: [] });
});

describe('starting the app', () => {
  it('makes a first document when there is none, and opens it', async () => {
    serve([], []);
    await startSession();
    expect(FIRST_DOCUMENT_TITLE).toBe('我的第一篇论文');
    expect(api.createWorkspace).toHaveBeenCalledWith('我的第一篇论文', null, 'en'); // the guide, for someone new
    expect(canvas().snapshot!.workspace.title).toBe('我的第一篇论文');
    expect(libraryShape(lib().nodes)).toBe(openId());
    expect(prefs().lastDocumentId).toBe(openId());
  });

  it.each([['zh-CN', 'zh'], ['zh-TW', 'zh'], ['zh', 'zh'], ['en-US', 'en'], ['fr-FR', 'en']])('asks for the guide in the language of the computer: %s → %s', async (language, guide) => {
    const spy = vi.spyOn(navigator, 'language', 'get').mockReturnValue(language);
    serve([], []);
    await startSession();
    spy.mockRestore();
    expect(api.createWorkspace).toHaveBeenCalledWith('我的第一篇论文', null, guide);
  });

  it('opens the document that was open last time', async () => {
    serve();
    prefs().setLastDocumentId('b');
    await startSession();
    expect(openId()).toBe('b');
    expect(api.createWorkspace).not.toHaveBeenCalled();
  });

  it('opens the most recently changed document when the last one is unknown or gone', async () => {
    serve();
    await startSession();
    expect(openId()).toBe('d');

    canvas().reset();
    lib().reset();
    server.snapshots.get('c')!.workspace.updatedAt = '2026-12-01T00:00:00.000Z'; // inside a folder, and the newest
    prefs().setLastDocumentId('gone');
    await startSession();
    expect(openId()).toBe('c');
    expect(prefs().lastDocumentId).toBe('c');
  });

  it('started twice at the same moment (React runs effects twice in development): still one first document', async () => {
    serve([], []);
    await Promise.all([startSession(), startSession()]);
    expect(api.createWorkspace).toHaveBeenCalledTimes(1);
    expect(server.snapshots.size).toBe(1);
    expect(openId()).toBe([...server.snapshots.keys()][0]);
  });

  it('can be started again after it failed', async () => {
    serve();
    vi.mocked(api.getLibrary).mockRejectedValueOnce(new Error('Failed to fetch'));
    await expect(startSession()).rejects.toThrow('Failed to fetch');
    await startSession();
    expect(openId()).toBe('d');
    expect(lib().status).toBe('ready');
  });

  it('fails when the server cannot be reached, leaving the canvas empty', async () => {
    serve();
    vi.mocked(api.getLibrary).mockRejectedValue(new Error('Failed to fetch'));
    await expect(startSession()).rejects.toThrow('Failed to fetch');
    expect(canvas().snapshot).toBeNull();
  });
});

describe('opening a document', () => {
  it('saves what is unsaved in the current one first', async () => {
    await ready('a');
    canvas().addBox(note());
    expect(canvas().saveStatus).toBe('pending');
    await openDocument('b');
    expect(calls).toEqual(['get:a', 'save:a', 'get:b']);
    expect(server.snapshots.get('a')!.boxes).toHaveLength(1);
    expect(openId()).toBe('b');
    expect(canvas().saveStatus).toBe('idle');
    expect(prefs().lastDocumentId).toBe('b');
  });

  it('does nothing when it is already open', async () => {
    await ready('a');
    canvas().addBox(note());
    await openDocument('a');
    expect(calls).toEqual(['get:a']);
    expect(canvas().snapshot!.boxes).toHaveLength(1);
  });

  it('two quick clicks: the last one wins, whichever answer arrives first', async () => {
    await ready('a');
    const slowB = deferred<void>();
    const answer = vi.mocked(api.getWorkspace).getMockImplementation()!;
    vi.mocked(api.getWorkspace).mockImplementationOnce(async (id) => {
      await slowB.promise;
      return answer(id);
    });
    const first = openDocument('b'); // answer held back
    const second = openDocument('c'); // answers at once
    await second;
    expect(openId()).toBe('c');
    slowB.resolve();
    await first;
    expect(openId()).toBe('c');
    expect(prefs().lastDocumentId).toBe('c');
  });

  it('clicking back on the open document while another is loading keeps the open one', async () => {
    await ready('a');
    const slowB = deferred<void>();
    const answer = vi.mocked(api.getWorkspace).getMockImplementation()!;
    vi.mocked(api.getWorkspace).mockImplementationOnce(async (id) => {
      await slowB.promise;
      return answer(id);
    });
    const first = openDocument('b');
    await openDocument('a');
    slowB.resolve();
    await first;
    expect(openId()).toBe('a');
  });

  it('keeps a change made while the next document was still loading', async () => {
    await ready('a');
    const slowB = deferred<void>();
    const answer = vi.mocked(api.getWorkspace).getMockImplementation()!;
    vi.mocked(api.getWorkspace).mockImplementationOnce(async (id) => {
      await slowB.promise;
      return answer(id);
    });
    const opening = openDocument('b');
    await vi.waitFor(() => expect(api.getWorkspace).toHaveBeenCalledWith('b'));
    canvas().addBox(note()); // still looking at 文档 a
    slowB.resolve();
    await opening;
    expect(openId()).toBe('b');
    expect(server.snapshots.get('a')!.boxes).toHaveLength(1);
  });

  it('when it cannot be opened: says so in the sidebar, keeps the current canvas, tells the caller', async () => {
    await ready('a');
    server.snapshots.delete('b'); // gone on the server, still in our list
    await expect(openDocument('b')).rejects.toThrow();
    expect(openId()).toBe('a');
    expect(lib().error).toContain('打不开');
    expect(libraryShape(lib().nodes)).toBe('a,F1[c],d'); // the list was read again
  });
});

describe('a document that cannot be opened after the user clicked another one', () => {
  it('says nothing in the sidebar: nobody is waiting for it any more', async () => {
    await ready('a');
    const failing = deferred<void>();
    vi.mocked(api.getWorkspace).mockImplementationOnce(async () => {
      await failing.promise;
      throw new Error('HTTP 500');
    });
    const first = openDocument('b').catch((e: unknown) => e);
    await openDocument('c');
    failing.resolve();
    expect(await first).toBeInstanceOf(Error); // the caller of that click is still told
    expect(openId()).toBe('c');
    expect(lib().error).toBeNull();
    expect(api.getLibrary).toHaveBeenCalledTimes(1); // and the list is not read again because of it
  });
});

describe('leaving a document whose changes the server did not take', () => {
  /** Document a open with one note that could not be saved: the server refuses every save of a from now on. */
  async function unsaved() {
    await ready('a');
    const accept = vi.mocked(api.saveSnapshot).getMockImplementation()!;
    vi.mocked(api.saveSnapshot).mockImplementation(async (snapshot) => {
      if (snapshot.workspace.id === 'a' && refusing) throw new Error('disk full');
      return accept(snapshot);
    });
    canvas().addBox(note());
    await canvas().flushSave();
    expect(canvas().saveStatus).toBe('error');
  }
  let refusing = true;
  beforeEach(() => {
    refusing = true;
  });

  it('refuses to open another document, keeps the changes on the canvas, and reports no trouble with the list', async () => {
    await unsaved();
    const refusal = await openDocument('b').catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(UnsavedChangesError);
    expect((refusal as UnsavedChangesError).title).toBe('文档 a');
    expect(openId()).toBe('a');
    expect(canvas().snapshot!.boxes).toHaveLength(1);
    expect(lib().error).toBeNull();
    expect(prefs().lastDocumentId).toBe('a');
  });

  it('opens the other document when told to drop the changes', async () => {
    await unsaved();
    await openDocument('b', { discardUnsaved: true });
    expect(openId()).toBe('b');
    expect(server.snapshots.get('a')!.boxes).toHaveLength(0);
  });

  it('tries the save once more before refusing: when it works now, the switch just happens and nothing is lost', async () => {
    await unsaved();
    refusing = false; // the trouble was passing
    await openDocument('b');
    expect(openId()).toBe('b');
    expect(server.snapshots.get('a')!.boxes).toHaveLength(1);
  });

  it('a change made while the next document was loading that cannot be saved stops the switch too', async () => {
    await ready('a');
    const answer = deferred<{ snapshot: WorkspaceSnapshot }>();
    vi.mocked(api.getWorkspace).mockImplementationOnce(() => answer.promise);
    const opening = openDocument('b').catch((e: unknown) => e);
    await Promise.resolve();
    vi.mocked(api.saveSnapshot).mockRejectedValue(new Error('disk full'));
    canvas().addBox(note());
    answer.resolve({ snapshot: structuredClone(server.snapshots.get('b')!) });
    expect(await opening).toBeInstanceOf(UnsavedChangesError);
    expect(openId()).toBe('a');
    expect(canvas().snapshot!.boxes).toHaveLength(1);
  });

  it('new document: nothing is made when the open document cannot be left', async () => {
    await unsaved();
    await expect(createAndOpenDocument(null)).rejects.toBeInstanceOf(UnsavedChangesError);
    expect(api.createWorkspace).not.toHaveBeenCalled();
    expect(openId()).toBe('a');

    const id = await createAndOpenDocument(null, { discardUnsaved: true });
    expect(openId()).toBe(id);
  });

  it('deleting the open document does not stop for changes that go with it anyway', async () => {
    await unsaved();
    await deleteDocument('a');
    expect(openId()).toBe('b');
    expect(server.snapshots.has('a')).toBe(false);
  });

  it('starting again replaces a canvas the server does not know (the local draft shown when it could not be reached)', async () => {
    serve();
    const draft = emptySnapshot(createWorkspace('本地草稿（未保存）'));
    canvas().loadSnapshot(draft);
    canvas().addBox(note());
    await canvas().flushSave(); // the server has no such document: the save fails
    expect(canvas().saveStatus).toBe('error');
    await startSession();
    expect(openId()).toBe('d'); // the most recently changed one
  });
});

describe("a document's dictionary and read-next list", () => {
  const sampleItems = () => {
    const { entries, links } = makeSampleDictionary();
    return entries.map((entry) => ({ entry, link: links.find((l) => l.entryId === entry.id) ?? null }));
  };

  it('are loaded when the document is opened', async () => {
    await ready('a');
    vi.mocked(api.getPaperDictionary).mockImplementation(async (id) => ({ items: id === 'b' ? sampleItems() : [] }));
    vi.mocked(api.listReadNext).mockImplementation(async (id) => ({ items: id === 'b' ? [makeSampleReadNext()] : [] }));
    await openDocument('b');
    await vi.waitFor(() => expect(knowledge().status).toBe('ready'));
    expect(knowledge().workspaceId).toBe('b');
    expect(knowledge().paperItems).toHaveLength(sampleItems().length);
    expect(knowledge().readNext).toHaveLength(1);
  });

  it('are emptied when the last document is deleted', async () => {
    serve(['a'], [doc('a')]);
    vi.mocked(api.listReadNext).mockResolvedValue({ items: [makeSampleReadNext()] });
    await startSession();
    await vi.waitFor(() => expect(knowledge().readNext).toHaveLength(1));
    await deleteDocument('a');
    expect(knowledge()).toMatchObject({ workspaceId: null, paperItems: [], readNext: [], status: 'idle' });
  });
});

describe('the name in the sidebar and the name on the canvas', () => {
  it('the sidebar shows a title the open canvas got from an import, and nothing is sent back', async () => {
    await ready('a');
    canvas().change(withPaper({ title: 'Attention Is All You Need', paper: emptyPaperMeta('Attention Is All You Need') }), { history: false });
    expect(titleInList('a')).toBe('Attention Is All You Need');
    expect(api.renameWorkspace).not.toHaveBeenCalled();
  });

  it('the sidebar shows the title a document turns out to have when it is opened', async () => {
    await ready('a');
    server.snapshots.get('b')!.workspace.title = 'BERT'; // taken from a paper since the list was read
    await openDocument('b');
    expect(titleInList('b')).toBe('BERT');
  });

  it('also when the document that was open before carries the very same title', async () => {
    await ready('a');
    server.snapshots.get('b')!.workspace.title = '文档 a'; // the same paper was imported into both
    await openDocument('b');
    expect(titleInList('b')).toBe('文档 a');
    expect(titleInList('a')).toBe('文档 a');
  });

  it('a document opened right after it was renamed is read only once the rename has reached the server', async () => {
    await ready('a');
    const slowRename = deferred<void>();
    const answer = vi.mocked(api.renameWorkspace).getMockImplementation()!;
    vi.mocked(api.renameWorkspace).mockImplementationOnce(async (id, title) => {
      await slowRename.promise;
      return answer(id, title);
    });
    const renaming = renameDocument('b', '精读 BERT'); // not open: only the list and the server are told
    const opening = openDocument('b');
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).not.toContain('get:b'); // the copy read now would still carry the old name
    slowRename.resolve();
    await renaming;
    await opening;
    expect(canvas().snapshot!.workspace).toMatchObject({ id: 'b', title: '精读 BERT', titleSetByUser: true });
    expect(titleInList('b')).toBe('精读 BERT');
  });

  it('openDocumentFolderId is the folder the open document is in', async () => {
    serve();
    expect(openDocumentFolderId()).toBeNull(); // nothing is open
    await lib().load();
    await openDocument('c');
    expect(openDocumentFolderId()).toBe('F1');
    await openDocument('a');
    expect(openDocumentFolderId()).toBeNull(); // the top level
  });
});

describe('a document the server made whole (a paper opened from a citation)', () => {
  /** The server's answer to "open this paper": the document exists there, at the end of folder F1, before the web's list knows it. */
  function made(id = 'p', title = 'Attention Is All You Need'): WorkspaceSnapshot {
    server.addDocument({ id, title }, 'F1');
    return structuredClone(server.snapshots.get(id)!);
  }

  it('is shown, loads its dictionary, becomes the last opened document, and is listed where the server put it', async () => {
    await ready('b');
    const ticket = await prepareToLeave();
    expect(await showCreatedDocument(made(), ticket)).toBe(true);
    expect(openId()).toBe('p');
    expect(prefs().lastDocumentId).toBe('p');
    expect(api.getPaperDictionary).toHaveBeenLastCalledWith('p');
    await lib().settled();
    expect(libraryShape(lib().nodes)).toBe('a,F1[b,c,p],d');
  });

  it('what was changed in the open document while the new one was being made is saved first', async () => {
    await ready('a');
    const ticket = await prepareToLeave();
    canvas().addBox(note()); // fetching a paper takes a while; the user went on working
    await showCreatedDocument(made(), ticket);
    expect(server.snapshots.get('a')!.boxes).toHaveLength(1);
    expect(openId()).toBe('p');
    expect(canvas().saveStatus).toBe('idle');
  });

  it('prepareToLeave refuses when the open document cannot be saved, so nothing is made', async () => {
    await ready('a');
    vi.mocked(api.saveSnapshot).mockRejectedValue(new Error('disk full'));
    canvas().addBox(note());
    const refusal = await prepareToLeave().catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(UnsavedChangesError);
    expect((refusal as UnsavedChangesError).message).toBe('「文档 a」有改动没能保存，所以没有切换。等它保存成功后再试；也可以在左边的文档列表里点要去的文档，然后选择放弃改动。');
    expect(openId()).toBe('a');
    await prepareToLeave({ discardUnsaved: true }); // told to drop them: goes ahead
  });

  it('is not shown when the open document cannot be saved by then: it is listed, and the caller is told', async () => {
    await ready('a');
    const ticket = await prepareToLeave();
    vi.mocked(api.saveSnapshot).mockRejectedValue(new Error('disk full'));
    canvas().addBox(note());
    await expect(showCreatedDocument(made(), ticket)).rejects.toBeInstanceOf(UnsavedChangesError);
    expect(openId()).toBe('a');
    expect(canvas().snapshot!.boxes).toHaveLength(1);
    expect(prefs().lastDocumentId).toBe('a');
    await lib().settled();
    expect(libraryShape(lib().nodes)).toBe('a,F1[b,c,p],d');
  });

  it('a document the user opened while it was being made stays on the canvas: the new one is only listed', async () => {
    await ready('a');
    const ticket = await prepareToLeave();
    await openDocument('d'); // did not wait for the paper
    expect(await showCreatedDocument(made(), ticket)).toBe(false);
    expect(openId()).toBe('d');
    expect(prefs().lastDocumentId).toBe('d');
    await lib().settled();
    expect(libraryShape(lib().nodes)).toBe('a,F1[b,c,p],d');
  });

  it('nobody is leaving the document the user moved to meanwhile: its unsaved changes are no reason to complain', async () => {
    await ready('a');
    const ticket = await prepareToLeave();
    await openDocument('d'); // did not wait for the paper
    vi.mocked(api.saveSnapshot).mockRejectedValue(new Error('disk full'));
    canvas().addBox(note());
    await canvas().flushSave();
    expect(canvas().saveStatus).toBe('error');
    expect(await showCreatedDocument(made(), ticket)).toBe(false);
    expect(openId()).toBe('d');
    expect(canvas().snapshot!.boxes).toHaveLength(1);
  });

  it('a document asked for while the open one is being saved for the new one wins: the new one is only listed', async () => {
    await ready('a');
    const ticket = await prepareToLeave();
    canvas().addBox(note());
    const saving = deferred<void>();
    const answer = vi.mocked(api.saveSnapshot).getMockImplementation()!;
    vi.mocked(api.saveSnapshot).mockImplementationOnce(async (snapshot) => {
      await saving.promise;
      return answer(snapshot);
    });
    const sent = vi.mocked(api.saveSnapshot).mock.calls.length;
    const shown = showCreatedDocument(made(), ticket);
    await vi.waitFor(() => expect(vi.mocked(api.saveSnapshot).mock.calls.length).toBe(sent + 1));
    const opening = openDocument('d'); // the user clicks another document while that save is on its way
    saving.resolve();
    expect(await shown).toBe(false);
    await opening;
    expect(openId()).toBe('d');
    expect(prefs().lastDocumentId).toBe('d');
    expect(server.snapshots.get('a')!.boxes).toHaveLength(1);
  });

  it('asking for a paper gives up a document that was still loading: the last thing asked for wins', async () => {
    await ready('a');
    const slowB = deferred<void>();
    const answer = vi.mocked(api.getWorkspace).getMockImplementation()!;
    vi.mocked(api.getWorkspace).mockImplementationOnce(async (id) => {
      await slowB.promise;
      return answer(id);
    });
    const opening = openDocument('b');
    const ticket = await prepareToLeave();
    slowB.resolve();
    await opening;
    expect(openId()).toBe('a');
    await showCreatedDocument(made(), ticket);
    expect(openId()).toBe('p');
  });
});

describe('what the server makes for a document while it is being opened', () => {
  const card = (workspaceId: string, id: string) => createBox({ type: 'fold', workspaceId, id });

  it('is on its canvas when it opens, and stays on the server at the next save', async () => {
    await ready('a');
    const answer = deferred<{ snapshot: WorkspaceSnapshot }>();
    vi.mocked(api.getWorkspace).mockImplementationOnce(() => answer.promise);
    const opening = openDocument('b');
    await vi.waitFor(() => expect(api.getWorkspace).toHaveBeenCalledWith('b'));
    const copy = structuredClone(server.snapshots.get('b')!); // the server reads the document now …
    rememberMissed('b', added({ boxes: [card('b', 'f_late')] })); // … and writes this card a moment later
    answer.resolve({ snapshot: copy });
    await opening;
    expect(canvas().snapshot!.boxes.map((b) => b.id)).toEqual(['f_late']);
    await canvas().flushSave();
    expect(server.snapshots.get('b')!.boxes.map((b) => b.id)).toEqual(['f_late']);
    expect(takeMissed('b')).toBeNull();
  });

  it('what came before the read was started is not kept: the copy that is read has it', async () => {
    await ready('a');
    rememberMissed('b', added({ boxes: [card('b', 'f_old')] })); // b is neither open nor being opened
    await openDocument('b');
    expect(canvas().snapshot!.boxes).toEqual([]);
    expect(canvas().saveStatus).toBe('idle');
  });

  it('what was kept for a read that was given up is not replayed by a later one', async () => {
    await ready('a');
    const slowB = deferred<void>();
    const answer = vi.mocked(api.getWorkspace).getMockImplementation()!;
    vi.mocked(api.getWorkspace).mockImplementationOnce(async (id) => {
      await slowB.promise;
      return answer(id);
    });
    const first = openDocument('b');
    await vi.waitFor(() => expect(api.getWorkspace).toHaveBeenCalledWith('b'));
    rememberMissed('b', added({ boxes: [card('b', 'f_stale')] }));
    await openDocument('c'); // the click on b is given up
    slowB.resolve();
    await first;
    await openDocument('b'); // read afresh
    expect(canvas().snapshot!.boxes).toEqual([]);
  });

  it('a read that fails stops keeping too', async () => {
    await ready('a');
    server.snapshots.delete('b');
    await expect(openDocument('b')).rejects.toThrow();
    const stillReading = collectMissed('c'); // another document is still being read: only that one is kept for
    rememberMissed('b', added({ boxes: [card('b', 'f_x')] }));
    expect(takeMissed('b')).toBeNull();
    stillReading();
  });
});

describe('creating', () => {
  it('creates with the name it is given (the file name of a PDF) and leaves the name open to the paper\'s title', async () => {
    serve();
    await startSession();
    const id = await createAndOpenDocument('F1', { title: 'attention' });
    expect(api.createWorkspace).toHaveBeenCalledWith('attention', 'F1');
    expect(canvas().snapshot!.workspace).toMatchObject({ id, title: 'attention' });
    expect(canvas().snapshot!.workspace.titleSetByUser).toBeUndefined();
    expect(libraryShape(lib().nodes)).toBe(`a,F1[b,c,${id}],d`);
  });

  it('creates in the folder and opens the new document', async () => {
    serve();
    await startSession();
    const id = await createAndOpenDocument('F1');
    expect(openId()).toBe(id);
    expect(canvas().snapshot!.workspace.title).toBe('未命名文档');
    expect(libraryShape(lib().nodes)).toBe(`a,F1[b,c,${id}],d`);
    expect(prefs().lastDocumentId).toBe(id);
  });
});

describe('renaming', () => {
  it('renames the open document in the list and on the canvas, so the next autosave keeps the new name', async () => {
    serve();
    await startSession(); // 文档 d
    const pastBefore = canvas().past.length;
    await renameDocument('d', ' 精读 BERT ');
    expect(api.renameWorkspace).toHaveBeenCalledWith('d', '精读 BERT');
    expect(canvas().snapshot!.workspace).toMatchObject({ title: '精读 BERT', titleSetByUser: true });
    expect(canvas().past.length).toBe(pastBefore); // not an undo step
    await canvas().flushSave();
    expect(server.snapshots.get('d')!.workspace).toMatchObject({ title: '精读 BERT', titleSetByUser: true });
  });

  it('renames another document without touching the open canvas', async () => {
    serve();
    await startSession();
    await renameDocument('a', '综述');
    expect(server.snapshots.get('a')!.workspace.title).toBe('综述');
    expect(canvas().snapshot!.workspace.title).toBe('文档 d');
    expect(canvas().saveStatus).toBe('idle');
  });

  it('ignores an empty name', async () => {
    serve();
    await startSession();
    await renameDocument('d', '   ');
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    expect(canvas().snapshot!.workspace.title).toBe('文档 d');
  });

  it('when it fails, the open canvas gets its old name back', async () => {
    serve();
    await startSession();
    vi.mocked(api.renameWorkspace).mockRejectedValueOnce(new Error('boom'));
    await expect(renameDocument('d', '精读 BERT')).rejects.toThrow('boom');
    expect(canvas().snapshot!.workspace.title).toBe('文档 d');
    // and the old name does not count as one the user gave: a paper imported later may still name the document
    expect(canvas().snapshot!.workspace.titleSetByUser).toBeUndefined();
    expect(titleInList('d')).toBe('文档 d');
    expect(lib().error).toContain('boom');
  });

  it('when it fails for a document the user had already named, that name stays the user\'s', async () => {
    serve();
    await startSession();
    await renameDocument('d', '精读 BERT');
    vi.mocked(api.renameWorkspace).mockRejectedValueOnce(new Error('boom'));
    await expect(renameDocument('d', '又改了一次')).rejects.toThrow('boom');
    expect(canvas().snapshot!.workspace).toMatchObject({ title: '精读 BERT', titleSetByUser: true });
  });
});

describe('deleting', () => {
  it('the open document, with unsaved changes: saves, moves to the next document, then deletes — no save error', async () => {
    await ready('b');
    canvas().addBox(note());
    await deleteDocument('b');
    expect(calls).toEqual(['get:b', 'save:b', 'get:c', 'delete:b']);
    expect(openId()).toBe('c'); // the one after it in the list
    expect(canvas().saveStatus).toBe('idle');
    expect(canvas().saveError).toBeNull();
    expect(libraryShape(lib().nodes)).toBe('a,F1[c],d');
    expect(prefs().lastDocumentId).toBe('c');
  });

  it('the open document while a save is on its way: waits for it', async () => {
    await ready('b');
    const slowSave = deferred<void>();
    const answer = vi.mocked(api.saveSnapshot).getMockImplementation()!;
    vi.mocked(api.saveSnapshot).mockImplementationOnce(async (s) => {
      await slowSave.promise;
      return answer(s);
    });
    canvas().addBox(note());
    const flushing = canvas().flushSave(); // a save is now in flight
    const deleting = deleteDocument('b');
    await Promise.resolve();
    expect(calls).not.toContain('delete:b');
    slowSave.resolve();
    await flushing;
    await deleting;
    expect(calls.indexOf('save:b')).toBeLessThan(calls.indexOf('delete:b'));
    expect(canvas().saveStatus).not.toBe('error');
    expect(openId()).toBe('c');
  });

  it('the last document in the list: opens the one before it', async () => {
    await ready('d');
    await deleteDocument('d');
    expect(openId()).toBe('c');
  });

  it('the only document: the canvas is empty afterwards', async () => {
    serve(['a'], [doc('a')]);
    await startSession();
    canvas().addBox(note());
    await deleteDocument('a');
    expect(canvas().snapshot).toBeNull();
    expect(canvas().saveStatus).toBe('idle');
    expect(lib().nodes).toEqual([]);
    expect(prefs().lastDocumentId).toBeNull();
    expect(api.createWorkspace).not.toHaveBeenCalled(); // no document is made behind the user's back
  });

  it('another document: the open canvas stays as it is, unsaved changes included', async () => {
    await ready('a');
    canvas().addBox(note());
    await deleteDocument('c');
    expect(openId()).toBe('a');
    expect(canvas().snapshot!.boxes).toHaveLength(1);
    expect(canvas().saveStatus).toBe('pending');
    expect(calls).toEqual(['get:a', 'delete:c']);
  });

  it('when it fails: the document stays in the list and the caller is told', async () => {
    await ready('a');
    vi.mocked(api.deleteWorkspace).mockRejectedValueOnce(new Error('boom'));
    await expect(deleteDocument('c')).rejects.toThrow('boom');
    expect(libraryShape(lib().nodes)).toBe('a,F1[b,c],d');
    expect(lib().error).toContain('boom');
  });

  it('a folder holding the open document: moves to the nearest document outside it first', async () => {
    await ready('c');
    await deleteFolder('F1');
    expect(openId()).toBe('d'); // the first document after the folder
    expect(libraryShape(lib().nodes)).toBe('a,d');
    expect([...server.snapshots.keys()]).toEqual(['a', 'd']);
    expect(canvas().saveStatus).toBe('idle');
  });

  it('a folder holding every document: the canvas is empty afterwards', async () => {
    await ready('b', ['a', 'b'], [folder('F1', '论文', [doc('a'), folder('F2', '综述', [doc('b')])])]);
    await deleteFolder('F1');
    expect(canvas().snapshot).toBeNull();
    expect(lib().nodes).toEqual([]);
    expect(prefs().lastDocumentId).toBeNull();
  });

  it('every document, while one of them was still being opened: the canvas stays empty when that read comes back', async () => {
    await ready('a', ['a', 'b'], [folder('F1', '论文', [doc('a'), doc('b')])]);
    const slowB = deferred<void>();
    const read = vi.mocked(api.getWorkspace).getMockImplementation()!;
    vi.mocked(api.getWorkspace).mockImplementationOnce(async (id) => {
      await slowB.promise;
      return read(id);
    });
    const slowDelete = deferred<void>();
    const remove = vi.mocked(api.deleteFolder).getMockImplementation()!;
    vi.mocked(api.deleteFolder).mockImplementationOnce(async (id) => {
      await slowDelete.promise;
      return remove(id);
    });
    const opening = openDocument('b').catch(() => undefined);
    await vi.waitFor(() => expect(api.getWorkspace).toHaveBeenCalledTimes(2));
    const deleting = deleteFolder('F1');
    await vi.waitFor(() => expect(api.deleteFolder).toHaveBeenCalled());
    expect(openId()).toBeNull();
    slowB.resolve(); // b comes back as it still is on the server: the delete has not got there yet
    await opening;
    expect(openId()).toBeNull();
    slowDelete.resolve();
    await deleting;
    expect(openId()).toBeNull();
    expect(libraryShape(lib().nodes)).toBe('');
  });

  it('a folder that does not hold the open document: the canvas stays', async () => {
    await ready('a');
    await deleteFolder('F1');
    expect(openId()).toBe('a');
    expect(calls).toEqual(['get:a']);
  });

  it('a document whose paper is being taken apart: the run in this window is stopped before anything else', async () => {
    await ready('c');
    const runs = ['c', 'a'].map((id) => useIngestActivity.getState().begin(id, () => calls.push(`stop:${id}`)));
    await deleteDocument('c');
    expect(calls).toEqual(['get:c', 'stop:c', 'get:d', 'delete:c']);
    runs.forEach((over) => over());
  });

  it('a folder: the run of every document in it is stopped, and of no other', async () => {
    await ready('a');
    const runs = ['a', 'b', 'c', 'd'].map((id) => useIngestActivity.getState().begin(id, () => calls.push(`stop:${id}`)));
    await deleteFolder('F1');
    expect(calls).toEqual(['get:a', 'stop:b', 'stop:c']);
    runs.forEach((over) => over());
  });
});

describe('the canvas store', () => {
  it('undo does not bring an old title back', async () => {
    await ready('a');
    canvas().addBox(note());
    canvas().setWorkspaceTitle('新名字');
    canvas().undo();
    expect(canvas().snapshot!.boxes).toHaveLength(0);
    expect(canvas().snapshot!.workspace.title).toBe('新名字');
  });
});
