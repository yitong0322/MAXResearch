// The outline everything is drawn from, and where the window is: both are asked for all the time, so they are the same
// object as long as nothing about them has changed.
import { beforeEach, describe, expect, it } from 'vitest';
import { cardsOf } from '../../src/shared/outline';
import { isNarrowed, marksOnPage, outlineIn, paintedBoxesIn, shownOutlineIn } from '../../src/web/store/paper';
import { setSight, useSight } from '../../src/web/store/sight';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox } from '../../src/shared/factories';
import { allBut, cardId, highlight, makePaper, nodeId, onPage } from '../helpers/paper';

const store = () => useWorkspaceStore.getState();

describe('the outline', () => {
  beforeEach(() => {
    configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
    store().reset();
    store().loadSnapshot(
      makePaper({ tree: [{ title: 'A', pages: [1, 3] }, { title: 'B', pages: [4, 6] }], extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('B') })] }),
    );
  });
  const shown = () => cardsOf(shownOutlineIn(store())!).map((c) => c.box.payload.title);

  it('is none without a document', () => {
    store().reset();
    expect(outlineIn(store())).toBeNull();
    expect(shownOutlineIn(store())).toBeNull();
  });

  it('is made again when a card changes, not when one looks elsewhere', () => {
    const before = outlineIn(store());
    store().setView('nested');
    store().saveViewport('nested', { x: 1, y: 2, zoom: 1 });
    store().setSelectedBoxIds([cardId('A')]);
    expect(outlineIn(store())).toBe(before);
    store().updateBoxPayload<'fold'>(cardId('A'), { title: 'A 改过' });
    expect(outlineIn(store())).not.toBe(before);
  });

  it('is made again when words are highlighted, or a figure is said to show only an assumption', () => {
    const before = outlineIn(store());
    const mark = highlight('ws_paper', 'mark', onPage(5, 'x'), 'red');
    store().addBox(mark);
    const marked = outlineIn(store())!;
    expect(marked).not.toBe(before);
    expect(cardsOf(marked).find((c) => c.box.id === cardId('B'))!.highlights).toEqual([mark]);
    store().addEdge({ id: 'e', workspaceId: 'ws_paper', sourceBoxId: 'note', targetBoxId: cardId('A'), relationType: 'unverified_assumption', label: null });
    expect(cardsOf(outlineIn(store())!).find((c) => c.box.id === cardId('A'))!.unproven).toBe(true);
  });

  it('all of it is shown, or one branch, or only cards with certain marks', () => {
    expect(isNarrowed(store())).toBe(false);
    expect(shown()).toEqual(['A', 'B']);
    store().setBranch(nodeId('A'));
    expect(isNarrowed(store())).toBe(true);
    expect(shown()).toEqual(['A']);
    store().setHidden(allBut('note'));
    expect(shown()).toEqual([]);
    store().setBranch(null);
    expect(shown()).toEqual(['B']);
    expect(shownOutlineIn(store())).toBe(shownOutlineIn(store()));
  });
});

describe('what is marked on a page', () => {
  it('is the very same list until something about it changes: a page that shows it is not drawn again', () => {
    configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
    store().reset();
    store().loadSnapshot(
      makePaper({
        tree: [{ title: 'A', pages: [1, 3] }],
        extras: (ws) => [
          highlight(ws, 'one', onPage(2, 'first')), highlight(ws, 'two', onPage(3, 'second')),
          createBox({ type: 'note', workspaceId: ws, id: 'note', payload: { markdownContent: '批注', colorTheme: 'red', quote: onPage(2, 'third') } }),
          createBox({ type: 'qa', workspaceId: ws, id: 'qa', payload: { quote: { text: 'in an answer', boxId: 'x', ranges: [] } } }),
        ],
      }),
    );
    const marks = (page: number) => marksOnPage(store(), 'src', page);
    const [second, third] = [marks(2), marks(3)];
    expect([second, third, marks(1)].map((m) => m.map((one) => [one.id, one.color]))).toEqual([[['one', 'yellow'], ['note', 'red']], [['two', 'yellow']], []]);
    store().updateBoxPayload<'fold'>(cardId('A'), { title: 'A 改过' });
    store().updateBoxPayload<'highlight'>('two', { color: 'green' });
    expect(marks(2)).toBe(second);
    expect(marks(3)).not.toBe(third);
    expect(marks(1)).toBe(marks(4));
    expect(marksOnPage(store(), 'another', 2)).toEqual([]);

    // a kind or a meaning the filter hides is not painted, and comes back with it; a card it leaves out keeps its paint
    const ids = () => marks(2).map((m) => m.id);
    store().setHidden(['annotation']);
    expect(ids()).toEqual(['one']);
    store().setHidden(['critique']);
    expect(ids()).toEqual(['one']);
    store().setHidden(['claim']);
    expect(ids()).toEqual(['note']);
    expect(paintedBoxesIn(store())!.some((b) => b.id === 'one')).toBe(false);
    store().setHidden(['unmarked', 'unproven']);
    expect(ids()).toEqual(['one', 'note']);
    expect(paintedBoxesIn(store())).toBe(store().snapshot!.boxes);
    store().setHidden([]);
    expect(ids()).toEqual(['one', 'note']);
  });
});

describe('where the window is', () => {
  it('is said again only when it is another page or section', () => {
    setSight({ page: { sourceId: 'src', page: 1 }, sectionId: 'a' });
    const before = useSight.getState();
    setSight({ page: { sourceId: 'src', page: 1 }, sectionId: 'a' });
    expect(useSight.getState()).toBe(before);
    setSight({ page: { sourceId: 'src', page: 1 }, sectionId: 'b' });
    expect(useSight.getState().page).toBe(before.page);
    setSight({ page: { sourceId: 'src', page: 2 }, sectionId: 'b' });
    expect(useSight.getState()).toEqual({ page: { sourceId: 'src', page: 2 }, sectionId: 'b' });
  });
});
