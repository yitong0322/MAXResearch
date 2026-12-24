// 嵌套框, changed by hand: cards and boxes of one's own in any box, carried from one into another, named and taken away.
// It is the argument that changes, so the tree and the file change with it. The five stages stay where they are.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox, createWorkspace, emptySnapshot } from '../../../src/shared/factories';
import type { Where } from '../../../src/shared/framework';
import { putDown } from '../../../src/web/components/shared/frameworkActions';
import { useSidebarUi } from '../../../src/web/store/sidebarUi';
import { useCardEditing, useNaming } from '../../../src/web/store/writing';
import { carryTo, letGo, onScreen, openPaper, piece, pieceIds, settled, store, take } from '../../helpers/canvas';
import { cardId, emptyStage, figureId, makePaper, nodeId, shape, type Section } from '../../helpers/paper';

const leaf = (title: string, page: number): Section => ({ title, pages: [page, page] });
/** Two stages that the paper says something about; there is nothing in the other three. */
const paper = () =>
  makePaper({
    pageCount: 12,
    tree: [
      { title: 'P', kids: [{ title: 'A', pages: [1, 1], kids: [leaf('a', 2), leaf('b', 3)] }, leaf('B', 5), { title: 'C', kids: [leaf('c', 7), { title: 'D', kids: [leaf('d', 9)] }] }, { title: 'E' }] },
      { title: 'Q', kids: [leaf('q', 11)] },
    ],
    extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'of a', homeId: cardId('a') })],
  });
const START = 'P(A[A](a b) B C(c D(d)) E∅) Q(q)';
const now = () => shape(store().snapshot!);
const frame = (t: string) => `frame:${nodeId(t)}`;
const label = (t: string) => `label:${nodeId(t)}`;
const nameOn = (t: string) => piece(frame(t))!.querySelector<HTMLElement>('.mx-frame-name')!;
const make = async (t: string, what: string) => {
  fireEvent.click(within(screen.getByRole('group', { name: `给「${t}」新建` })).getByRole('button', { name: what }));
  await settled();
};
const tools = () => screen.queryByRole('toolbar', { name: '这一节' });
const offered = () => within(tools()!).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
const use = async (name: string) => {
  fireEvent.click(within(tools()!).getByRole('button', { name }));
  await settled();
};
const pane = () => document.querySelector<HTMLElement>('.react-flow__pane')!;
const twice = async (x: number, y: number) => {
  fireEvent.doubleClick(pane(), { clientX: x, clientY: y });
  await settled();
};
const title = () => screen.getByRole('textbox', { name: '这张卡的标题' });
const field = () => screen.getByRole('textbox', { name: '名称' });

beforeEach(() => {
  useCardEditing.setState({ id: null });
  useNaming.setState({ id: null });
});

describe('carried into another box', () => {
  it('a card belongs there, and the other views have it there too', async () => {
    await openPaper(paper(), 'nested');
    const b = onScreen(cardId('b'));
    take(cardId('B'));
    carryTo(b.right - 20, b.top + 40);
    expect(document.querySelector('.mx-into')).toHaveAttribute('data-kind', 'frame');
    expect(document.querySelector('.mx-comes')).not.toBeNull();
    await letGo(b.right - 20, b.top + 40);
    expect(now()).toBe('P(A[A](a b B) C(c D(d)) E∅) Q(q)');
    expect(store().ui.selectedBoxIds).toEqual([cardId('B')]);
    const [box, card] = [onScreen(frame('A')), onScreen(cardId('B'))];
    expect(card.left > box.left && card.right < box.right && card.top > box.top && card.bottom < box.bottom).toBe(true);
    act(() => store().setView('tree'));
    await settled();
    expect(onScreen(label('B')).left).toBeCloseTo(onScreen(label('b')).left, 0);
    act(() => store().undo());
    expect(now()).toBe(START);
  });

  it('a box goes along with all that is in it', async () => {
    await openPaper(paper(), 'nested');
    const [P, A] = [onScreen(frame('P')), onScreen(frame('A'))];
    const above = (P.top + A.top) / 2;
    take(frame('C'), nameOn('C'));
    carryTo(A.left + 40, above);
    expect(document.querySelector('.mx-carry-name')).toHaveTextContent('C');
    expect([frame('C'), cardId('c'), frame('D'), cardId('d'), cardId('a')].map((id) => piece(id)!.className.includes('mx-carried'))).toEqual([true, true, true, true, false]);
    await letGo(A.left + 40, above);
    expect(now()).toBe('P(C(c D(d)) A[A](a b) B E∅) Q(q)');
    expect(useSidebarUi.getState().selectedTreeNodeId).toBe(nodeId('C'));
  });

  it('where it would change nothing, nothing shows that it would', async () => {
    await openPaper(paper(), 'nested');
    const before = store().snapshot;
    const [a, b] = [onScreen(cardId('a')), onScreen(cardId('b'))];
    take(cardId('a'));
    carryTo(b.left + 10, b.top + 40); // it stands right before this one
    expect(document.querySelector('.mx-into, .mx-comes')).toBeNull();
    await letGo(b.left + 10, b.top + 40);
    take(cardId('a'));
    await letGo(a.left + 60, a.top + 60);
    expect(store().snapshot).toBe(before);
  });

  it('into an empty section, and into a stage the paper says nothing about', async () => {
    await openPaper(paper(), 'nested');
    const put = async (id: string, into: string) => {
      const at = onScreen(into);
      take(id);
      carryTo(at.left + 40, (at.top + at.bottom) / 2);
      expect(document.querySelector('.mx-into')).toHaveAttribute('data-kind', 'label');
      await letGo(at.left + 40, (at.top + at.bottom) / 2);
    };
    await put(cardId('B'), label('E'));
    expect(now()).toBe('P(A[A](a b) C(c D(d)) E(B)) Q(q)');
    await put(cardId('a'), `label:${emptyStage('method')}`);
    expect(now()).toBe('P(A[A](b) C(c D(d)) E(B)) Q(q) 方法架构与推导(a)');
    expect(piece(`frame:${emptyStage('method')}`)).not.toBeNull();
  });

  it('a stage stays where it is, and beside the stages there is no place', async () => {
    await openPaper(paper(), 'nested');
    const before = store().snapshot;
    const [P, q] = [onScreen(frame('P')), onScreen(cardId('q'))];
    take(frame('P'), nameOn('P'));
    carryTo(q.left + 40, q.top + 40);
    expect(document.querySelector('.mx-carry-name, .mx-carried')).toBeNull();
    await letGo(q.left + 40, q.top + 40);
    take(cardId('B'));
    carryTo(P.left + 60, P.top - 12);
    expect(document.querySelector('.mx-carry-name')).toHaveTextContent('B');
    expect(document.querySelector('.mx-into, .mx-comes')).toBeNull();
    await letGo(P.left + 60, P.top - 12);
    expect(store().snapshot).toBe(before);
  });
});

describe('whatever one changes', () => {
  const cards = (name: string, n: number): Section[] => Array.from({ length: n }, (_, i) => leaf(`${name}${i + 1}`, 1));

  it('leaves the other boxes where they are, also with more or less text, and when one comes back from the tree', async () => {
    await openPaper(makePaper({ tree: [{ title: 'S', kids: [{ title: 'A', kids: cards('a', 1) }, { title: 'B', kids: cards('b', 2) }, { title: 'C', kids: cards('c', 4) }] }] }), 'nested');
    const boxes = () => ['A', 'B', 'C'].map((t) => [onScreen(frame(t)).left, onScreen(frame(t)).top, onScreen(frame(t)).right]);
    const was = boxes();
    expect(was[0][1]).toBe(was[2][1]); // all in one row
    await make('C', '卡片');
    expect(boxes()).toEqual(was);
    for (const change of [() => store().setLevel('topic'), () => store().setLevel('takeaway'), () => store().setView('tree'), () => store().setView('nested')]) {
      act(change);
      await settled();
    }
    expect(boxes()).toEqual(was);
  });

  it('what is undone or carried back stands as it did before, every card in its row', async () => {
    await openPaper(makePaper({ tree: [{ title: 'H', kids: [...cards('y', 1), { title: 'M', kids: cards('m', 4) }, ...cards('x', 2)] }, { title: 'S', kids: cards('s', 8) }] }), 'nested');
    const places = () => Object.fromEntries(pieceIds().map((id) => [id, onScreen(id)]));
    const put = async (t: string, where: Where) => {
      act(() => putDown(cardId(t), { to: 'framework', where }));
      await settled();
    };
    const was = places();
    await put('x1', { side: 'before', id: cardId('m2') });
    expect(now()).toBe('H(y1 M(m1 x1 m2 m3 m4) x2) S(s1 s2 s3 s4 s5 s6 s7 s8)');
    const moved = places();
    expect(moved[cardId('m3')]).not.toEqual(was[cardId('m3')]);
    act(() => store().undo());
    await settled();
    expect(places()).toEqual(was);
    act(() => store().redo());
    await settled();
    expect(places()).toEqual(moved);
    await put('x1', { side: 'before', id: cardId('x2') });
    expect(places()).toEqual(was);
  });
});

it('a card is there at once; what makes room for it slides, and only the lines that change come up anew', async () => {
  const went: string[] = [];
  Element.prototype.animate = function (this: HTMLElement) {
    went.push(this.dataset.line ?? this.parentElement!.dataset.id!);
    return {} as Animation;
  };
  onTestFinished(() => void delete (Element.prototype as { animate?: unknown }).animate);
  await openPaper(
    makePaper({
      tree: [{ title: 'P', kids: [{ title: 'A', kids: [leaf('a', 1), leaf('b', 2)] }, { title: 'C', kids: [leaf('c', 3), leaf('d', 4)] }] }],
      links: [['a', 'b', 'custom'], ['c', 'd', 'custom']],
    }),
    'nested',
  );
  const [first, second] = store().snapshot!.edges.map((e) => e.id);
  await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
  went.length = 0;
  act(() => putDown(cardId('d'), { to: 'framework', where: { side: 'before', id: cardId('c') } }));
  await settled();
  await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
  expect(went).toContain(second);
  expect(went).not.toContain(first);
  expect(went).toContain(cardId('c'));
});

describe('something new in a box', () => {
  it('a card from its plus: the cursor is in its title, and what one writes is the name of both', async () => {
    await openPaper(paper(), 'nested');
    await make('D', '卡片');
    expect(now()).toBe('P(A[A](a b) B C(c D(d 新卡片)) E∅) Q(q)');
    expect(title()).toHaveFocus();
    expect(title()).toHaveValue('新卡片');
    fireEvent.change(title(), { target: { value: 'Tiling' } });
    fireEvent.keyDown(title(), { key: 'Enter' });
    const sentence = screen.getByRole('textbox', { name: '这张卡的一句话' });
    expect(sentence).toHaveFocus();
    fireEvent.change(sentence, { target: { value: '分块放进 SRAM' } });
    fireEvent.keyDown(sentence, { key: 'Enter', metaKey: true });
    await settled();
    expect(now()).toBe('P(A[A](a b) B C(c D(d Tiling)) E∅) Q(q)');
    expect(screen.getByRole('article', { name: 'Tiling' })).toHaveTextContent('分块放进 SRAM');
  });

  it('a new card one gives up is not there any more; one that was there before stays as it was', async () => {
    await openPaper(paper(), 'nested');
    await make('D', '卡片');
    fireEvent.change(title(), { target: { value: '角' } });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await settled();
    expect(now()).toBe('P(A[A](a b) B C(c D(d)) E∅) Q(q)');
    expect(store().canUndo()).toBe(false);
    await make('D', '卡片');
    fireEvent.keyDown(title(), { key: 'Enter', metaKey: true });
    fireEvent.doubleClick(screen.getByRole('article', { name: '新卡片' }).querySelector('.mx-card-text')!);
    fireEvent.keyDown(title(), { key: 'Escape' });
    await settled();
    expect(now()).toBe('P(A[A](a b) B C(c D(d 新卡片)) E∅) Q(q)');
  });

  it('a box from its plus is open for its name; an empty one has its plus in the middle', async () => {
    await openPaper(paper(), 'nested');
    await make('A', '框');
    expect(field()).toHaveFocus();
    expect(field()).toHaveValue('新的一节');
    fireEvent.change(field(), { target: { value: '前提' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    await settled();
    expect(now()).toBe('P(A[A](a b 前提∅) B C(c D(d)) E∅) Q(q)');
    expect(screen.queryByRole('textbox', { name: '名称' })).toBeNull();
    await make('前提', '卡片');
    expect(now()).toBe('P(A[A](a b 前提(新卡片)) B C(c D(d)) E∅) Q(q)');
  });

  it('a stage the paper says nothing about is there to be filled', async () => {
    await openPaper(paper(), 'nested');
    const empty = `label:${emptyStage('limitations')}`;
    expect(piece(empty)!.querySelector('.mx-empty')).toHaveTextContent('局限性与边界');
    await make('局限性与边界', '卡片');
    expect(now()).toBe(`${START} 局限性与边界(新卡片)`);
    expect(piece(empty)).toBeNull();
    expect(title()).toHaveFocus();
  });

  it('a double click on free room in a box makes a card there; beside the stages there is no place for one', async () => {
    await openPaper(paper(), 'nested');
    const before = store().snapshot;
    const P = onScreen(frame('P'));
    await twice(P.left + 100, P.top - 12);
    expect(store().snapshot).toBe(before);
    const d = onScreen(cardId('d'));
    await twice(d.left + 150, d.top - 4); // beside the name of D, above its cards
    expect(now()).toBe('P(A[A](a b) B C(c D(新卡片 d)) E∅) Q(q)');
    expect(title()).toHaveFocus();
  });

  it('in a document without a paper there are no boxes yet, so nothing to put a card into', async () => {
    const empty = emptySnapshot(createWorkspace('空', 'ws_paper'));
    await openPaper(empty, 'nested');
    await twice(400, 300);
    expect(store().snapshot!.boxes).toEqual([]);
  });
});

describe('a box that is picked', () => {
  const pick = async (t: string) => {
    fireEvent.click(nameOn(t));
    await settled();
  };

  it('by its name: what one can do with it stands beside it', async () => {
    await openPaper(paper(), 'nested');
    act(() => store().setSelectedBoxIds([cardId('a')]));
    await pick('C');
    expect(piece(frame('C'))!.querySelector('.mx-frame')).toHaveAttribute('data-picked', 'true');
    expect(store().ui.selectedBoxIds).toEqual([]);
    expect(offered()).toEqual(['卡片', '框', '改名', '删除']);
    await use('卡片');
    expect(now()).toBe('P(A[A](a b) B C(c D(d) 新卡片) E∅) Q(q)');
    expect(tools()).toBeNull();
  });

  it('a stage can have another name, but it stays: neither the row nor a key takes it away', async () => {
    await openPaper(paper(), 'nested');
    await pick('P');
    expect(offered()).toEqual(['卡片', '框', '改名']);
    for (const key of ['Backspace', 'Delete']) fireEvent.keyDown(document.body, { key });
    expect(now()).toBe(START);
    fireEvent.doubleClick(nameOn('P'));
    fireEvent.change(field(), { target: { value: '研究问题' } });
    fireEvent.blur(field());
    await settled();
    expect(now()).toBe('研究问题(A[A](a b) B C(c D(d)) E∅) Q(q)');
  });

  it('at the edge: its row of buttons is whole in the window, also when one has just come there', async () => {
    const kids = Array.from({ length: 40 }, (_, i) => leaf(`k${i}`, 1)); // four in a row
    await openPaper(makePaper({ tree: [{ title: 'S', kids }] }), 'nested');
    const last = cardId('k39');
    expect(piece(last) === null || onScreen(last).top > 920).toBe(true);
    act(() => {
      store().setSelectedBoxIds([last]);
      store().goTo({ kind: 'box', id: last });
    });
    await settled();
    expect(onScreen(last).left).toBeGreaterThan(612);
    expect(screen.getByRole('toolbar', { name: '这张卡片' }).parentElement!.style.transform).toMatch(/^translate\(612px, /);
  });

  it('gets another name with a double click, F2 or the button; Escape leaves it as it was', async () => {
    await openPaper(paper(), 'nested');
    fireEvent.doubleClick(nameOn('C'));
    fireEvent.change(field(), { target: { value: '不要了' } });
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(now()).toBe(START);
    await pick('C');
    fireEvent.keyDown(document.body, { key: 'F2' });
    expect(tools()).toBeNull(); // not while one writes
    fireEvent.change(field(), { target: { value: '为什么慢' } });
    fireEvent.blur(field());
    await settled();
    expect(now()).toBe('P(A[A](a b) B 为什么慢(c D(d)) E∅) Q(q)');
    await use('改名');
    expect(field()).toHaveValue('为什么慢');
  });

  it('is taken away with what is in it, or alone: that is asked', async () => {
    await openPaper(paper(), 'nested');
    await pick('C');
    await use('删除');
    const choices = () => screen.getAllByRole('menuitem').map((i) => i.textContent);
    expect(choices()).toEqual(['只去掉这一层', '连里面的 2 张卡片一起删']);
    expect(now()).toBe(START);
    fireEvent.click(screen.getByRole('menuitem', { name: '只去掉这一层' }));
    await settled();
    expect(now()).toBe('P(A[A](a b) B c D(d) E∅) Q(q)');
    await pick('A');
    fireEvent.keyDown(document.body, { key: 'Backspace' });
    await settled();
    expect(choices()).toEqual(['只去掉这一层', '连里面的 3 张卡片一起删，我加的 1 条留下']);
    fireEvent.click(screen.getByRole('menuitem', { name: /^连里面的/ }));
    await settled();
    expect(now()).toBe('P(B c D(d) E∅) Q(q)');
    expect(piece('of a')).not.toBeNull();
    expect(tools()).toBeNull();
  });

  it('the figures of the cards that go stay beside their pages', async () => {
    const made = makePaper({ tree: [{ title: 'P', kids: [{ title: 'A', kids: [leaf('a', 2), leaf('b', 3)] }] }], figures: [{ label: 'Figure 1', page: 2, home: 'a' }] });
    await openPaper(made, 'nested');
    await pick('A');
    await use('删除');
    fireEvent.click(screen.getByRole('menuitem', { name: '连里面的 2 张卡片一起删' }));
    await settled();
    expect(now()).toBe('P∅');
    act(() => store().setView('read'));
    await settled();
    expect(piece(figureId('Figure 1'))).not.toBeNull();
  });

  it('an empty one goes without a question', async () => {
    await openPaper(paper(), 'nested');
    fireEvent.click(piece(label('E'))!.querySelector('.mx-frame-name')!);
    await settled();
    await use('删除');
    expect(now()).toBe('P(A[A](a b) B C(c D(d))) Q(q)');
  });
});
