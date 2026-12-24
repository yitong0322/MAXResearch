// 树状图, where the whole argument is put in order: a name is carried to another place with all that hangs on it, gets
// one after it or in it, another name, or goes; with the mouse and with the keyboard. The five stages stay.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox } from '../../../src/shared/factories';
import { ArgumentTreeSection } from '../../../src/web/components/panels/ArgumentTreeSection';
import { useSidebarUi } from '../../../src/web/store/sidebarUi';
import { useNaming } from '../../../src/web/store/writing';
import { carryTo, letGo, onScreen, openPaper, piece, settled, store, take } from '../../helpers/canvas';
import { cardId, emptyStage, makePaper, nodeId, shape, type Section } from '../../helpers/paper';

const leaf = (title: string, page: number): Section => ({ title, pages: [page, page] });
/** Two stages that the paper says something about, and a card outside the argument. */
const paper = () =>
  makePaper({
    title: 'FlashAttention',
    pageCount: 12,
    tree: [
      { title: 'P', kids: [{ title: 'A', pages: [1, 1], kids: [leaf('a', 2), leaf('b', 3)] }, leaf('B', 5), { title: 'C', kids: [leaf('c', 7), { title: 'D', kids: [leaf('d', 9)] }] }, { title: 'E' }] },
      { title: 'Q', kids: [leaf('q', 11)] },
    ],
    extras: (ws) => [createBox({ type: 'fold', workspaceId: ws, id: 'out', payload: { title: 'out', status: 'ready', userEdited: true } })],
  });
const START = 'P(A[A](a b) B C(c D(d)) E∅) Q(q) ~out';
const now = () => shape(store().snapshot!);
const label = (t: string) => (t === 'root' ? t : `label:${t === 'out' ? t : nodeId(t)}`);
const nameOn = (t: string) => piece(label(t))!.querySelector<HTMLElement>('.mx-label')!;
const picked = () => useSidebarUi.getState().selectedTreeNodeId;
const pick = async (t: string) => {
  fireEvent.click(nameOn(t));
  await settled();
};
const press = async (key: string, on: Element = document.body) => {
  const went = fireEvent.keyDown(on, { key });
  await settled();
  return went;
};
const field = () => screen.getByRole('textbox', { name: '名称' });
const write = async (value: string, then = 'Enter') => {
  fireEvent.change(field(), { target: { value } });
  await press(then, field());
};
const tools = () => screen.queryByRole('toolbar', { name: '这一节' });
const offered = () => within(tools()!).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
const use = async (name: string) => {
  fireEvent.click(within(tools()!).getByRole('button', { name }));
  await settled();
};
const marks = () => [document.querySelector('.mx-into')?.getAttribute('data-kind'), document.querySelector('.mx-comes') !== null];

beforeEach(() => useNaming.setState({ id: null }));

describe('carried to another place', () => {
  it('onto another name: there it hangs from now on with all that hangs on it, and the boxes have it so too', async () => {
    await openPaper(paper(), 'tree');
    const B = onScreen(label('B'));
    take(label('C'));
    carryTo(B.left + 20, (B.top + B.bottom) / 2);
    expect(marks()).toEqual(['label', false]);
    expect(document.querySelector('.mx-carry-name')).toHaveTextContent('C');
    expect(['C', 'c', 'D', 'd', 'B'].map((t) => piece(label(t))!.className.includes('mx-carried'))).toEqual([true, true, true, true, false]);
    await letGo(B.left + 20, (B.top + B.bottom) / 2);
    expect(now()).toBe('P(A[A](a b) B[B](C(c D(d))) E∅) Q(q) ~out');
    expect(picked()).toBe(nodeId('C'));
    expect(onScreen(label('C')).left).toBeGreaterThan(onScreen(label('B')).right);
    act(() => store().setView('nested'));
    await settled();
    const [outer, inner] = [onScreen(`frame:${nodeId('B')}`), onScreen(`frame:${nodeId('C')}`)];
    expect(inner.left > outer.left && inner.right < outer.right && inner.top > outer.top && inner.bottom < outer.bottom).toBe(true);
    act(() => store().undo());
    expect(now()).toBe(START);
  });

  it('between two names: a line shows where it comes in', async () => {
    await openPaper(paper(), 'tree');
    const a = onScreen(label('a'));
    take(label('d'));
    carryTo(a.left + 20, a.top + 2);
    expect(marks()).toEqual([undefined, true]);
    await letGo(a.left + 20, a.top + 2);
    expect(now()).toBe('P(A[A](d a b) B C(c D∅) E∅) Q(q) ~out');
  });

  it('onto the name of a stage it becomes the last of it, also where nothing was before', async () => {
    await openPaper(paper(), 'tree');
    const onto = async (t: string, id: string) => {
      const at = onScreen(id);
      take(label(t));
      carryTo(at.left + 20, at.top + 2);
      expect(marks()).toEqual(['label', false]);
      await letGo(at.left + 20, at.top + 2);
    };
    await onto('b', label('Q'));
    expect(now()).toBe('P(A[A](a) B C(c D(d)) E∅) Q(q b) ~out');
    await onto('out', `label:${emptyStage('limitations')}`);
    expect(now()).toBe('P(A[A](a) B C(c D(d)) E∅) Q(q b) 局限性与边界(out)');
  });

  it.each([['the paper itself', 'root'], ['a card outside the argument', 'out']])('onto %s: there is no place', async (_, onto) => {
    await openPaper(paper(), 'tree');
    const before = store().snapshot;
    const at = onScreen(label(onto));
    take(label('b'));
    carryTo(at.left + 20, at.top + 10);
    expect(marks()).toEqual([undefined, false]);
    await letGo(at.left + 20, at.top + 10);
    expect(store().snapshot).toBe(before);
  });

  it('not into itself, nor where it is already, and a stage not at all', async () => {
    await openPaper(paper(), 'tree');
    const before = store().snapshot;
    const [d, b] = [onScreen(label('d')), onScreen(label('b'))];
    take(label('C'));
    carryTo(d.left + 20, d.top + 15);
    expect(marks()).toEqual([undefined, false]);
    await letGo(d.left + 20, d.top + 15);
    take(label('a'));
    carryTo(b.left + 20, b.top + 2); // right before this one it is now
    expect(marks()).toEqual([undefined, false]);
    await letGo(b.left + 20, b.top + 2);
    take(label('Q'));
    carryTo(b.left + 20, b.top + 15);
    expect(document.querySelector('.mx-carry-name')).toBeNull();
    await letGo(b.left + 20, b.top + 15);
    expect(store().snapshot).toBe(before);
  });
});

describe('a name that is picked', () => {
  it('has beside it what one can do with it', async () => {
    await openPaper(paper(), 'tree');
    await pick('D');
    expect(nameOn('D')).toHaveAttribute('data-picked', 'true');
    expect(offered()).toEqual(['同级', '下一级', '到通读', '改名', '删除']);
    await use('下一级');
    expect(now()).toBe('P(A[A](a b) B C(c D(d 新的一节∅)) E∅) Q(q) ~out');
    expect(field()).toHaveFocus();
    expect(tools()).toBeNull();
    await write('前提');
    expect(now()).toBe('P(A[A](a b) B C(c D(d 前提∅)) E∅) Q(q) ~out');
  });

  it.each([
    ['a stage has none beside it and does not go', 'Q', ['下一级', '到通读', '改名']],
    ['the paper itself has its five stages, and only its name can be another', 'root', ['改名']],
    ['a card outside the argument has nothing in it until it is in a stage itself; it is linked like any card', 'out', ['连线', '到通读', '改名', '删除']],
  ])('%s', async (_, t, actions) => {
    await openPaper(paper(), 'tree');
    await pick(t);
    expect(nameOn(t)).toHaveAttribute('data-picked', 'true');
    expect(offered()).toEqual(actions);
  });

  it('leads to where it is spoken about in 通读', async () => {
    await openPaper(paper(), 'tree');
    await pick('B');
    await use('到通读');
    expect(store().snapshot!.workspace.view).toBe('read');
    expect(store().ui.goTo).toMatchObject({ kind: 'section', id: nodeId('B') });
    act(() => store().setView('tree'));
    await settled();
    await pick('out');
    await use('到通读');
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: 'out' });
  });

  it('shows what bears on it, whether there are others in it or not', async () => {
    await openPaper(
      makePaper({
        tree: [{ title: 'P', kids: [{ title: 'A', pages: [1, 1], kids: [leaf('a', 2)] }, leaf('B', 3)] }, { title: 'Q', kids: [leaf('q', 4)] }],
        figures: [{ label: 'Figure 1', page: 4, home: 'q', proves: [['A', 'supports_claim'], ['B', 'ablation_proof']] }],
      }),
      'tree',
    );
    const lines = () => [...document.querySelectorAll('.mx-link-name')].map((el) => el.textContent);
    expect(lines()).toEqual([]);
    await pick('A');
    expect(lines()).toEqual(['实验数据支撑']);
    await pick('B');
    expect(lines()).toEqual(['消融印证']);
    await pick('q');
    expect(lines()).toEqual(['实验数据支撑', '消融印证']);
    await pick('P');
    expect(lines()).toEqual([]);
  });

  it('gets another name with a double click; an empty one leaves it as it was', async () => {
    await openPaper(paper(), 'tree');
    fireEvent.doubleClick(nameOn('B'));
    expect(field()).toHaveValue('B');
    await write('  ');
    expect(now()).toBe(START);
    fireEvent.doubleClick(nameOn('B'));
    await write('IO 瓶颈');
    expect(now()).toBe('P(A[A](a b) IO 瓶颈 C(c D(d)) E∅) Q(q) ~out'); // the card it is goes by the same name
    fireEvent.doubleClick(nameOn('Q'));
    await write('主张');
    expect(now()).toBe('P(A[A](a b) IO 瓶颈 C(c D(d)) E∅) 主张(q) ~out');
  });

  it('of the paper itself it is the name of the document', async () => {
    await openPaper(paper(), 'tree');
    fireEvent.doubleClick(nameOn('root'));
    expect(field()).toHaveValue('FlashAttention');
    await write('FlashAttention 精读');
    expect(store().snapshot!.workspace.title).toBe('FlashAttention 精读');
    expect(nameOn('root')).toHaveTextContent('FlashAttention 精读');
  });

  it('in a paper that is not analysed yet, the argument can be written by hand from the five stages on', async () => {
    await openPaper(makePaper({ tree: [] }), 'tree');
    fireEvent.click(piece(`label:${emptyStage('problem')}`)!.querySelector('.mx-label')!);
    await settled();
    await use('下一级');
    await write('IO 瓶颈');
    expect(now()).toBe('研究问题与动机(IO 瓶颈∅)');
  });
});

describe('with the keyboard', () => {
  it('Enter adds one after it, Tab one in it, each open for its name', async () => {
    await openPaper(paper(), 'tree');
    await pick('B');
    expect(await press('Enter')).toBe(false);
    await write('例子');
    expect(now()).toBe('P(A[A](a b) B 例子∅ C(c D(d)) E∅) Q(q) ~out');
    expect(await press('Tab')).toBe(false);
    await press('Escape', field());
    expect(now()).toBe('P(A[A](a b) B 例子(新的一节∅) C(c D(d)) E∅) Q(q) ~out');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('on a stage Tab adds one in it; Enter and ⌫ do nothing to it', async () => {
    await openPaper(paper(), 'tree');
    await pick('Q');
    for (const key of ['Enter', 'Backspace', 'Delete']) await press(key);
    expect(now()).toBe(START);
    expect(await press('Tab')).toBe(false);
    await write('贡献');
    expect(now()).toBe('P(A[A](a b) B C(c D(d)) E∅) Q(q 贡献∅) ~out');
  });

  it('while one works with the keys the row of buttons is not in the way of the names above; it is back with the pointer', async () => {
    await openPaper(paper(), 'tree');
    await pick('c');
    const quiet = () => tools()!.parentElement!.dataset.quiet;
    expect(quiet()).toBe('false');
    await press('Enter');
    await write('x');
    expect(quiet()).toBe('true');
    fireEvent.pointerMove(document.body);
    expect(quiet()).toBe('false');
  });

  it('F2 is for another name, ⌫ takes it away; when others are in it, that is asked', async () => {
    await openPaper(paper(), 'tree');
    await pick('B');
    await press('F2');
    await write('IO 瓶颈');
    expect(now()).toBe('P(A[A](a b) IO 瓶颈 C(c D(d)) E∅) Q(q) ~out');
    await press('Backspace');
    expect(now()).toBe('P(A[A](a b) C(c D(d)) E∅) Q(q) ~out');
    expect(picked()).toBeNull();
    await pick('C');
    await press('Delete');
    expect(now()).toBe('P(A[A](a b) C(c D(d)) E∅) Q(q) ~out');
    fireEvent.click(screen.getByRole('menuitem', { name: '连里面的 2 张卡片一起删' }));
    await settled();
    expect(now()).toBe('P(A[A](a b) E∅) Q(q) ~out');
  });

  it('the arrows go from name to name: in, out, up and down in a column; the focus goes along', async () => {
    await openPaper(paper(), 'tree');
    await pick('C');
    const way: string[] = [];
    for (const key of ['ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft']) {
      expect(await press(key, document.activeElement!)).toBe(false);
      way.push(picked()!);
      expect(piece(picked() === 'root' ? 'root' : `label:${picked()}`)).toHaveFocus();
    }
    expect(way).toEqual([...['c', 'D', 'd', 'd', 'D', 'c', 'b', 'A', 'B', 'P'].map(nodeId), 'root', 'root']);
  });

  it('where no name is picked the keys do what they always do, and they are not for what is picked while something else has the focus', async () => {
    await openPaper(paper(), 'tree');
    expect(await press('Tab')).toBe(true);
    expect(await press('Enter')).toBe(true);
    await pick('B');
    piece(label('E'))!.focus();
    expect(await press('Tab', piece(label('E'))!)).toBe(true);
    await press('Enter', piece(label('E'))!); // it picks the one that has the focus
    expect([now(), picked()]).toEqual([START, nodeId('E')]);
  });

  it.each(['tree', 'nested'] as const)('in the list of sections at the side they are for that list (%s)', async (view) => {
    await openPaper(paper(), view);
    render(<ArgumentTreeSection />);
    const row = screen.getByRole('treeitem', { name: /^B/ });
    fireEvent.click(row);
    await settled();
    expect(screen.getByRole('toolbar', { name: view === 'tree' ? '这一节' : '这张卡片' })).toBeInTheDocument();
    row.focus();
    for (const key of ['Backspace', 'Delete', 'Tab', 'F2']) {
      await press(key, row);
      fireEvent.keyUp(row, { key });
    }
    expect([now(), screen.queryByRole('textbox')]).toEqual([START, null]);
  });

  it('not while one writes, nor under a dialog, and a key that comes to the window itself is taken as well', async () => {
    await openPaper(paper(), 'tree');
    await pick('B');
    const elsewhere = document.body.appendChild(document.createElement('input'));
    await press('Backspace', elsewhere);
    elsewhere.remove();
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('aria-modal', 'true');
    await press('Backspace');
    dialog.remove();
    expect(now()).toBe(START);
    fireEvent.keyDown(window, { key: 'Backspace' });
    await settled();
    expect(now()).toBe('P(A[A](a b) C(c D(d)) E∅) Q(q) ~out');
  });
});

describe('what it leaves alone', () => {
  it('a double click beside the names adds nothing', async () => {
    await openPaper(paper(), 'tree');
    const before = store().snapshot;
    fireEvent.doubleClick(document.querySelector('.react-flow__pane')!, { clientX: 700, clientY: 800 });
    expect(store().snapshot).toBe(before);
  });

  it('a section that is only its card is one thing with it: picked here, the card is picked among the boxes', async () => {
    await openPaper(paper(), 'tree');
    await pick('B');
    expect(store().ui.selectedBoxIds).toEqual([cardId('B')]);
    act(() => store().setView('nested'));
    await settled();
    expect(screen.getByRole('toolbar', { name: '这张卡片' })).toBeInTheDocument();
  });
});
