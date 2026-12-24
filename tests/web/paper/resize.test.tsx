// A card made wider or narrower by its corner in 嵌套框: the others make room, the box around it grows,
// a double click on the corner makes it as wide as cards are again; each is one step to undo.
import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import type { FoldBox, PaperView } from '../../../src/shared/types';
import { findBox } from '../../../src/web/store/workspaceStore';
import { CARD_MAX, LEAF_WIDTH } from '../../../src/web/views/nestedLayout';
import { openPaper, piece, settled, store, viewport } from '../../helpers/canvas';
import { cardId, makePaper } from '../../helpers/paper';

const lecture = () =>
  makePaper({
    tree: [
      { title: 'Harris', kids: [{ title: '窗口平移', pages: [1, 2] }, { title: '结构张量', pages: [3, 5] }, { title: '角点响应', pages: [6, 6] }, { title: '非极大值', pages: [7, 7] }] },
      { title: 'SIFT', kids: [{ title: '尺度空间', pages: [8, 8] }, { title: '全景拼接', pages: [9, 9] }] },
    ],
  });
const ID = cardId('结构张量');
const width = () => (findBox(store(), ID) as FoldBox).payload.width;
const grip = (title = '结构张量') => screen.getByRole('article', { name: title }).parentElement!.querySelector<HTMLElement>('.mx-grip');
const drawnWidth = (id = ID) => parseFloat(piece(id)!.style.width);
const at = (id: string) => ((el) => [parseFloat(el.style.transform.split('(')[1]), parseFloat(el.style.transform.split(',')[1])])(piece(id)!);
const frame = () => new Promise((done) => requestAnimationFrame(done));

/** Drags the corner of the card by so many pixels on the screen; lets go unless told not to. */
async function drag(dx: number, { letGo = true } = {}) {
  fireEvent.pointerDown(grip()!, { button: 0, isPrimary: true, clientX: 400, clientY: 300, pointerId: 1 });
  fireEvent.pointerMove(window, { clientX: 400 + dx / 2, clientY: 300, pointerId: 1, buttons: 1 });
  fireEvent.pointerMove(window, { clientX: 400 + dx, clientY: 310, pointerId: 1, buttons: 1 });
  await act(frame);
  await settled();
  if (letGo) {
    fireEvent.pointerUp(window, { clientX: 400 + dx, clientY: 310, pointerId: 1 });
    await settled();
  }
}

describe('the corner of a card', () => {
  it.each<PaperView>(['read', 'tree'])('is only in 嵌套框, not in %s', async (view) => {
    await openPaper(lecture(), view);
    expect(document.querySelector('.mx-grip')).toBeNull();
  });

  it('in 嵌套框 every card has one, which says what it does when the pointer is on it', async () => {
    await openPaper(lecture(), 'nested');
    expect(grip()).not.toBeNull();
    expect(grip()!.title).toBe('拖动改变大小，双击恢复');
    expect(grip()!.classList).toContain('nodrag');
    expect(grip()!.classList).toContain('nopan');
  });

  it('dragged, the card is drawn wider as it goes, and the width is kept when it is let go: one step to undo', async () => {
    await openPaper(lecture(), 'nested');
    const { zoom } = viewport();
    const steps = store().past.length;
    await drag(120, { letGo: false });
    const live = drawnWidth();
    expect(live).toBe(Math.round(LEAF_WIDTH + 120 / zoom));
    expect(width()).toBeUndefined(); // nothing is kept till it is let go
    fireEvent.pointerUp(window, { clientX: 520, clientY: 310, pointerId: 1 });
    await settled();
    expect(width()).toBe(live);
    expect(drawnWidth()).toBe(live);
    expect(store().past.length).toBe(steps + 1);
    act(() => store().undo());
    await settled();
    expect(width()).toBeUndefined();
    expect(drawnWidth()).toBe(LEAF_WIDTH);
    act(() => store().redo());
    await settled();
    expect(width()).toBe(live);
  });

  it('the cards beside it make room and the box around it grows; a double click on the corner puts everything back', async () => {
    await openPaper(lecture(), 'nested');
    const ids = ['窗口平移', '结构张量', '角点响应', '非极大值', '尺度空间', '全景拼接'].map(cardId);
    const before = new Map(ids.map((id) => [id, at(id)]));
    const box = drawnWidth('frame:node Harris');
    await drag(300 * viewport().zoom);
    expect(width()).toBe(LEAF_WIDTH + 300);
    const moved = ids.filter((id) => at(id).join() !== before.get(id)!.join());
    expect(moved.length).toBeGreaterThan(0);
    expect(drawnWidth('frame:node Harris')).toBeGreaterThanOrEqual(LEAF_WIDTH + 300 + 32);
    expect(drawnWidth('frame:node Harris')).not.toBe(box);
    const steps = store().past.length;
    fireEvent.doubleClick(grip()!);
    await settled();
    expect(width()).toBeUndefined();
    expect('width' in (findBox(store(), ID) as FoldBox).payload).toBe(false);
    expect(store().past.length).toBe(steps + 1);
    expect(ids.map((id) => at(id).join())).toEqual(ids.map((id) => before.get(id)!.join()));
    expect(drawnWidth('frame:node Harris')).toBe(box);
  });

  it('it goes no wider than three cards, and dragged back to as wide as cards are nothing is kept', async () => {
    await openPaper(lecture(), 'nested');
    await drag(5000);
    expect(width()).toBe(CARD_MAX);
    fireEvent.doubleClick(grip()!);
    await settled();
    await drag(0);
    expect(width()).toBeUndefined();
  });

  it('pressing it neither picks the card nor carries it', async () => {
    await openPaper(lecture(), 'nested');
    await drag(80);
    expect(store().ui.selectedBoxIds).not.toContain(ID);
    expect(document.querySelector('.mx-carried')).toBeNull();
  });
});
