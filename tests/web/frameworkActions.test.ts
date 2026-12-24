// What the user does to the argument, from whichever view: cards and sections of one's own, other places, other names.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/web/api/client', () => ({ api: { renameWorkspace: vi.fn() } }));

import { api } from '../../src/web/api/client';
import { createBox, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import type { Where } from '../../src/shared/framework';
import type { FoldBox } from '../../src/shared/types';
import { addCardAt, addCardForPage, addSectionAt, goesThere, putDown, remove, rename, whatIsIn } from '../../src/web/components/shared/frameworkActions';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { useSidebarUi } from '../../src/web/store/sidebarUi';
import { configureWorkspaceStore, findBox, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { useCardEditing, useNaming } from '../../src/web/store/writing';
import { ROOT_ID } from '../../src/web/views/layout';
import type { Target } from '../../src/web/views/spots';
import { allBut, cardId, emptyStage, figureId, makePaper, nodeId, shape } from '../helpers/paper';

const st = () => useWorkspaceStore.getState();
const now = () => shape(st().snapshot!);
const picked = () => [st().ui.selectedBoxIds, useSidebarUi.getState().selectedTreeNodeId];
const there = (side: Where['side'], id: string): Target => ({ to: 'framework', where: { side, id } });
const onPage = (page: number): Target => ({ to: 'page', spot: { sourceId: 'src', page, y: 0 }, others: {} });
const last = () => st().snapshot!.boxes.at(-1) as FoldBox;

const START = 'P(A B(b c) m) Q(q)';

beforeEach(() => {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  st().reset();
  useSidebarUi.setState({ selectedTreeNodeId: null });
  useCardEditing.setState({ id: null });
  useNaming.setState({ id: null });
  st().loadSnapshot(
    makePaper({
      title: '论文',
      tree: [
        { title: 'P', kids: [{ title: 'A', pages: [1, 3] }, { title: 'B', kids: [{ title: 'b', pages: [4, 6] }, { title: 'c', pages: [7, 9] }] }, { title: 'm', mine: [9, 9] }] },
        { title: 'Q', kids: [{ title: 'q', pages: [10, 12] }] },
      ],
      figures: [{ label: 'Figure 1', page: 5, home: 'b' }],
      extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('b') }), createBox({ type: 'qa', workspaceId: ws, id: 'qa', homeId: cardId('c') })],
    }),
  );
});

describe('a card of one’s own', () => {
  it('for a page: after the card about it, with its title open for writing', () => {
    addCardForPage('src', 5);
    expect(now()).toBe('P(A B(b 新卡片 c) m) Q(q)');
    const { id, treeNodeId, payload } = last();
    expect(payload).toMatchObject({ title: '新卡片', sourceId: 'src', pages: [5, 5], paragraphs: [], levels: { takeaway: '', key: [] }, status: 'ready', userEdited: true });
    expect(picked()).toEqual([[id], treeNodeId]);
    expect(st().ui.goTo).toMatchObject({ kind: 'box', id });
    expect(useCardEditing.getState()).toEqual({ id, at: 'title', isNew: true });
    st().undo();
    expect(now()).toBe(START);
  });

  it('for a page of a paper whose argument says nothing yet: outside the argument, until it is put into a stage', () => {
    st().loadSnapshot(makePaper({ tree: [] }));
    addCardForPage('src', 3);
    expect(now()).toBe('~新卡片');
    const { id, payload } = last();
    expect(payload.pages).toEqual([3, 3]);
    expect(picked()).toEqual([[id], id]);
    expect(useCardEditing.getState()).toEqual({ id, at: 'title', isNew: true });
    putDown(id, there('in', emptyStage('method')));
    expect(now()).toBe('方法架构与推导(新卡片)');
  });

  it('at a place in the argument: of no page', () => {
    addCardAt({ side: 'in', id: nodeId('B') });
    expect(now()).toBe('P(A B(b c 新卡片) m) Q(q)');
    expect(last().payload).toMatchObject({ sourceId: null, paragraphs: [] });
    expect(last().payload.pages).toBeUndefined();
    expect(useCardEditing.getState()).toEqual({ id: last().id, at: 'title', isNew: true });
    addCardAt({ side: 'before', id: nodeId('A') });
    expect(now()).toBe('P(新卡片 A B(b c 新卡片) m) Q(q)');
    addCardAt({ side: 'in', id: emptyStage('limitations') });
    expect(now()).toBe('P(新卡片 A B(b c 新卡片) m) Q(q) 局限性与边界(新卡片)');
  });

  it('where the file is folded it opens, or one could not write in it', () => {
    st().setLevel('takeaway');
    addCardForPage('src', 2);
    expect(st().ui.opened.read).toEqual([last().treeNodeId]);
    st().setView('nested');
    addCardAt({ side: 'in', id: nodeId('Q') });
    expect(st().ui.opened.nested).toEqual([]);
  });

  it('a filter that would leave it out is let go, and so is a branch it is not in', () => {
    st().setBranch(nodeId('B'));
    addCardAt({ side: 'in', id: nodeId('B') });
    expect(st().ui.branchId).toBe(nodeId('B'));
    addCardAt({ side: 'in', id: nodeId('Q') });
    expect(st().ui.branchId).toBeNull();
    st().setHidden(allBut('note'));
    addCardAt({ side: 'in', id: nodeId('Q') });
    expect(st().ui.hidden).toEqual([]);
  });

  it('nowhere, beside a stage, or without a document: nothing', () => {
    const before = st().snapshot;
    addCardAt({ side: 'in', id: 'gone' });
    addCardAt({ side: 'after', id: nodeId('P') });
    expect(st().snapshot).toBe(before);
    expect(st().canUndo()).toBe(false);
    expect(useCardEditing.getState().id).toBeNull();
    st().reset();
    addCardAt({ side: 'in', id: nodeId('P') });
    addCardForPage('src', 1);
    addSectionAt({ side: 'in', id: nodeId('P') });
    expect(st().snapshot).toBeNull();
  });
});

describe('a new section', () => {
  it('is empty, picked, gone to, and open for its name', () => {
    addSectionAt({ side: 'after', id: nodeId('A') });
    expect(now()).toBe('P(A 新的一节∅ B(b c) m) Q(q)');
    const { id } = st().snapshot!.treeNodes.at(-1)!;
    expect(picked()).toEqual([[], id]);
    expect(st().ui.goTo).toMatchObject({ kind: 'section', id });
    expect(useNaming.getState().id).toBe(id);
    st().undo();
    expect(now()).toBe(START);
  });

  it('a filter hides what has no card: it is let go', () => {
    st().setHidden(allBut('note'));
    addSectionAt({ side: 'in', id: nodeId('B') });
    expect(now()).toBe('P(A B(b c 新的一节∅) m) Q(q)');
    expect(st().ui.hidden).toEqual([]);
  });

  it('there is none beside a stage', () => {
    const before = st().snapshot;
    addSectionAt({ side: 'before', id: nodeId('P') });
    expect(st().snapshot).toBe(before);
    expect(useNaming.getState().id).toBeNull();
  });
});

describe('carried and let go', () => {
  it('a section or a card goes to its new place in one step, and stays picked', () => {
    putDown(nodeId('B'), there('before', nodeId('A')));
    expect(now()).toBe('P(B(b c) A m) Q(q)');
    expect(picked()).toEqual([[], nodeId('B')]);
    putDown(cardId('A'), there('in', nodeId('B')));
    expect(now()).toBe('P(B(b c A) m) Q(q)');
    expect(picked()).toEqual([[cardId('A')], nodeId('A')]);
    st().undo();
    expect(now()).toBe('P(B(b c) A m) Q(q)');
  });

  it('into another stage, one that nothing was ever put into as well', () => {
    putDown(nodeId('B'), there('in', nodeId('Q')));
    putDown(cardId('q'), there('in', emptyStage('evidence')));
    expect(now()).toBe('P(A m) Q(B(b c)) 实验证据与消融(q)');
  });

  it('a card of one’s own goes to another page, and in the argument after the card about it', () => {
    putDown(cardId('m'), onPage(5));
    expect(now()).toBe('P(A B(b m c)) Q(q)');
    expect((findBox(st(), cardId('m')) as FoldBox).payload.pages).toEqual([5, 5]);
    expect(picked()[0]).toEqual([cardId('m')]);
  });

  it.each<[string, string, Target]>([
    ['where it is', nodeId('b'), there('before', nodeId('c'))],
    ['into itself', nodeId('B'), there('in', nodeId('b'))],
    ['to what is gone', nodeId('b'), there('in', nodeId('gone'))],
    ['beside a stage', nodeId('b'), there('after', nodeId('P'))],
    ['a stage itself', nodeId('P'), there('in', nodeId('Q'))],
    ['a card of the paper to a page', cardId('A'), onPage(5)],
    ['a card of one’s own to its page', cardId('m'), onPage(9)],
    ['what is gone', 'gone', there('in', nodeId('Q'))],
  ])('%s: nothing', (_, id, target) => {
    const before = st().snapshot;
    expect(goesThere(id, target)).toBe(false);
    putDown(id, target);
    expect(st().snapshot).toBe(before);
    expect(st().canUndo()).toBe(false);
  });

  it('what does change something is known before', () => {
    expect(goesThere(nodeId('b'), there('after', nodeId('c')))).toBe(true);
    expect(goesThere('note', { to: 'card', cardId: cardId('A') })).toBe(true);
    expect(goesThere(figureId('Figure 1'), { to: 'card', cardId: cardId('A') })).toBe(true);
  });
});

describe('another name', () => {
  it('a section and the card that it is', () => {
    rename(nodeId('b'), '新名字');
    expect(now()).toBe('P(A B(新名字 c) m) Q(q)');
    rename(cardId('A'), '开头');
    expect(now()).toBe('P(开头 B(新名字 c) m) Q(q)');
  });

  it('a stage, also one that nothing was ever put into', () => {
    rename(nodeId('Q'), '主张');
    rename(emptyStage('limitations'), '没有验证的');
    expect(now()).toBe('P(A B(b c) m) 主张(q) 没有验证的∅');
  });

  it('the paper itself: the document is called so, and nothing is there to undo', async () => {
    useLibraryStore.setState({ nodes: [{ kind: 'document', id: 'ws_paper', title: '论文', updatedAt: '' }] });
    vi.mocked(api.renameWorkspace).mockResolvedValue({ workspace: { ...st().snapshot!.workspace, title: 'FlashAttention' } });
    rename(ROOT_ID, ' FlashAttention ');
    expect(st().snapshot!.workspace.title).toBe('FlashAttention');
    await useLibraryStore.getState().settled();
    expect(api.renameWorkspace).toHaveBeenCalledWith('ws_paper', 'FlashAttention');
    expect(st().canUndo()).toBe(false);
  });
});

describe('taken away', () => {
  it('a section with all in it, or only the level; a card', () => {
    remove(nodeId('B'), 'level');
    expect(now()).toBe('P(A b c m) Q(q)');
    st().undo();
    remove(nodeId('B'));
    expect(now()).toBe('P(A m) Q(q)');
    remove(cardId('m'));
    expect(now()).toBe('P(A) Q(q)');
    remove(cardId('q'));
    expect(now()).toBe('P(A) Q∅');
  });

  it('nothing is picked then, and what is not there any more is not looked at alone', () => {
    useSidebarUi.setState({ selectedTreeNodeId: nodeId('b') });
    st().setSelectedBoxIds([cardId('b')]);
    st().setBranch(nodeId('b'));
    remove(nodeId('B'));
    expect(picked()).toEqual([[], null]);
    expect(st().ui.branchId).toBeNull();
  });

  it('before that one is told what is in it, and how much of one’s own stays; a figure is the paper’s', () => {
    expect(whatIsIn(nodeId('B'))).toEqual({ sections: 2, cards: 2, written: 2 });
    expect(whatIsIn(nodeId('b'))).toEqual({ sections: 0, cards: 1, written: 1 });
    expect(whatIsIn('gone')).toEqual({ sections: 0, cards: 0, written: 0 });
    st().loadSnapshot(emptySnapshot(createWorkspace('空')));
    expect(whatIsIn(nodeId('B'))).toEqual({ sections: 0, cards: 0, written: 0 });
  });
});
