import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addSection, spotAt } from '../../src/shared/framework';
import { configureWorkspaceStore, getEffectiveBilingual, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox, createEdge } from '../../src/shared/factories';
import type { ExtraBox, HighlightBox, NoteBox, WorkspaceSnapshot } from '../../src/shared/types';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';

const store = () => useWorkspaceStore.getState();
const ids = () => store().snapshot!.boxes.map((b) => b.id);
const box = (id: string) => store().snapshot!.boxes.find((b) => b.id === id)!;
const textOf = (id: string) => (box(id) as NoteBox).payload.markdownContent;
const views = () => store().snapshot!.workspace.views;

describe('workspaceStore', () => {
  let save: ReturnType<typeof vi.fn<(s: WorkspaceSnapshot) => Promise<void>>>;

  beforeEach(() => {
    vi.useFakeTimers();
    save = vi.fn(async () => {});
    configureWorkspaceStore({ save, saveDebounceMs: 500 });
    store().reset();
    store().loadSnapshot(makeSampleSnapshot());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('undo and redo go through adding a note and writing in it, one step each; all of it is one save', async () => {
    store().addBox(createBox({ type: 'note', workspaceId: 'ws_sample', id: 'n_new', homeId: SAMPLE_IDS.foldClaims }));
    store().updateBoxPayload<'note'>('n_new', { markdownContent: '拉格朗日 $\\lambda$' });

    store().undo(); // the words
    expect(textOf('n_new')).toBe('');
    store().undo(); // the note
    expect(ids()).not.toContain('n_new');
    store().redo();
    expect(textOf('n_new')).toBe('');
    expect(store().canRedo()).toBe(true);
    store().redo();
    expect(textOf('n_new')).toBe('拉格朗日 $\\lambda$');
    expect(store().canRedo()).toBe(false);

    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(save).toHaveBeenCalledTimes(1);
    expect((save.mock.calls[0][0].boxes.find((b) => b.id === 'n_new') as NoteBox).payload.markdownContent).toBe('拉格朗日 $\\lambda$');
    expect(store().saveStatus).toBe('saved');
  });

  it('any change of the content is one step, and none where nothing came of it', () => {
    const toPage = (id: string) => store().change((s) => ({ ...s, boxes: s.boxes.map((b) => (b.id === id && b.type !== 'fold' ? { ...b, homeId: null, page: { sourceId: SAMPLE_IDS.source, page: 3, y: 0.5 } } : b)) }));
    store().change((s) => s);
    expect([store().canUndo(), store().saveStatus]).toEqual([false, 'idle']);
    toPage(SAMPLE_IDS.note);
    expect(box(SAMPLE_IDS.note)).toMatchObject({ homeId: null, page: { page: 3 } });
    store().undo();
    expect(box(SAMPLE_IDS.note)).toMatchObject({ homeId: SAMPLE_IDS.foldClaims, page: null });
    expect(store().canUndo()).toBe(false);
  });

  it('something new done after an undo leaves nothing to redo', () => {
    store().addBox(createBox({ type: 'note', workspaceId: 'ws_sample', id: 'n2' }));
    store().undo();
    expect(ids()).not.toContain('n2');
    store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent: '改过' });
    expect(store().canRedo()).toBe(false);
  });

  it('every view keeps its own amount of text and its own place; that is saved, and is nothing to undo', async () => {
    store().setLevel('takeaway');
    store().saveViewport('read', { x: -10, y: -400, zoom: 0.9 });
    store().setView('tree');
    expect(store().snapshot!.workspace.view).toBe('tree');
    expect(views().tree.level).toBe('topic');
    store().setLevel('full');

    expect(views().read).toMatchObject({ level: 'takeaway', viewport: { x: -10, y: -400, zoom: 0.9 } });
    expect(views().tree.level).toBe('full');
    expect(views().nested.level).toBe('takeaway');
    expect(store().canUndo()).toBe(false);
    await vi.advanceTimersByTimeAsync(600);
    expect(save.mock.calls[0][0].workspace.view).toBe('tree');
  });

  it('a folded section can be opened alone and folded again; choosing how much text there is folds all of them', () => {
    const opened = () => store().ui.opened[store().snapshot!.workspace.view];
    store().setLevel('takeaway');
    store().toggleOpened('a');
    store().toggleOpened('b');
    expect(opened()).toEqual(['a', 'b']);
    store().toggleOpened('a');
    expect(opened()).toEqual(['b']);
    store().setLevel('takeaway');
    expect(opened()).toEqual([]);
    expect(store().canUndo()).toBe(false);
  });

  it('what is opened in one view is neither opened in another nor folded by looking at it', () => {
    const opened = () => store().ui.opened[store().snapshot!.workspace.view];
    store().setLevel('takeaway');
    store().toggleOpened('a');
    store().setView('nested');
    expect(opened()).toEqual([]);
    store().setLevel('topic');
    store().setView('read');
    expect(opened()).toEqual(['a']);
  });

  it('where the window stands survives an undo', () => {
    store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent: '改过' });
    store().saveViewport('read', { x: 0, y: -900, zoom: 1 });
    store().setView('nested');
    store().undo();
    expect(views().read.viewport).toEqual({ x: 0, y: -900, zoom: 1 });
    expect(store().snapshot!.workspace.view).toBe('nested');
  });

  it('a card that is deleted takes its lines along, and what stood with it stays beside the page it began on; undo brings it all back', () => {
    const before = store().snapshot!;
    store().setSelectedBoxIds([SAMPLE_IDS.foldClaims]);
    store().removeBoxes([SAMPLE_IDS.foldClaims]);
    expect(ids()).not.toContain(SAMPLE_IDS.foldClaims);
    for (const id of [SAMPLE_IDS.qa, SAMPLE_IDS.note]) expect(box(id)).toMatchObject({ homeId: null, page: { sourceId: SAMPLE_IDS.source, page: 1, y: 0 } });
    expect(store().snapshot!.edges.some((e) => [e.sourceBoxId, e.targetBoxId].includes(SAMPLE_IDS.foldClaims))).toBe(false);
    expect(store().ui.selectedBoxIds).toEqual([]);

    store().undo();
    expect(ids()).toEqual(before.boxes.map((b) => b.id));
    expect(box(SAMPLE_IDS.note)).toMatchObject({ homeId: SAMPLE_IDS.foldClaims, page: null });
    expect(store().snapshot!.edges).toEqual(before.edges);
  });

  it('what was asked about a figure that is deleted goes to the card the figure stood with, or beside its page', () => {
    const about = () => box('about') as ExtraBox;
    store().addBox(createBox({ type: 'qa', workspaceId: 'ws_sample', id: 'about', homeId: SAMPLE_IDS.figure }));
    store().removeBoxes([SAMPLE_IDS.figure]);
    expect(about()).toMatchObject({ homeId: SAMPLE_IDS.foldMethod, page: null });
    store().undo();
    expect(about().homeId).toBe(SAMPLE_IDS.figure);
    store().removeBoxes([SAMPLE_IDS.foldMethod]);
    expect(about().homeId).toBe(SAMPLE_IDS.figure);
    expect(box(SAMPLE_IDS.figure)).toMatchObject({ homeId: null, page: null }); // the paper says which page it is on
    store().removeBoxes([SAMPLE_IDS.figure]);
    expect(about()).toMatchObject({ homeId: null, page: { sourceId: SAMPLE_IDS.source, page: 2, y: 0 } });
  });

  it('what was asked about a cited paper that is deleted with its card goes beside the page the card began on', () => {
    store().addBox(createBox({ type: 'qa', workspaceId: 'ws_sample', id: 'about', homeId: SAMPLE_IDS.citation }));
    store().removeBoxes([SAMPLE_IDS.citation, SAMPLE_IDS.foldMethod]);
    expect(box('about')).toMatchObject({ homeId: null, page: { sourceId: SAMPLE_IDS.source, page: 2 } });
  });

  it('what stood with a card that is nowhere in the paper goes to the card before it', () => {
    store().addBox(createBox({ type: 'fold', workspaceId: 'ws_sample', id: 'mine' }));
    store().addBox(createBox({ type: 'note', workspaceId: 'ws_sample', id: 'of mine', homeId: 'mine' }));
    store().removeBoxes(['mine']);
    expect(box('of mine')).toMatchObject({ homeId: SAMPLE_IDS.foldMethod, page: null });
  });

  it('with a card goes the section that is nothing but it', () => {
    const sections = () => store().snapshot!.treeNodes.map((n) => n.id);
    const had = sections();
    store().change((s) => addSection(s, { id: 'tn_mine', title: '我的' }, spotAt(s, { side: 'in', id: SAMPLE_IDS.stageClaims })!));
    store().addBox(createBox({ type: 'fold', workspaceId: 'ws_sample', id: 'mine', treeNodeId: 'tn_mine' }));
    store().removeBoxes(['mine']);
    expect(sections()).toEqual(had);
  });

  it('what is picked, open or looked at alone is let go once it is not there any more, whatever took it away', () => {
    const picked = () => [store().ui.selectedBoxIds, store().ui.openBoxId, store().ui.branchId];
    store().change((s) => addSection(s, { id: 'tn_mine', title: '我的' }, spotAt(s, { side: 'in', id: SAMPLE_IDS.stageClaims })!));
    store().addBox(createBox({ type: 'note', workspaceId: 'ws_sample', id: 'n_new' }));
    store().setSelectedBoxIds([SAMPLE_IDS.note, 'n_new']);
    store().openBox('n_new');
    store().setBranch('tn_mine');
    store().undo();
    expect(picked()).toEqual([[SAMPLE_IDS.note], null, 'tn_mine']);
    store().undo();
    expect(picked()).toEqual([[SAMPLE_IDS.note], null, null]);
    store().redo();
    store().setBranch('tn_mine');
    store().openBox(SAMPLE_IDS.note);
    store().removeBoxes([SAMPLE_IDS.note]);
    expect(picked()).toEqual([[], null, 'tn_mine']);
  });

  it('a stage nothing was put into yet can be looked at alone', () => {
    store().setBranch('tn_ws_sample_limitations');
    store().addBox(createBox({ type: 'note', workspaceId: 'ws_sample', id: 'n_new' }));
    expect(store().ui.branchId).toBe('tn_ws_sample_limitations');
  });

  it('a line is drawn once between two cards, can be renamed, and goes; each is one step', () => {
    const line = createEdge({ id: 'e_new', workspaceId: 'ws_sample', sourceBoxId: SAMPLE_IDS.figure, targetBoxId: SAMPLE_IDS.foldMethod, relationType: 'supports_claim' });
    const edge = () => store().snapshot!.edges.find((e) => e.id === 'e_new');
    const had = store().snapshot!.edges.length;
    store().addEdge(line);
    store().addEdge(line);
    expect(store().snapshot!.edges).toHaveLength(had + 1);
    store().updateEdge('e_new', { relationType: 'custom', label: '反例' });
    expect(edge()).toMatchObject({ relationType: 'custom', label: '反例' });
    store().removeEdges(['e_new']);
    expect(edge()).toBeUndefined();
    store().undo();
    store().undo();
    expect(edge()).toMatchObject({ relationType: 'supports_claim', label: null });
  });

  it('bilingual compare: for the whole paper or for one card, each of them one step', () => {
    const on = (id: string) => getEffectiveBilingual(box(id), store().snapshot!.workspace.bilingualGlobal);
    expect(on(SAMPLE_IDS.foldClaims)).toBe(false);
    store().setBilingualGlobal(true);
    expect(on(SAMPLE_IDS.foldClaims)).toBe(true);
    store().undo();
    expect(on(SAMPLE_IDS.foldClaims)).toBe(false);
    store().updateBoxPayload<'fold'>(SAMPLE_IDS.foldClaims, { bilingualMode: 'compare' });
    expect(on(SAMPLE_IDS.foldClaims)).toBe(true);
    expect(on(SAMPLE_IDS.foldMethod)).toBe(false);
    expect(on(SAMPLE_IDS.note)).toBe(false);
  });

  it('flushSave sends pending changes immediately', async () => {
    store().setLevel('topic');
    await store().flushSave();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].workspace.views.read.level).toBe('topic');
  });

  it('flushSave tries a save that failed again: what is on the canvas is still unsaved', async () => {
    save.mockRejectedValueOnce(new Error('server restarting'));
    store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent: 'kept' });
    await store().flushSave();
    expect(store().saveStatus).toBe('error');
    expect(save).toHaveBeenCalledTimes(1);

    await store().flushSave(); // nothing new was changed; the failed save is what there is to flush
    expect(save).toHaveBeenCalledTimes(2);
    expect(store().saveStatus).toBe('saved');
    expect(store().saveError).toBeNull();
    expect((save.mock.calls[1][0].boxes.find((b) => b.id === SAMPLE_IDS.note) as NoteBox).payload.markdownContent).toBe('kept');

    await store().flushSave(); // and once it is saved there is nothing left to send
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('flushSave that fails twice leaves the canvas marked as not saved', async () => {
    save.mockRejectedValue(new Error('server down'));
    store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent: 'kept' });
    await store().flushSave();
    await store().flushSave();
    expect(save).toHaveBeenCalledTimes(2);
    expect(store().saveStatus).toBe('error');
    expect(store().saveError).toBe('server down');
  });

  it('setWorkspaceTitle renames the document as the user, without an undo step, and saves it', async () => {
    const before = store().snapshot!;
    store().setWorkspaceTitle('BERT 精读');
    expect(store().snapshot!.workspace).toMatchObject({ title: 'BERT 精读', titleSetByUser: true });
    expect(store().snapshot!.boxes).toBe(before.boxes);
    expect(store().canUndo()).toBe(false);
    expect(store().saveStatus).toBe('pending');
    await vi.advanceTimersByTimeAsync(600);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].workspace).toMatchObject({ title: 'BERT 精读', titleSetByUser: true });
  });

  it('setWorkspaceTitle with the title it already has still marks the name as the user\'s', () => {
    const title = store().snapshot!.workspace.title;
    expect(store().snapshot!.workspace.titleSetByUser).toBeUndefined();
    store().setWorkspaceTitle(title);
    expect(store().snapshot!.workspace).toMatchObject({ title, titleSetByUser: true });
    const marked = store().snapshot;
    store().setWorkspaceTitle(title);
    expect(store().snapshot).toBe(marked); // nothing left to change the second time
  });

  it('setWorkspaceTitle can put back a name the user did not give (a rename the server refused)', () => {
    store().setWorkspaceTitle('精读 FlashAttention');
    store().setWorkspaceTitle('FlashAttention', false);
    expect(store().snapshot!.workspace.title).toBe('FlashAttention');
    expect('titleSetByUser' in store().snapshot!.workspace).toBe(false);
    expect(store().canUndo()).toBe(false);
    const back = store().snapshot;
    store().setWorkspaceTitle('FlashAttention', false);
    expect(store().snapshot).toBe(back);
  });

  it('words that are highlighted are a box like any other: their colour is changed, and they are taken away and brought back', () => {
    const color = () => (box(SAMPLE_IDS.highlight) as HighlightBox | undefined)?.payload.color;
    store().updateBoxPayload<'highlight'>(SAMPLE_IDS.highlight, { color: 'red' });
    expect(color()).toBe('red');
    store().removeBoxes([SAMPLE_IDS.highlight]);
    expect(color()).toBeUndefined();
    store().undo();
    expect(color()).toBe('red');
    store().undo();
    expect(color()).toBe('yellow');
  });

  it('only one InfoTip is open at a time', () => {
    const anchor = { x: 0, y: 0, w: 10, h: 10 };
    store().openInfoTip({ kind: 'term', id: 't1', anchor, boxId: SAMPLE_IDS.foldClaims, entryId: SAMPLE_IDS.termAttention });
    store().openInfoTip({ kind: 'citation', id: 'c1', anchor, boxId: SAMPLE_IDS.foldClaims, referenceIndexes: [1], contextText: '' });
    expect(store().ui.infoTip?.id).toBe('c1');
    store().closeInfoTip('t1'); // stale id: no effect
    expect(store().ui.infoTip?.id).toBe('c1');
    store().closeInfoTip();
    expect(store().ui.infoTip).toBeNull();
  });

  it('what is changed without a step stays when the steps before it are undone and done again', () => {
    const text = (markdownContent: string) => store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent });
    const color = () => (box(SAMPLE_IDS.note) as NoteBox).payload.colorTheme;
    text('一');
    text('二');
    store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { colorTheme: 'red' }, { history: false });
    store().undo();
    expect([textOf(SAMPLE_IDS.note), color()]).toEqual(['一', 'red']);
    store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { colorTheme: 'blue' }, { history: false });
    store().redo();
    expect([textOf(SAMPLE_IDS.note), color()]).toEqual(['二', 'blue']);
    store().undo();
    store().undo();
    expect(color()).toBe('blue');
    expect(store().canUndo()).toBe(false);
  });

  it('asking for a place twice asks twice: a card, a section, a page or words', () => {
    store().focusBox(SAMPLE_IDS.foldClaims);
    const first = store().ui.goTo!;
    expect(first).toMatchObject({ kind: 'box', id: SAMPLE_IDS.foldClaims });
    store().focusBox(SAMPLE_IDS.foldClaims);
    expect(store().ui.goTo!.nonce).not.toBe(first.nonce);
    store().goTo({ kind: 'section', id: SAMPLE_IDS.stageMethod });
    expect(store().ui.goTo).toMatchObject({ kind: 'section', id: SAMPLE_IDS.stageMethod });
    store().goTo({ kind: 'page', sourceId: SAMPLE_IDS.source, page: 4 });
    expect(store().ui.goTo).toMatchObject({ kind: 'page', page: 4 });
    const quote = { text: 'IO-aware', sourceId: SAMPLE_IDS.source, page: 1, rects: [] };
    store().goTo({ kind: 'words', quote });
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote });
  });

  it('what is open and what is filtered starts over with the next document', () => {
    store().openPdfPreview(SAMPLE_IDS.source, 4);
    store().setHidden(['claim', 'note']);
    store().setBranch(SAMPLE_IDS.stageClaims);
    store().openBox(SAMPLE_IDS.interactive);
    store().setReadNextOpen(true);
    expect(store().ui).toMatchObject({
      pdfPreview: { sourceId: SAMPLE_IDS.source, page: 4 },
      hidden: ['claim', 'note'], branchId: SAMPLE_IDS.stageClaims, openBoxId: SAMPLE_IDS.interactive, readNextOpen: true,
    });
    store().loadSnapshot(makeSampleSnapshot());
    expect(store().ui).toMatchObject({
      pdfPreview: null, hidden: [], branchId: null, openBoxId: null, goTo: null, selectedBoxIds: [], infoTip: null, dictionaryDrawer: null, readNextOpen: false, graphView: null,
    });
  });

  it('a block that is deleted while it is open large is not open any more', () => {
    store().openBox(SAMPLE_IDS.figure);
    store().removeBoxes([SAMPLE_IDS.note]);
    expect(store().ui.openBoxId).toBe(SAMPLE_IDS.figure);
    store().removeBoxes([SAMPLE_IDS.figure]);
    expect(store().ui.openBoxId).toBeNull();
  });

  it('whatever leads to another place closes what is open large: it would be over it', () => {
    for (const go of [
      () => store().goTo({ kind: 'page', sourceId: SAMPLE_IDS.source, page: 2 }),
      () => store().focusBox(SAMPLE_IDS.foldClaims),
      () => store().openPdfPreview(SAMPLE_IDS.source, 2),
      () => store().openDictionaryDrawer({ scope: 'paper', tab: 'domain_term', entryId: null }),
    ]) {
      store().openBox(SAMPLE_IDS.figure);
      go();
      expect(store().ui.openBoxId).toBeNull();
    }
  });
});
