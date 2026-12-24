// What the server makes for a document: how it gets into the one that is open, and what it leaves alone.
import { beforeEach, describe, expect, it } from 'vitest';
import { written } from '../../src/shared/cardText';
import { createBox, createEdge } from '../../src/shared/factories';
import { moveCard, removeBoxes, renameCard } from '../../src/shared/framework';
import type { FoldBox, SourceDocument, WorkspaceSnapshot } from '../../src/shared/types';
import { added, deliver, inBox, withPaper } from '../../src/web/store/fromServer';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { makeSampleSnapshot, SAMPLE_IDS as I } from '../helpers';

const store = () => useWorkspaceStore.getState();
const fold = (id: string) => createBox({ type: 'fold', workspaceId: 'ws_sample', id });
const line = (id: string, from: string, to: string) => createEdge({ id, workspaceId: 'ws_sample', sourceBoxId: from, targetBoxId: to, relationType: 'supports_claim' });
const cardIn = (s: WorkspaceSnapshot, id: string) => s.boxes.find((b) => b.id === id) as FoldBox;

describe('what is new', () => {
  const s = makeSampleSnapshot();

  it('comes after what is there, and what is there stays as it is', () => {
    const again = { ...cardIn(s, I.foldClaims), payload: { ...cardIn(s, I.foldClaims).payload, title: 'as the server has it' } };
    const source: SourceDocument = { ...s.sources[0], id: 'src_2' };
    const node = { ...s.treeNodes[0], id: 'tn_2', parentId: I.stageMethod, stage: null, title: 'new' };
    const next = added({ boxes: [again, fold('f_new')], treeNodes: [{ ...s.treeNodes[0], title: 'theirs' }, node], edges: [line('e_new', 'f_new', I.foldClaims)], sources: [source] })(s);
    expect(next).toEqual({ ...s, boxes: [...s.boxes, fold('f_new')], treeNodes: [...s.treeNodes, node], edges: [...s.edges, line('e_new', 'f_new', I.foldClaims)], sources: [...s.sources, source] });
  });

  it('leaves out a line to a card that is gone', () => {
    expect(added({ edges: [line('e1', I.figure, 'gone'), line('e2', 'gone', I.foldClaims), line('e3', I.figure, I.foldClaims)] })(s).edges.slice(s.edges.length).map((e) => e.id)).toEqual(['e3']);
  });

  it('is nothing, where all of it is there', () => {
    expect(added({ boxes: s.boxes, treeNodes: s.treeNodes, edges: s.edges, sources: s.sources })(s)).toBe(s);
    expect(added({})(s)).toBe(s);
  });
});

describe('what is written', () => {
  const s = makeSampleSnapshot();

  it('changes one card, in what was written alone', () => {
    const next = inBox(I.foldClaims, (b) => written(b, { levels: { takeaway: '新的', key: [] } }))(s);
    expect(cardIn(next, I.foldClaims)).toEqual({ ...cardIn(s, I.foldClaims), payload: { ...cardIn(s, I.foldClaims).payload, levels: { takeaway: '新的', key: [] } } });
    expect(next.boxes.filter((b, i) => b !== s.boxes[i])).toHaveLength(1);
  });

  it('a card that failed and then was written does not say that it failed', () => {
    const failed = inBox(I.foldClaims, (b) => written(b, { status: 'error', errorMessage: 'timeout' }))(s);
    expect(cardIn(failed, I.foldClaims).payload).toMatchObject({ status: 'error', errorMessage: 'timeout' });
    expect(cardIn(inBox(I.foldClaims, (b) => written(b, { status: 'ready' }))(failed), I.foldClaims).payload.errorMessage).toBeUndefined();
  });

  it('is nothing, where the card is gone', () => {
    expect(inBox('gone', (b) => ({ ...b }))(s)).toBe(s);
  });
});

describe('the paper of a document', () => {
  const s = makeSampleSnapshot();
  const paper = { ...s.workspace.paper!, title: 'FlashAttention v2' };

  it('gives it its title, too', () => {
    expect(withPaper({ title: paper.title, paper })(s).workspace).toEqual({ ...s.workspace, title: paper.title, paper });
  });

  it('but not where the user has given it a name', () => {
    const named = { ...s, workspace: { ...s.workspace, title: '精读', titleSetByUser: true } };
    expect(withPaper({ title: paper.title, paper })(named).workspace).toEqual({ ...named.workspace, paper });
  });

  it('changes nothing when it is there already', () => {
    expect(withPaper({ title: s.workspace.title, paper: s.workspace.paper })(s)).toBe(s);
  });
});

describe('a document that is open', () => {
  beforeEach(() => {
    configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 5 });
    store().reset();
    store().loadSnapshot(makeSampleSnapshot());
    useLibraryStore.setState({ nodes: [{ kind: 'document', id: 'ws_sample', title: 'FlashAttention', updatedAt: '' }, { kind: 'document', id: 'ws_other', title: '另一篇', updatedAt: '' }] });
  });

  it('gets what was made for it, which is saved and is no step to undo', async () => {
    deliver('ws_sample', added({ boxes: [fold('f_new')] }));
    expect(store().snapshot!.boxes.at(-1)!.id).toBe('f_new');
    expect([store().canUndo(), store().saveStatus]).toEqual([false, 'pending']);
    await store().flushSave();
  });

  it('gets nothing that was made for another one: neither blocks nor its name; the list shows that name', async () => {
    const before = store().snapshot;
    deliver('ws_other', added({ boxes: [createBox({ type: 'fold', workspaceId: 'ws_other', id: 'f_stray' })] }));
    deliver('ws_other', withPaper({ title: 'BERT', paper: null }), 'BERT');
    expect(store().snapshot).toBe(before);
    expect(store().saveStatus).toBe('idle'); // nothing changed, so nothing is sent
    expect(useLibraryStore.getState().nodes.map((n) => n.kind === 'document' && n.title)).toEqual(['FlashAttention', 'BERT']);
  });

  it('keeps it when the user undoes something from before, and has it in what was taken away and comes back', () => {
    const writes = (takeaway: string) => inBox(I.foldClaims, (b) => written(b, { levels: { takeaway, key: [] } }));
    const card = () => cardIn(store().snapshot!, I.foldClaims);
    store().change((s) => renameCard(s, I.foldClaims, '我的名字'));
    deliver('ws_sample', writes('一'));
    deliver('ws_sample', added({ boxes: [fold('f_new')] }));
    store().undo();
    expect([card().payload.title, card().payload.levels.takeaway]).toEqual(['IO-aware exact attention', '一']);
    expect(store().snapshot!.boxes.at(-1)!.id).toBe('f_new');

    deliver('ws_sample', writes('二'));
    store().redo();
    expect([card().payload.title, card().payload.levels.takeaway]).toEqual(['我的名字', '二']);

    store().change((s) => removeBoxes(s, [I.foldClaims]));
    deliver('ws_sample', writes('三'));
    expect(card()).toBeUndefined();
    store().undo();
    expect(card().payload.levels.takeaway).toBe('三');
  });

  it('where the user puts a card while it is written, it stays', () => {
    const to = { parentId: I.stageEvidence, beforeId: null };
    store().change((s) => moveCard(s, I.foldClaims, to));
    const node = cardIn(store().snapshot!, I.foldClaims).treeNodeId;
    deliver('ws_sample', inBox(I.foldClaims, (b) => written(b, { status: 'ready' })));
    expect(cardIn(store().snapshot!, I.foldClaims).treeNodeId).toBe(node);
  });
});
