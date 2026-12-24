// Links from card to card, and from a figure to a card: one makes them by pressing one and then the other, says what they
// mean, changes that and takes them away again, in all three views.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import type { PaperView, RelationType, TextLevel } from '../../../src/shared/types';
import { LinkingButton } from '../../../src/web/components/panels/LinkingButton';
import { useLinking } from '../../../src/web/store/linking';
import { pickBoxes, pickSection } from '../../../src/web/store/picked';
import { useSidebarUi } from '../../../src/web/store/sidebarUi';
import { onScreen, openPaper, piece, settled, store, take, viewport } from '../../helpers/canvas';
import { cardId, figureId, makePaper, nodeId, type Figure } from '../../helpers/paper';

type Links = Array<[string, string, RelationType, string?]>;
const paper = (links: Links = [], figures: Figure[] = []) =>
  makePaper({
    pageCount: 12, links, figures,
    tree: [
      { title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [3, 4] }, { title: 'c', pages: [5, 6] }] },
      { title: 'B', kids: [{ title: 'd', pages: [7, 8] }, { title: 'e', pages: [9, 12] }] },
    ],
  });
async function open(view: PaperView, links?: Links, level?: TextLevel, figures?: Figure[]) {
  await openPaper(paper(links, figures), view, level);
  render(<LinkingButton />);
}
/** The one of the top row: a new line has that name as well. */
const button = () => screen.getAllByRole('button', { name: '连线' }).find((b) => b.hasAttribute('aria-pressed'))!;
const edges = () => store().snapshot!.edges.map((e) => [e.sourceBoxId, e.relationType, e.label, e.targetBoxId].map((x) => x?.replace('card ', '') ?? null));
const name = (t: string) => `label:${nodeId(t)}`;
const MOUSE = { button: 0, isPrimary: true } as const;
const down = (el: Element) => void fireEvent.pointerDown(el, MOUSE);
const up = async (el: Element) => {
  fireEvent.pointerUp(el, MOUSE);
  fireEvent.click(el);
  await settled();
  await act(() => new Promise<void>((r) => setTimeout(r)));
};
async function press(id: string, on: Element = piece(id)!) {
  down(on);
  await up(on);
}
const KINDS = ['实验数据支撑', '消融印证', '仅作者假设', '引用'];
const row = () => screen.queryByRole('toolbar', { name: '这条连线' });
const kinds = () => within(row()!).getAllByRole('radio').map((r) => (r.getAttribute('aria-checked') === 'true' ? `[${r.textContent}]` : r.textContent));
const choose = async (kind: string) => {
  fireEvent.click(within(row()!).getByRole('radio', { name: kind }));
  await settled();
};
const field = () => within(row()!).getByRole<HTMLInputElement>('textbox', { name: '自己起名' });
const call = async (text: string) => {
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.keyDown(field(), { key: 'Enter' });
  await settled();
};
const key = async (k: string, on: Element = document.body) => {
  fireEvent.keyDown(on, { key: k });
  await settled();
};
const lineNames = () => [...document.querySelectorAll('.mx-link-name')].map((n) => n.textContent);
async function connect(a: string, b: string) {
  fireEvent.click(button());
  await press(a);
  await press(b);
}

describe('linking two cards', () => {
  it('after 连线 a press on one card and on another makes a line, and asks what it means', async () => {
    await open('nested');
    fireEvent.click(button());
    expect(button()).toHaveAttribute('aria-pressed', 'true');
    await press(cardId('a'));
    expect(edges()).toEqual([]);
    await press(cardId('b'));
    expect(edges()).toEqual([['a', 'custom', null, 'b']]);
    expect(lineNames()).toEqual(['连线']);
    expect(kinds()).toEqual(KINDS);
    expect(button()).toHaveAttribute('aria-pressed', 'false');
    expect(store().ui.selectedBoxIds).toEqual([]); // the second card is not picked by that
  });

  it('what it means is part of making it; a change of mind later is a step of its own', async () => {
    await open('nested');
    await connect(cardId('a'), cardId('b'));
    await choose('实验数据支撑');
    expect(edges()).toEqual([['a', 'supports_claim', null, 'b']]);
    expect(kinds()).toEqual(['[实验数据支撑]', '消融印证', '仅作者假设', '引用']);
    expect(lineNames()).toEqual(['实验数据支撑']); // two cards keep their line, whatever it says
    await choose('引用');
    act(() => store().undo());
    expect(edges()).toEqual([['a', 'supports_claim', null, 'b']]);
    act(() => store().undo());
    expect(edges()).toEqual([]);
    expect(store().canUndo()).toBe(false);
    act(() => store().redo());
    expect(edges()).toEqual([['a', 'supports_claim', null, 'b']]);
  });

  it("one gives it a name of one's own instead", async () => {
    await open('nested');
    await connect(cardId('a'), cardId('b'));
    await call(' 关键前提 ');
    expect(edges()).toEqual([['a', 'custom', '关键前提', 'b']]);
    expect(lineNames()).toEqual(['关键前提']);
    await choose('消融印证');
    expect(edges()).toEqual([['a', 'ablation_proof', null, 'b']]);
    expect(field().value).toBe('');
    await call('');
    expect(edges()).toEqual([['a', 'ablation_proof', null, 'b']]); // an empty name says nothing
  });

  it('Escape takes back one that says nothing yet; later it only lets go of it', async () => {
    await open('nested');
    await connect(cardId('a'), cardId('b'));
    await key('Escape');
    expect(edges()).toEqual([]);
    expect(store().canUndo()).toBe(false);
    await connect(cardId('a'), cardId('b'));
    await choose('实验数据支撑');
    await key('Escape');
    expect(row()).toBeNull();
    expect(edges()).toEqual([['a', 'supports_claim', null, 'b']]);
  });

  it('two that are linked already get no second line: one changes the one there is', async () => {
    await open('nested', [['b', 'a', 'citation_ref']]);
    await connect(cardId('a'), cardId('b'));
    expect(edges()).toEqual([['b', 'citation_ref', null, 'a']]);
    expect(kinds()).toEqual(['实验数据支撑', '消融印证', '仅作者假设', '[引用]']);
    await key('Escape');
    expect(edges()).toHaveLength(1);
  });

  it('the first card again lets go of it; Escape, or 连线 again, ends it', async () => {
    await open('nested');
    fireEvent.click(button());
    await press(cardId('a'));
    await press(cardId('a'));
    await press(cardId('b'));
    expect([edges(), useLinking.getState()]).toEqual([[], { on: true, from: cardId('b') }]);
    await key('Escape');
    expect(useLinking.getState()).toEqual({ on: false, from: null });
    fireEvent.click(button());
    fireEvent.click(button());
    expect(useLinking.getState().on).toBe(false);
    await press(cardId('a'));
    expect(store().ui.selectedBoxIds).toEqual([cardId('a')]); // as always
  });

  it('also by pulling from one card to another', async () => {
    await open('nested');
    fireEvent.click(button());
    down(piece(cardId('c'))!);
    await up(piece(cardId('a'))!);
    expect(edges()).toEqual([['c', 'custom', null, 'a']]);
  });

  it('a press that began beside the cards and ends on one moves the window, no more', async () => {
    await open('nested');
    fireEvent.click(button());
    down(document.querySelector('.react-flow__pane')!);
    await up(piece(cardId('a'))!);
    expect(useLinking.getState()).toEqual({ on: true, from: null });
  });

  it('meanwhile a card is neither picked nor carried nor opened, whatever is on it', async () => {
    await open('read');
    fireEvent.click(button());
    const card = piece(cardId('a'))!;
    const preview = vi.spyOn(store(), 'goTo');
    await press(cardId('a'), within(card).getByRole('button', { name: /查看原文/ }));
    expect(preview).not.toHaveBeenCalled();
    expect(useLinking.getState().from).toBe(cardId('a'));
    fireEvent.doubleClick(card.querySelector('.mx-card-text')!);
    expect(screen.queryByLabelText('这张卡的一句话')).toBeNull();
    take(cardId('b'));
    fireEvent.pointerMove(window, { clientX: 500, clientY: 500, buttons: 1 });
    expect(document.querySelector('.mx-canvas')).not.toHaveAttribute('data-carrying');
    expect(store().ui.selectedBoxIds).toEqual([]);
  });

  it('shows which card it starts from, with a line to the mouse, and which one it would go to', async () => {
    await open('nested');
    fireEvent.click(button());
    const rings = () => [...document.querySelectorAll<HTMLElement>('.mx-into')].map((r) => r.style.left);
    const left = (t: string) => /translate\((-?[\d.]+px)/.exec(piece(cardId(t))!.style.transform)![1];
    const line = () => document.querySelector('.mx-pull path')?.getAttribute('d') ?? null;
    fireEvent.pointerMove(piece(cardId('a'))!, { clientX: 60, clientY: 160 });
    expect([rings(), line()]).toEqual([[left('a')], null]);
    await press(cardId('a'));
    fireEvent.pointerMove(piece(cardId('b'))!, { clientX: 500, clientY: 160 });
    expect(rings()).toEqual([left('a'), left('b')]);
    const at = onScreen(cardId('a'));
    const v = viewport();
    const [x0] = line()!.match(/-?[\d.]+/g)!.map(Number);
    const [x1] = document.querySelector('.mx-pull polygon')!.getAttribute('points')!.split(' ')[2].split(',').map(Number);
    expect(x0 * v.zoom + v.x).toBeCloseTo(at.right, 0);
    expect(x1 * v.zoom + v.x).toBeCloseTo(onScreen(cardId('b')).left, 0);
    fireEvent.pointerOver(piece(cardId('c'))!, { clientX: 500, clientY: 160 }); // the window moved under the mouse
    expect(rings()).toEqual([left('a'), left('c')]);
    fireEvent.pointerMove(document.body, { clientX: 500, clientY: 160 }); // off the canvas
    expect([rings(), line()]).toEqual([[left('a')], null]);
    await key('Escape');
    expect(rings()).toEqual([]);
  });

  it('one can go to another view in between: there the other card may be closer', async () => {
    await open('read');
    fireEvent.click(button());
    await press(cardId('a'));
    act(() => store().setView('tree'));
    await settled();
    expect(useLinking.getState().from).toBe(cardId('a'));
    await press(name('e'));
    expect(edges()).toEqual([['a', 'custom', null, 'e']]);
    expect(row()).toBeInTheDocument();
  });

  it('starts from the card that is picked with its own button, or L; L alone begins with none', async () => {
    await open('read');
    await key('l');
    expect(useLinking.getState()).toEqual({ on: true, from: null });
    await key('l');
    expect(useLinking.getState().on).toBe(false);
    act(() => pickBoxes([cardId('a')]));
    await settled();
    fireEvent.click(within(screen.getByRole('toolbar', { name: '这张卡片' })).getByRole('button', { name: '连线' }));
    await settled();
    expect(useLinking.getState()).toEqual({ on: true, from: cardId('a') });
    expect(screen.queryByRole('toolbar', { name: '这张卡片' })).toBeNull();
    await key('Escape');
    act(() => pickBoxes([cardId('a')]));
    await settled();
    await key('l');
    expect(useLinking.getState()).toEqual({ on: true, from: cardId('a') });
  });

  it('with the keyboard: Enter on one card, Enter on another', async () => {
    await open('nested');
    await key('l');
    for (const t of ['a', 'c']) {
      piece(cardId(t))!.focus();
      await key('Enter', piece(cardId(t))!);
    }
    expect(edges()).toEqual([['a', 'custom', null, 'c']]);
  });

  it('the keys are for the new line then: ⌫ takes it away, and made with the keyboard one goes on to what it means', async () => {
    await open('nested');
    await key('l');
    await press(cardId('a'));
    piece(cardId('b'))!.focus(); // as a press does
    await press(cardId('b'));
    expect(row()).toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);
    await key('Backspace');
    expect(edges()).toEqual([]);
    await key('l');
    for (const t of ['a', 'c']) {
      piece(cardId(t))!.focus();
      await key('Enter', piece(cardId(t))!);
    }
    expect(document.activeElement).toBe(within(row()!).getByRole('radio', { name: '实验数据支撑' }));
  });

  it('is over when another paper comes up', async () => {
    const { unmount } = await openPaper(paper(), 'nested');
    await key('l');
    expect(useLinking.getState().on).toBe(true);
    unmount();
    expect(useLinking.getState().on).toBe(false);
  });

  it('there is nothing to link in a paper with one card', async () => {
    await openPaper(makePaper({ tree: [{ title: 'a', pages: [1, 2] }] }));
    render(<LinkingButton />);
    expect(button()).toBeDisabled();
    await key('l');
    expect(useLinking.getState().on).toBe(false);
  });
});

describe('a figure and a card', () => {
  // near the top, where the row beside what was pressed last is in the window
  const figures: Figure[] = [{ label: 'Fig. 1', page: 1, home: 'a' }, { label: 'Table I', page: 2, home: 'a' }];
  const [fig, table] = figures.map((f) => figureId(f.label));

  it('the line goes from the figure to the card, whichever of the two one pressed first; it is not turned round', async () => {
    await open('read', [], 'full', figures);
    await connect(cardId('a'), fig);
    expect(edges()).toEqual([[fig, 'custom', null, 'a']]);
    await choose('实验数据支撑');
    expect(edges()).toEqual([[fig, 'supports_claim', null, 'a']]);
    expect(within(row()!).queryByRole('button', { name: '调换方向' })).toBeNull();
    expect(within(row()!).getByRole('button', { name: '删除' })).toBeInTheDocument();
  });

  it('two figures are not linked: the second one is where it starts then', async () => {
    await open('read', [], 'full', figures);
    fireEvent.click(button());
    await press(fig);
    await press(table);
    expect([edges(), useLinking.getState()]).toEqual([[], { on: true, from: table }]);
    await press(cardId('d'));
    expect(edges()).toEqual([[table, 'custom', null, 'd']]);
  });
});

describe('a link that is there', () => {
  /** Its name is written on it while one of its cards is picked. */
  const pressName = async (text: string, from: string) => {
    act(() => pickBoxes([cardId(from)]));
    await settled();
    fireEvent.click([...document.querySelectorAll('.mx-link-name')].find((n) => n.textContent === text)!);
    await settled();
  };

  it('its name on the line says what it means: pressed, one says something else', async () => {
    await open('nested', [['a', 'b', 'supports_claim']]);
    await pressName('实验数据支撑', 'a');
    expect(store().ui.selectedBoxIds).toEqual([]);
    await choose('仅作者假设');
    expect(edges()).toEqual([['a', 'unverified_assumption', null, 'b']]);
    expect(within(row()!).getByRole('button', { name: '调换方向' })).toBeInTheDocument();
    act(() => pickBoxes([cardId('c')]));
    expect(row()).toBeNull();
  });

  it('its name pressed with the mouse, the keys are for it; with the keyboard one goes on in the row', async () => {
    await open('nested', [['a', 'b', 'supports_claim'], ['a', 'd', 'citation_ref']]);
    const press = async (el: HTMLElement, detail: number) => {
      el.focus();
      fireEvent.click(el, { detail });
      await settled();
    };
    for (const [on, kind] of [['.mx-link-name', '实验数据支撑'], ['.mx-tag-kind', '引用']]) {
      act(() => pickBoxes([cardId('b')]));
      await press(document.querySelector<HTMLElement>(on)!, 1);
      expect([row() !== null, document.activeElement]).toEqual([true, document.body]);
      await key('Escape');
      act(() => pickBoxes([cardId('b')]));
      await press(document.querySelector<HTMLElement>(on)!, 0);
      expect(document.activeElement).toBe(within(row()!).getByRole('radio', { name: kind }));
      await key('Escape', document.activeElement!);
      expect(row()).toBeNull();
    }
  });

  it('the line itself can be pressed as well', async () => {
    await open('nested', [['a', 'b', 'supports_claim']]);
    fireEvent.click(document.querySelector('.mx-link-hit')!);
    await settled();
    expect(row()).toBeInTheDocument();
  });

  it('is turned round', async () => {
    await open('nested', [['a', 'b', 'supports_claim']]);
    await pressName('实验数据支撑', 'a');
    fireEvent.click(within(row()!).getByRole('button', { name: '调换方向' }));
    await settled();
    expect(edges()).toEqual([['b', 'supports_claim', null, 'a']]);
    expect(row()).toBeInTheDocument();
  });

  it('goes away with the button or the key, and comes back', async () => {
    await open('nested', [['a', 'b', 'supports_claim'], ['b', 'c', 'ablation_proof']]);
    await pressName('实验数据支撑', 'a');
    fireEvent.click(within(row()!).getByRole('button', { name: '删除' }));
    await settled();
    expect(edges()).toEqual([['b', 'ablation_proof', null, 'c']]);
    expect(row()).toBeNull();
    await pressName('消融印证', 'c');
    await key('Backspace');
    expect(edges()).toEqual([]);
    act(() => store().undo());
    act(() => store().undo());
    expect(edges()).toHaveLength(2);
  });

  it('is let go when it is not there any more', async () => {
    await open('nested', [['a', 'b', 'supports_claim']]);
    await pressName('实验数据支撑', 'b');
    act(() => store().removeBoxes([cardId('a')]));
    await settled();
    expect(row()).toBeNull();
    act(() => store().undo());
    await settled();
    expect(row()).toBeNull();
  });

  it('too far for a line: on both cards its name leads to what it means, the rest to the other card', async () => {
    await open('read', [['a', 'd', 'citation_ref']]);
    const tag = (t: string) => piece(cardId(t))!.querySelector<HTMLElement>('.mx-tag')!;
    const [{ id }] = store().snapshot!.edges;
    expect([tag('a').textContent, tag('d').textContent]).toEqual(['引用 → d', '引用 ← a']);
    fireEvent.click(within(tag('d')).getByRole('button', { name: '引用' }));
    await settled();
    expect(store().ui.link).toEqual({ id, on: cardId('d'), isNew: false }); // its row is beside it, out of the window here
    fireEvent.click(within(tag('a')).getByRole('button', { name: '引用' }));
    await settled();
    expect(row()).toBeInTheDocument();
    expect(lineNames()).toEqual([]); // not across the whole paper
    expect([tag('a'), tag('d')].map((t) => t.dataset.on)).toEqual(['true', 'true']);
    await choose('实验数据支撑');
    expect(edges()).toEqual([['a', 'supports_claim', null, 'd']]);
    fireEvent.click(within(tag('d')).getByRole('button', { name: 'a' }));
    await settled();
    expect(store().ui.selectedBoxIds).toEqual([cardId('a')]);
    expect(row()).toBeNull();
  });

  it('boxes: one that is picked has its line however far it goes', async () => {
    await open('nested', [['a', 'd', 'citation_ref']]);
    expect(lineNames()).toEqual([]);
    fireEvent.click(within(piece(cardId('d'))!.querySelector<HTMLElement>('.mx-tag')!).getByRole('button', { name: '引用' }));
    await settled();
    expect(lineNames()).toEqual(['引用']);
    await key('Escape');
    expect(lineNames()).toEqual([]);
  });

  it('several of one kind are one tag: its name asks which of them one means', async () => {
    const proving: Figure[] = [
      { label: 'Fig. 1', page: 3, home: 'b', proves: [['c', 'supports_claim']] },
      { label: 'Table II', page: 5, home: 'c', proves: [['c', 'supports_claim']] },
    ];
    await open('nested', [], 'full', proving);
    const tag = piece(cardId('c'))!.querySelector<HTMLElement>('.mx-tag')!;
    expect(tag.textContent).toBe('实验数据支撑 ← Fig. 1、Table II');
    fireEvent.click(within(tag).getByRole('button', { name: '实验数据支撑' }));
    await settled();
    expect(row()).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: '← Table II' }));
    await settled();
    expect(row()).toBeInTheDocument();
    await choose('仅作者假设');
    expect(store().snapshot!.edges.map((e) => [e.id, e.relationType])).toEqual([['Fig. 1 → c', 'supports_claim'], ['Table II → c', 'unverified_assumption']]);
  });

  it('in the tree one to another stage is a sign on the name, and a line while the name is picked', async () => {
    await open('tree', [['a', 'd', 'citation_ref'], ['a', 'b', 'custom']], undefined, [{ label: 'Fig. 1', page: 3, home: 'b', proves: [['c', 'supports_claim']] }]);
    expect(lineNames()).toEqual([]); // faint and without names, but for those of what is picked
    const sign = (t: string) => within(piece(name(t))!).queryByRole('img', { name: '连到别的阶段' });
    // what a figure shows has a sign of its own
    expect(['a', 'b', 'c', 'd'].map((t) => Boolean(sign(t)))).toEqual([true, false, false, true]);
    act(() => pickSection(nodeId('d')));
    await settled();
    expect(lineNames()).toEqual(['引用']);
    fireEvent.click(document.querySelector('.mx-link-name')!);
    await settled();
    expect(useSidebarUi.getState().selectedTreeNodeId).toBeNull();
    expect(lineNames()).toEqual(['引用']); // it is picked itself now
    expect(row()).toBeInTheDocument();
    await key('Escape');
    expect(lineNames()).toEqual([]);
  });

  it('in the tree one starts from a name that has a card', async () => {
    await open('tree');
    act(() => pickSection(nodeId('A')));
    await settled();
    const start = () => within(screen.getByRole('toolbar', { name: '这一节' })).queryByRole('button', { name: '连线' });
    expect(start()).toBeNull();
    act(() => pickSection(nodeId('b')));
    await settled();
    fireEvent.click(start()!);
    await press(name('e'));
    expect(edges()).toEqual([['b', 'custom', null, 'e']]);
    expect(lineNames()).toEqual(['连线']);
  });
});
