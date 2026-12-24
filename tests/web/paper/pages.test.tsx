// What one makes for a page of the file: from the plus on the page, with a double click beside it, with a key; and how it
// is carried to another page or onto a card.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox } from '../../../src/shared/factories';
import type { ExtraBox } from '../../../src/shared/types';
import { useSight } from '../../../src/web/store/sight';
import { findBox } from '../../../src/web/store/workspaceStore';
import { onScreen, openPaper, piece, settled, store, viewport } from '../../helpers/canvas';
import { cardId, makePaper, nodeId, shape } from '../../helpers/paper';

const at = (page: number, y = 0) => ({ sourceId: 'src', page, y });
const paper = (more: Partial<Parameters<typeof makePaper>[0]> = {}) =>
  makePaper({
    pageCount: 8,
    tree: [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }],
    extras: (ws) => [
      createBox({ type: 'note', workspaceId: ws, id: 'note', page: at(3), payload: { markdownContent: '## 为什么是 M\n\n因为……' } }),
      createBox({ type: 'interactive', workspaceId: ws, id: 'demo', page: at(3, 0.6), payload: { title: '拖动尺度' } }),
      createBox({ type: 'note', workspaceId: ws, id: 'of A', homeId: cardId('A'), payload: { markdownContent: '读过' } }),
    ],
    ...more,
  });
const page = (n: number) => `page:src:${n}`;
const pane = () => document.querySelector<HTMLElement>('.react-flow__pane')!;
const canvas = () => screen.getByTestId('maxresearch-canvas');
const last = () => store().snapshot!.boxes.at(-1) as ExtraBox;
const box = (id: string) => findBox(store(), id) as ExtraBox;
const block = (id: string) => document.querySelector<HTMLElement>(`[data-box-id="${id}"]`)!;
const goTo = async (n: number) => {
  act(() => store().goTo({ kind: 'page', sourceId: 'src', page: n }));
  await settled();
};

afterEach(() => vi.useRealTimers());

it('a page that is still being drawn is blank paper, in the dark theme too: it does not flash when the page comes', async () => {
  await openPaper(paper());
  const waiting = screen.getAllByText('正在加载原文…')[0];
  expect(waiting.style.background).toBe('var(--mx-paper)');
  expect(waiting.parentElement!.style.background).toBe('var(--mx-paper)');
});

describe('something new for a page', () => {
  const make = (n: number, what: string) => fireEvent.click(within(screen.getByRole('group', { name: `给第 ${n} 页新建` })).getByRole('button', { name: what }));
  const title = () => screen.getByRole('textbox', { name: '这张卡的标题' });

  it('a note from the plus on the page: it stands beside that page, open for writing', async () => {
    await openPaper(paper());
    make(2, '笔记');
    await settled();
    expect(last()).toMatchObject({ type: 'note', homeId: null, page: at(2) });
    const [two, note] = [onScreen(page(2)), onScreen(last().id)];
    expect([note.left > two.right, Math.round(note.top - two.top)]).toEqual([true, 0]);
    expect(screen.getByRole('textbox', { name: '编辑笔记' })).toHaveFocus();
  });

  it('comes beside the plus, so that one sees the page meanwhile: above the cards, under what was made there before', async () => {
    await openPaper(paper());
    make(1, '追问');
    await settled();
    expect(last()).toMatchObject({ type: 'qa', page: at(1) });
    expect(Math.round(onScreen(last().id).top - onScreen(page(1)).top)).toBe(0);
    expect(onScreen(cardId('A')).top).toBeGreaterThan(onScreen(last().id).bottom);
    expect(screen.getByRole('textbox', { name: '追问内容' })).toHaveAttribute('placeholder', '就第 1 页提个问题吧');
    await goTo(3); // a page has its plus when one is near it
    make(3, '互动演示');
    await settled();
    expect(last()).toMatchObject({ type: 'interactive', page: { page: 3 } });
    expect(onScreen(last().id).top).toBeGreaterThan(onScreen('note').bottom);
    expect(onScreen(last().id).bottom).toBeLessThan(onScreen('demo').top);
  });

  it('a card of one\'s own stands beside the page, and in the argument after what speaks about the pages before it', async () => {
    await openPaper(makePaper({ pageCount: 8, tree: [{ title: 'P', kids: [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }] }] }));
    await goTo(3);
    make(3, '卡片');
    await settled();
    expect(shape(store().snapshot!)).toBe('P(A 新卡片 B)');
    const [id] = store().ui.selectedBoxIds;
    expect(findBox(store(), id, 'fold')!.payload.pages).toEqual([3, 3]);
    const [three, card] = [onScreen(page(3)), onScreen(id)];
    expect([card.left > three.right, Math.round(card.top - three.top)]).toEqual([true, 0]);
    expect(title()).toHaveFocus();
    fireEvent.change(title(), { target: { value: '结构张量' } });
    fireEvent.keyDown(title(), { key: 'Enter', metaKey: true });
    expect(shape(store().snapshot!)).toBe('P(A 结构张量 B)');
    await goTo(4);
    make(4, '卡片'); // where the paper has cards, it stands above them
    await settled();
    expect(shape(store().snapshot!)).toBe('P(A 结构张量 B 新卡片)');
    const own = onScreen(store().ui.selectedBoxIds[0]);
    expect(Math.round(own.top - onScreen(page(4)).top)).toBe(0);
    expect(onScreen(cardId('B')).top).toBeGreaterThan(own.bottom);
  });

  it('where nothing speaks about the paper yet it stands beside its page, outside the argument until one puts it there', async () => {
    await openPaper(makePaper({ pageCount: 8, tree: [] }));
    make(1, '卡片');
    await settled();
    expect(shape(store().snapshot!)).toBe('~新卡片');
    const [id] = store().ui.selectedBoxIds;
    expect(onScreen(id).left).toBeGreaterThan(onScreen(page(1)).right);
    expect(title()).toHaveFocus();
  });

  it('the plus opens with the keyboard as well, and Escape closes it', async () => {
    await openPaper(paper());
    const plus = screen.getByRole('button', { name: '给第 2 页新建' });
    fireEvent.click(plus);
    expect(plus).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('group', { name: '给第 2 页新建' })).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(plus).toHaveAttribute('aria-expanded', 'false');
    expect(plus).toHaveFocus();
  });

  it('a double click beside a page writes a note at that height', async () => {
    await openPaper(paper());
    await goTo(6);
    const six = onScreen(page(6));
    fireEvent.doubleClick(pane(), { clientX: six.right + 120, clientY: six.top + (six.bottom - six.top) / 4 });
    await settled();
    expect(last()).toMatchObject({ type: 'note', page: { sourceId: 'src', page: 6, y: expect.closeTo(0.25, 2) } });
    expect(screen.getByRole('textbox', { name: '编辑笔记' })).toHaveFocus();
  });

  it('N writes one for the page one is reading, beside where one is on it; not while one types, and not in the folded file', async () => {
    await openPaper(paper());
    await goTo(6);
    fireEvent.wheel(pane(), { deltaY: -300 }); // the middle of the window is in the upper half of the page now
    await act(() => new Promise<void>((r) => setTimeout(r, 200)));
    const before = viewport();
    const six = onScreen(page(6));
    fireEvent.keyDown(document.body, { key: 'n' });
    await settled();
    expect(last()).toMatchObject({ type: 'note', page: { page: 6 } });
    expect(onScreen(last().id).top).toBeCloseTo(920 / 2, 0);
    expect(onScreen(last().id).left).toBeGreaterThan(six.right);
    expect(viewport()).toEqual(before);
    const count = store().snapshot!.boxes.length;
    fireEvent.keyDown(screen.getByRole('textbox', { name: '编辑笔记' }), { key: 'n' });
    act(() => store().setLevel('topic'));
    await settled();
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(store().snapshot!.boxes).toHaveLength(count);
  });

  it('in the other views N writes a note for the card that is picked', async () => {
    await openPaper(paper(), 'nested');
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(store().snapshot!.boxes).toHaveLength(5);
    act(() => store().setSelectedBoxIds([cardId('B')]));
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(last()).toMatchObject({ type: 'note', homeId: cardId('B') });
  });

  it('in a file without pages it is for the words of a card: from their plus, beside them, or where one reads', async () => {
    await openPaper(makePaper({ kind: 'arxiv', pageCount: null, tree: [{ title: 'P', kids: [{ title: 'A', text: ['一段'] }, { title: 'B', text: ['又一段'] }] }] }));
    fireEvent.click(within(screen.getByRole('group', { name: '给「A」新建' })).getByRole('button', { name: '卡片' }));
    await settled();
    expect(shape(store().snapshot!)).toBe('P(A 新卡片 B)');
    expect(title()).toHaveFocus();
    fireEvent.click(within(screen.getByRole('group', { name: '给「B」新建' })).getByRole('button', { name: '笔记' }));
    await settled();
    expect(last()).toMatchObject({ type: 'note', homeId: cardId('B'), page: null });
    const words = onScreen(`text:${cardId('A')}`);
    fireEvent.doubleClick(pane(), { clientX: words.right + 400, clientY: words.top + 10 });
    await settled();
    expect(last()).toMatchObject({ type: 'note', homeId: cardId('A'), page: null });
    act(() => {
      store().setSelectedBoxIds([]);
      useSight.setState({ page: null, sectionId: nodeId('B') });
    });
    fireEvent.keyDown(document.body, { key: 'N', shiftKey: true });
    expect(store().snapshot!.boxes.filter((b) => b.type === 'note' && b.homeId === cardId('B'))).toHaveLength(2);
  });
});

describe('the page something was made for', () => {
  it('is written on it among the boxes, and leads back to that page', async () => {
    await openPaper(paper(), 'nested');
    expect(within(block('of A')).queryByRole('button', { name: /^回到第/ })).toBeNull();
    fireEvent.click(within(piece('demo')!).getByRole('button', { name: '回到第 3 页' }));
    expect(store().ui.openBoxId).toBeNull();
    expect(store().snapshot!.workspace.view).toBe('read');
    expect(store().ui.goTo).toMatchObject({ kind: 'page', sourceId: 'src', page: 3 });
  });

  it('is not repeated beside the page itself', async () => {
    await openPaper(paper());
    expect(screen.queryByRole('button', { name: /^回到第/ })).toBeNull();
  });
});

describe('carried to another place', () => {
  const down = (el: Element, clientX: number, clientY: number) => fireEvent.pointerDown(el, { clientX, clientY, button: 0, isPrimary: true });
  const move = (clientX: number, clientY: number) => fireEvent.pointerMove(window, { clientX, clientY, buttons: 1, isPrimary: true });
  const up = (clientX: number, clientY: number) => fireEvent.pointerUp(window, { clientX, clientY, button: 0, isPrimary: true });
  const take = (id: string, el: Element = block(id)) => {
    const from = onScreen(id);
    down(el, from.left + 30, from.top + 12);
    return from;
  };

  it('to the side of another page: there it belongs from now on, at that height', async () => {
    await openPaper(paper());
    await goTo(3);
    take('note');
    const four = onScreen(page(4));
    move(four.left + 40, four.top + 200);
    expect(canvas()).toHaveAttribute('data-carrying', 'true');
    expect(piece('note')!.className).toContain('mx-carried');
    expect(piece('demo')!.className).not.toContain('mx-carried');
    expect(document.querySelector('.mx-carry-name')).toHaveTextContent('为什么是 M');
    up(four.left + 40, four.top + 200);
    await settled();
    expect(box('note')).toMatchObject({ homeId: null, page: { page: 4 } });
    expect(store().ui.selectedBoxIds).toEqual(['note']);
    expect(canvas()).not.toHaveAttribute('data-carrying');
    expect(document.querySelector('.mx-carry-name')).toBeNull();
    act(() => store().undo());
    expect(box('note').page).toEqual(at(3));
  });

  it('onto a card: it is the card\'s from now on', async () => {
    await openPaper(paper());
    await goTo(3);
    take('note');
    const b = onScreen(cardId('B'));
    move(b.left + 40, b.top + 40);
    expect(document.querySelector('.mx-into')).not.toBeNull();
    up(b.left + 40, b.top + 40);
    expect(box('note')).toMatchObject({ homeId: cardId('B'), page: null });
  });

  it('a card of one\'s own goes to another page, and to the place of that page in the argument', async () => {
    await openPaper(makePaper({ pageCount: 8, tree: [{ title: 'P', kids: [{ title: 'mine', mine: [1, 1] }, { title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }] }] }));
    take(cardId('mine'));
    const two = onScreen(page(2));
    move(two.right + 100, two.top + 40);
    expect(document.querySelector('.mx-into')).toHaveAttribute('data-kind', 'page');
    up(two.right + 100, two.top + 40);
    await settled();
    expect(findBox(store(), cardId('mine'), 'fold')!.payload.pages).toEqual([2, 2]);
    expect(shape(store().snapshot!)).toBe('P(A mine B)');
    expect(Math.round(onScreen(cardId('mine')).top - onScreen(page(2)).top)).toBe(0);
  });

  it('what it was let go on stays where it is, whatever happens above it', async () => {
    await openPaper(paper({ extras: (ws) => ['w', 'x', 'y', 'z'].map((id) => createBox({ type: 'note', workspaceId: ws, id, page: at(3), payload: { markdownContent: id } })) }));
    await goTo(3);
    fireEvent.wheel(pane(), { deltaY: 500 }); // so that there is room under the card
    await settled();
    const [b, three] = [onScreen(cardId('B')), onScreen(page(3))];
    take('z');
    move(b.left + 40, b.top + 40);
    up(b.left + 40, b.top + 40);
    await settled();
    expect(onScreen(page(3)).top).toBeGreaterThan(three.top + 50); // nothing holds page 4 down any more
    expect(onScreen(cardId('B')).top).toBeCloseTo(b.top, 0);
  });

  it('it is there at once, and the rest goes out of its way', async () => {
    const moved = new Map<string, Keyframe>();
    Element.prototype.animate = function (this: Element, frames: Keyframe[]) {
      moved.set((this.parentElement as HTMLElement).dataset.id!, frames[0]);
      return {} as Animation;
    } as typeof Element.prototype.animate;
    onTestFinished(() => void delete (Element.prototype as { animate?: unknown }).animate);
    await openPaper(paper());
    await goTo(3);
    await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    moved.clear();
    const three = onScreen(page(3));
    take('demo');
    move(three.right + 60, three.top - 5);
    up(three.right + 60, three.top - 5);
    await settled();
    await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    expect(onScreen('demo').top).toBeCloseTo(three.top, 0);
    expect(onScreen('note').top).toBeGreaterThan(onScreen('demo').bottom);
    expect(moved.get('demo')).toEqual({ transform: 'translate(0px, 0px)', opacity: 0 });
    expect(moved.get('note')!.transform).toMatch(/^translate\(0px, -\d/); // from where it stood
    expect(moved.get('note')).not.toHaveProperty('opacity');
  });

  it('the window goes after it when it lands where one cannot see it', async () => {
    const many = (ws: string) => [...Array(7).keys()].map((i) => createBox({ type: 'note', workspaceId: ws, id: `b${i}`, homeId: cardId('B'), payload: { markdownContent: `${i}` } }));
    await openPaper(paper({ extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', page: at(3), payload: { markdownContent: '笔记' } }), ...many(ws)] }));
    await goTo(3);
    const b = onScreen(cardId('B'));
    expect(onScreen('b6').top).toBeGreaterThan(920);
    take('note');
    move(b.left + 40, b.top + 40);
    up(b.left + 40, b.top + 40);
    await settled();
    expect(onScreen('note').top).toBeGreaterThan(onScreen('b6').top);
    expect(onScreen('note').bottom).toBeLessThan(920);
  });

  it('nor is it seen where the buttons at the foot of the window are', async () => {
    const some = (n: number) => (ws: string) => [...Array(n).keys()].map((i) => createBox({ type: 'note', workspaceId: ws, id: `b${i}`, homeId: cardId('B'), payload: { markdownContent: `${i}` } }));
    const note = (ws: string) => createBox({ type: 'note', workspaceId: ws, id: 'note', page: at(3), payload: { markdownContent: '笔记' } });
    const { unmount } = await openPaper(paper({ extras: (ws) => [note(ws), ...some(7)(ws)] }));
    await goTo(3);
    // with so many of them the next one would stand behind those
    const n = [...Array(7).keys()].findIndex((i) => onScreen(`b${i}`).top > 920 - 100);
    expect(onScreen(`b${n}`).top).toBeLessThan(920);
    unmount();
    await openPaper(paper({ extras: (ws) => [note(ws), ...some(n)(ws)] }));
    await goTo(3);
    const b = onScreen(cardId('B'));
    take('note');
    move(b.left + 40, b.top + 40);
    up(b.left + 40, b.top + 40);
    await settled();
    expect(onScreen('note').bottom).toBeCloseTo(920 - 100, 0); // no further than it takes
    expect(onScreen(cardId('B')).top).toBeGreaterThan(84); // so what it was let go on is still there as well
  });

  it('Escape puts it back, and so does letting it go where nothing changes', async () => {
    await openPaper(paper());
    await goTo(3);
    const before = store().snapshot;
    const from = take('note');
    move(from.left + 30, from.top + 600);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(canvas()).not.toHaveAttribute('data-carrying');
    up(from.left + 30, from.top + 600);
    expect(store().snapshot).toBe(before);
    await goTo(1);
    const a = onScreen(cardId('A'));
    take('of A');
    move(a.left + 10, a.top + 10);
    up(a.left + 10, a.top + 10);
    expect(store().snapshot!.boxes).toEqual(before!.boxes);
  });

  it('a press that hardly moves is a click; one that carried something is not', async () => {
    await openPaper(paper());
    await goTo(3);
    const tile = block('demo');
    const from = take('demo', tile);
    move(from.left + 32, from.top + 13);
    up(from.left + 32, from.top + 13);
    fireEvent.click(tile);
    expect(store().ui.openBoxId).toBe('demo');
    act(() => store().openBox(null));
    take('demo', tile);
    move(from.left + 32, from.top - 200);
    up(from.left + 32, from.top - 200);
    fireEvent.click(tile); // the browser sends it right after
    expect(store().ui.openBoxId).toBeNull();
    await act(() => new Promise<void>((r) => setTimeout(r, 5)));
    fireEvent.click(tile);
    expect(store().ui.openBoxId).toBe('demo');
  });

  it('not by what has a use of its own for the pointer, nor what the paper says', async () => {
    await openPaper(paper());
    await goTo(3);
    act(() => store().setSelectedBoxIds(['note']));
    const words = block('note').querySelector('[data-note-content]')!;
    const from = take('note', words); // its words can be selected while it is picked
    move(from.left + 30, from.top + 300);
    expect(canvas()).not.toHaveAttribute('data-carrying');
    up(from.left + 30, from.top + 300);
    await goTo(1);
    const a = take(cardId('A'));
    move(a.left + 30, a.top + 300);
    expect(canvas()).not.toHaveAttribute('data-carrying');
    up(a.left + 30, a.top + 300);
  });
});
