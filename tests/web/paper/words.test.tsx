// Words on the pages of the file: one selects them with the mouse, marks them, writes about them, asks about them; and
// what was done with them shows right there.
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', async () => (await import('../../helpers/pageText')).pdfjsWithWords());
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox } from '../../../src/shared/factories';
import type { CanvasBox, HighlightBox, NoteBox, PageQuote, QABox } from '../../../src/shared/types';
import { PdfDrawer } from '../../../src/web/components/pdf/PdfDrawer';
import { addAbout } from '../../../src/web/components/shared/boxActions';
import { goToWords } from '../../../src/web/store/uncover';
import { pathOf, underOf } from '../../../src/web/utils/pageWords';
import { ROOM } from '../../../src/web/views/stage';
import { leftIn, onScreen, openPaper, settled, store, viewport } from '../../helpers/canvas';
import { cardId, highlight, makePaper, onPage } from '../../helpers/paper';
import { blankPages, clickOn, moveOut, moveTo, PAGE, pointOn, pressOn, release, select, textsIn, wordsIn, writeOn, type Words } from '../../helpers/pageText';

const TITLE: Words = { text: 'Point Features', x: 40, y: 30, w: 280, h: 28 };
const DETECT: Words = { text: 'Detection: detect same points', x: 60, y: 120, w: 290, h: 20 };
const DESCRIBE: Words = { text: 'Description: characterise each', x: 60, y: 150, w: 300, h: 20 };

beforeEach(() => {
  blankPages();
  writeOn(2, DETECT, DESCRIBE, TITLE);
  writeOn(3, { text: 'Next page', x: 40, y: 30, w: 90, h: 20 });
});

const paper = (extras?: (ws: string) => CanvasBox[]) =>
  makePaper({ pageCount: 8, tree: [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [3, 8] }], extras });
async function open(extras?: (ws: string) => CanvasBox[]) {
  const shown = await openPaper(paper(extras));
  await waitFor(() => expect(wordsIn(2)).not.toBeNull());
  return shown;
}
/** Fractions of the page, from its pixels. */
const at = (x: number, y: number, w: number, h: number) => {
  const part = (v: number, of: number) => Math.round((v / of) * 10_000) / 10_000;
  return { x: part(x, PAGE.w), y: part(y, PAGE.h), w: part(w, PAGE.w), h: part(h, PAGE.h) };
};
const DETECTION = at(60, 120, 90, 20);
const detection = (): PageQuote => onPage(2, 'Detection', DETECTION);

const note = (workspaceId: string, id: string, quote: PageQuote, y: number) => createBox({ type: 'note', workspaceId, id, page: { sourceId: 'src', page: 2, y }, payload: { quote, markdownContent: id } });

const row = (name = '选中的字') => screen.queryByRole('toolbar', { name });
const press = async (button: string, name?: string) => {
  fireEvent.click(within(row(name)!).getByRole(/色$/.test(button) ? 'radio' : 'button', { name: /色$/.test(button) ? new RegExp(`${button}）?$`) : button }));
  await settled();
};
const added = () => store().snapshot!.boxes.filter((b) => b.type !== 'fold');
const page = (n: number) => document.querySelector<HTMLElement>(`.mx-page[data-page="${n}"]`)!;
const shapes = (n: number) => [...page(n).querySelectorAll('[data-over="multiply"] path')].map((p) => [p.getAttribute('fill'), p.getAttribute('d')]);
const shape = (color: string, ...rects: ReturnType<typeof at>[]) => [`var(--sk-${color}-mid)`, pathOf(rects, PAGE)];
const key = (name: string, init = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...init });

describe('the words of a page', () => {
  it('lie over its picture in the order one reads them, with room around each in which a press still means it', async () => {
    await open();
    expect(textsIn(wordsIn(2)!).map((t) => t.data)).toEqual([TITLE.text, DETECT.text, DESCRIBE.text]);
    const span = textsIn(wordsIn(2)!)[1].parentElement!;
    const room = (name: string) => span.style.getPropertyValue(`--${name}`);
    expect(['left', 'right', 'up', 'down', 'far-left', 'far-right'].map(room)).toEqual(['24px', '24px', '8px', '5px', '60px', '290px']);
    expect(span).toHaveClass('nopan'); // the canvas stays where it is when one presses there
  });

  it('are not there where the pages are too small to read', async () => {
    const small = leftIn(paper(), 'read');
    small.workspace.views.read.viewport = { x: 300, y: 84, zoom: 0.4 };
    await openPaper(small);
    await settled();
    expect(viewport().zoom).toBe(0.4);
    expect(wordsIn(2)).toBeNull();
    expect(page(2)).toBeInTheDocument();
  });
});

describe('selecting', () => {
  it('looks like the mark it will be; the buttons come up when the mouse is let go', async () => {
    await open();
    await pressOn(2, 'detect same');
    await moveTo(2, 'characterise');
    expect(shapes(2)).toEqual([shape('blue', at(170, 120, 180, 20), at(60, 150, 250, 20))]);
    expect(row()).toBeNull();
    await release();
    expect(within(row()!).getAllByRole('radio').map((r) => r.getAttribute('aria-label'))).toEqual(['高亮', '下划线', '核心主张（黄色）', '方法 / 公式（蓝色）', '实验证据（绿色）', '存疑 / 局限（红色）', '粉色', '紫色']);
    expect(within(row()!).getAllByRole('button').map((b) => b.textContent)).toEqual(['批注', '追问', '收词典', '极简解释']);
    expect(added()).toEqual([]);
  });

  it('the buttons stand right above the words, and go along with them', async () => {
    await open();
    await select(2, 'Detection');
    const top = () => Number(/, ?(-?[\d.]+)px\)/.exec(row()!.parentElement!.style.transform)![1]);
    const words = () => onScreen('page:src:2').top + 120 * viewport().zoom;
    expect(top()).toBe(Math.round(words() - 44));
    act(() => store().goTo({ kind: 'page', sourceId: 'src', page: 2 }));
    await settled();
    expect(top()).toBe(Math.round(words() - 44));
  });

  it('goes from where one pressed, also when the browser begins anew at every move', async () => {
    await open();
    await pressOn(2, 'detect same');
    await moveTo(2, 'points', { anew: true });
    await moveTo(2, 'characterise', { anew: true });
    expect(window.getSelection()!.toString()).toContain('detect same points');
    await release();
    await press('黄色');
    expect(added()).toMatchObject([{ payload: { quote: { text: 'detect same points Description: characterise', before: 'Point Features Detection: ', after: ' each' } } }]);
  });

  it('beside the page the mouse means the words nearest to it, wherever they are in the document', async () => {
    await open();
    await pressOn(2, 'same points');
    const now = () => window.getSelection()!.toString();
    await moveOut(2, -60, 158); // over the sidebar, as high as the next line
    expect(now()).toBe('same points');
    await moveOut(2, 700, 158);
    expect(now()).toBe('same points' + DESCRIBE.text);
    await moveOut(2, 100, 600);
    expect(now()).toBe('same points' + DESCRIBE.text);
    await moveOut(2, 100, -50);
    expect(now()).toBe(TITLE.text + 'Detection: detect ');
    await moveOut(2, 700, 158);
    await release();
    await press('黄色');
    expect(added()).toMatchObject([{ payload: { quote: { text: 'same points Description: characterise each' } } }]);
  });

  it('at the edge of the window the pages go on, and what is selected with them', async () => {
    await open();
    const canvas = document.querySelector('.mx-canvas')!;
    const box = { left: 0, top: 0, right: 920, bottom: 920, width: 920, height: 920 } as DOMRect;
    const measured = vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(box);
    await pressOn(2, 'Detection');
    const before = viewport();
    const { left, top } = wordsIn(2)!.getBoundingClientRect();
    // at the foot of the window, where now there is nothing
    await moveOut(2, (200 - left) / before.zoom, (916 - top) / before.zoom);
    await waitFor(() => expect(viewport().y).toBeLessThan(before.y - 60));
    expect(viewport().x).toBe(before.x);
    await release();
    const then = viewport().y;
    await new Promise((r) => setTimeout(r, 60));
    expect(viewport().y).toBe(then);
    measured.mockRestore();
  });

  it('a press with a hand that is not quite still is a click', async () => {
    await open((ws) => [highlight(ws, 'marked', detection(), 'green')]);
    await pressOn(2, 'Detection');
    const { left, top } = wordsIn(2)!.getBoundingClientRect();
    const zoom = viewport().zoom;
    const node = textsIn(wordsIn(2)!)[1];
    fireEvent.pointerMove(node.parentElement!, { buttons: 1, clientX: left + 61 * zoom, clientY: top + 130 * zoom });
    window.getSelection()!.setBaseAndExtent(node, 0, node, 1);
    await act(async () => void document.dispatchEvent(new Event('selectionchange')));
    fireEvent.pointerUp(node.parentElement!, { button: 0, clientX: left + 61 * zoom, clientY: top + 130 * zoom });
    fireEvent.click(node.parentElement!, { clientX: left + 61 * zoom, clientY: top + 130 * zoom });
    await settled();
    expect(row()).toBeNull();
    expect(store().ui.selectedBoxIds).toEqual(['marked']);
  });

  it('a third click takes the whole line, whichever pieces the file has it in', async () => {
    writeOn(2, { ...DETECT, text: 'Detection', w: 90 }, { ...DETECT, text: ': detect same points', x: 150, w: 200 }, { ...DETECT, text: 'far away', x: 460, w: 80 }, DESCRIBE);
    await open();
    await pressOn(2, ': detect');
    window.getSelection()!.selectAllChildren(textsIn(wordsIn(2)!)[1].parentElement!); // as the browser does it
    await release(3);
    expect(window.getSelection()!.toString()).toBe('Detection: detect same points');
    await press('粉色');
    expect(added()).toMatchObject([{ payload: { quote: { text: 'Detection: detect same points', rects: [at(60, 120, 290, 20)] } } }]);
  });

  it('the bullets in front of the lines are none of them', async () => {
    const bullet = (y: number): Words => ({ text: '\uf0a7', x: 30, y, w: 8, h: 20 });
    writeOn(2, bullet(120), DETECT, bullet(150), DESCRIBE, TITLE);
    await open();
    await select(2, 'detect same', 'characterise');
    expect(shapes(2)).toEqual([shape('blue', at(170, 120, 180, 20), at(60, 150, 250, 20))]);
    await press('黄色');
    expect(added()).toMatchObject([{ payload: { quote: { text: 'detect same points Description: characterise' } } }]);
  });

  it('only a press on them begins it: nothing else runs through words that no one would see selected', async () => {
    await open((ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('A'), payload: { markdownContent: '读过' } })]);
    const begins = (on: Node) => fireEvent(on, createEvent('selectstart', on, { bubbles: true, cancelable: true }));
    expect(begins(textsIn(wordsIn(2)!)[1])).toBe(true);
    expect([begins(document.body), begins(page(2)), begins(document.querySelector('.react-flow__pane')!)]).toEqual([false, false, false]);
    const note = document.querySelector('[data-note-content]')!;
    expect(begins(note.querySelector('p')!.firstChild!)).toBe(false);
    act(() => store().setSelectedBoxIds(['note']));
    expect(begins(note.querySelector('p')!.firstChild!)).toBe(true); // the text of what is picked can be copied
    fireEvent.doubleClick(note);
    expect(begins(screen.getByRole('textbox', { name: '编辑笔记' }))).toBe(true);
  });

  it('what one selects in a note keeps to the note', async () => {
    await open((ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('A'), payload: { markdownContent: '读过' } })]);
    act(() => store().setSelectedBoxIds(['note']));
    const note = document.querySelector<HTMLElement>('[data-note-content]')!;
    const from = document.querySelectorAll('[data-selecting]');
    expect(from).toHaveLength(0);
    fireEvent.pointerDown(note.querySelector('p')!, { button: 0, isPrimary: true });
    expect([...document.querySelectorAll('[data-selecting]')]).toEqual([document.documentElement, note]);
    fireEvent.pointerUp(note.querySelector('p')!, { button: 0, isPrimary: true });
    expect(document.querySelectorAll('[data-selecting]')).toHaveLength(0);
    expect(store().ui.selectedBoxIds).toEqual(['note']);
  });

  it('let go beside the note, on the canvas, the note is still the one that is picked', async () => {
    await open((ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('A'), payload: { markdownContent: '读过' } })]);
    act(() => store().setSelectedBoxIds(['note']));
    const words = document.querySelector('[data-note-content] p')!;
    const pane = document.querySelector('.react-flow__pane')!;
    fireEvent.pointerDown(words, { button: 0, buttons: 1, isPrimary: true, clientX: 10, clientY: 10 });
    window.getSelection()!.collapse(words.firstChild, 0);
    fireEvent.pointerMove(pane, { buttons: 1, isPrimary: true, clientX: 400, clientY: 10 });
    window.getSelection()!.setBaseAndExtent(words.firstChild!, 0, words.firstChild!, 2);
    fireEvent.pointerUp(pane, { button: 0, isPrimary: true, clientX: 400, clientY: 10 });
    fireEvent.click(pane); // the browser sends it to what both places are in
    await settled();
    expect([store().ui.selectedBoxIds, window.getSelection()!.toString()]).toEqual([['note'], '读过']);
    fireEvent.click(pane); // one that is meant
    expect(store().ui.selectedBoxIds).toEqual([]);
  });

  it('whatever was picked is let go for it', async () => {
    await open();
    act(() => store().setSelectedBoxIds([cardId('A')]));
    await select(2, 'Detection');
    expect(store().ui.selectedBoxIds).toEqual([]);
  });

  it('Escape, a press somewhere else and another view let go of it', async () => {
    await open();
    const gone = () => expect([row(), shapes(2), window.getSelection()!.isCollapsed]).toEqual([null, [], true]);
    await select(2, 'Detection');
    key('Escape');
    await settled();
    gone();
    await select(2, 'Detection');
    await clickOn(3, 300, 300);
    gone();
    await select(2, 'Detection');
    act(() => store().setView('nested'));
    await settled();
    expect(row()).toBeNull();
    expect(window.getSelection()!.isCollapsed).toBe(true);
  });

  it('ends with the page it began on', async () => {
    await open();
    await select(2, 'Description', 'Next page', 3);
    await press('黄色');
    expect(added()).toMatchObject([{ payload: { quote: { page: 2, text: DESCRIBE.text } } }]);
    expect(shapes(3)).toEqual([]);
  });

  it('copies with the lines of the page', async () => {
    await open();
    await select(2, 'detect same', 'characterise');
    const copied = createEvent.copy(document.body);
    const setData = vi.fn();
    Object.assign(copied, { clipboardData: { setData } });
    fireEvent(document.body, copied);
    expect(setData).toHaveBeenCalledWith('text/plain', 'detect same points\nDescription: characterise');
    expect(copied.defaultPrevented).toBe(true);
  });
});

describe('what one does with them', () => {
  it('a colour marks them, as one step to undo', async () => {
    await open();
    await select(2, 'detect same', 'characterise');
    await press('绿色');
    const rects = [at(170, 120, 180, 20), at(60, 150, 250, 20)];
    expect(added()).toMatchObject([
      { type: 'highlight', payload: { color: 'green', quote: { text: 'detect same points Description: characterise', sourceId: 'src', page: 2, rects } } },
    ]);
    expect(shapes(2)).toEqual([shape('green', ...rects)]);
    expect(row()).toBeNull();
    expect(row('这处高亮')).toBeNull();
    act(() => store().undo());
    await settled();
    expect(added()).toEqual([]);
    expect(shapes(2)).toEqual([]);
  });

  it('a highlight takes the place of those it covers, and stays beside those it only touches', async () => {
    await open((ws) => [highlight(ws, 'inside', detection(), 'pink'), highlight(ws, 'across', onPage(2, 'points Description', at(290, 120, 60, 20), at(60, 150, 110, 20)), 'blue')]);
    await select(2, 'Detection', 'points');
    await press('黄色');
    expect(added().map((b) => [b.id === 'across' ? b.id : 'new', (b as HighlightBox).payload.color])).toEqual([['across', 'blue'], ['new', 'yellow']]);
  });

  it('批注 writes a note beside the page, as high as they stand, and marks them in its colour', async () => {
    await open();
    await select(2, 'Detection');
    await press('批注');
    const [note] = added() as NoteBox[];
    expect(note).toMatchObject({ type: 'note', homeId: null, page: { sourceId: 'src', page: 2 }, payload: { quote: detection() } });
    expect(note.page!.y).toBeCloseTo(120 / PAGE.h, 3);
    expect(store().ui.selectedBoxIds).toEqual([note.id]);
    expect(screen.getByRole('textbox', { name: '编辑笔记' })).toHaveFocus();
    expect(shapes(2)).toEqual([shape('orange', DETECTION)]);
    act(() => store().undo());
    expect(added()).toEqual([]);
  });

  it('what is written about words stands in the order of the words, wherever what is there already has come to stand', async () => {
    await open((ws) => [note(ws, 'first', detection(), 0.9), note(ws, 'last', onPage(2, 'each', at(330, 150, 30, 20)), 0.95)]);
    const write = async (words: string, button: string) => {
      await select(2, words);
      await press(button);
      fireEvent.change(document.activeElement!, { target: { value: words } });
      key('Escape');
      await settled();
      return added().at(-1)!.id;
    };
    const between = await write('Description', '追问');
    const top = await write('Point Features', '批注');
    const order = () => added().map((b) => b.id).sort((a, b) => onScreen(a).top - onScreen(b).top);
    expect(order()).toEqual([top, 'first', between, 'last']);
  });

  it('also where one stands higher than its own words do', async () => {
    await open((ws) => [note(ws, 'low', onPage(2, 'each', at(330, 150, 30, 20)), 0)]);
    await select(2, 'Detection');
    await press('批注');
    expect(onScreen(added()[1].id).top).toBeLessThan(onScreen('low').top);
  });

  it('what one writes comes into the window whole, which goes no further than that takes', async () => {
    const large = leftIn(paper(), 'read');
    large.workspace.views.read.viewport = { x: 24, y: 84, zoom: 1.3 };
    await openPaper(large);
    act(() => store().goTo({ kind: 'page', sourceId: 'src', page: 2 }));
    await waitFor(() => expect(wordsIn(2)).not.toBeNull());
    const before = viewport();
    await select(2, 'Detection');
    await press('批注');
    expect(Math.round(onScreen(added()[0].id).right)).toBe(933 - ROOM.side);
    expect(viewport()).toMatchObject({ y: before.y, zoom: 1.3 });
  });

  it('on a dark ground, where a highlighter that darkens would not be seen, they are lit instead', async () => {
    const dark = { drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray([40, 40, 40, 255, 40, 40, 40, 255, 255, 255, 255, 255]) }) };
    HTMLCanvasElement.prototype.getContext = (() => dark) as never;
    await open();
    await select(2, 'Detection');
    const lit = () => [...page(2).querySelectorAll('[data-over="screen"] path')].map((p) => [p.getAttribute('fill'), p.getAttribute('d')]);
    expect([shapes(2), lit()]).toEqual([[], [['var(--sk-blue-on)', pathOf([DETECTION], PAGE)]]]);
    await press('绿色');
    expect(added()).toMatchObject([{ payload: { quote: { text: 'Detection', onDark: true } } }]);
    expect([shapes(2), lit()]).toEqual([[], [['var(--sk-green-on)', pathOf([DETECTION], PAGE)]]]);
  });

  it('N does the same', async () => {
    await open();
    await select(2, 'Detection');
    key('n');
    await settled();
    expect(added()).toMatchObject([{ type: 'note', payload: { quote: { text: 'Detection' } } }]);
    expect(row()).toBeNull();
  });

  it('追问 asks about them: a dotted line under them', async () => {
    await open();
    await select(2, 'Detection');
    await press('追问');
    const [qa] = added() as QABox[];
    expect(qa).toMatchObject({ type: 'qa', page: { page: 2 }, payload: { quote: detection(), parentQABoxId: null } });
    expect(screen.getByRole('textbox', { name: '追问内容' })).toHaveFocus();
    expect(shapes(2)).toEqual([]);
    expect(page(2).querySelector('.mx-asked-line')!.getAttribute('d')).toBe(underOf([DETECTION], PAGE));
  });
});

describe('with Escape', () => {
  const field = () => document.activeElement as HTMLTextAreaElement;
  const writing = (text: string) => fireEvent.change(field(), { target: { value: text } });

  it('a note that was just made goes away again when nothing is written in it, and the highlight it was made of is back', async () => {
    await open((ws) => [highlight(ws, 'marked', detection(), 'green')]);
    await clickOn(2, 100, 130);
    await press('批注', '这处高亮');
    expect(added().map((b) => b.type)).toEqual(['note']);
    key('Escape');
    await settled();
    expect(added().map((b) => b.type)).toEqual(['highlight']);
    expect(store().canUndo()).toBe(false);
  });

  it('so does a question; one that is written stays, to be asked later', async () => {
    await open();
    await select(2, 'Detection');
    await press('追问');
    key('Escape');
    await settled();
    expect(added()).toEqual([]);
    await select(2, 'Description');
    await press('追问');
    writing('为什么？');
    key('Escape');
    await settled();
    expect(added()).toMatchObject([{ type: 'qa', payload: { draft: '为什么？' } }]);
    expect(document.activeElement).toBe(document.body);
  });

  it('an empty one stays when something else was done since', async () => {
    await open();
    await select(2, 'Detection');
    await press('批注');
    act(() => store().updateBoxPayload<'note'>(added()[0].id, { colorTheme: 'pink' }));
    key('Escape');
    await settled();
    expect(added()).toMatchObject([{ type: 'note', payload: { colorTheme: 'pink' } }]);
  });
});

describe('words that are marked', () => {
  const three = (ws: string): CanvasBox[] => [
    highlight(ws, 'marked', detection(), 'green'),
    createBox({ type: 'note', workspaceId: ws, id: 'note', page: { sourceId: 'src', page: 5, y: 0.2 }, payload: { markdownContent: '考过', colorTheme: 'pink', quote: onPage(2, 'Point', at(40, 30, 100, 28)) } }),
    createBox({ type: 'qa', workspaceId: ws, id: 'qa', page: { sourceId: 'src', page: 2, y: 0.3 }, payload: { quote: onPage(2, 'Description', at(60, 150, 110, 20)) } }),
  ];
  const mark = (name: string) => within(page(2)).getByRole('button', { name });

  it('a click on a highlight has the same buttons: another colour, and away with it', async () => {
    await open(three);
    await clickOn(2, 100, 130);
    expect(store().ui.selectedBoxIds).toEqual(['marked']);
    expect(mark('高亮「Detection」')).toHaveAttribute('data-lit', 'true');
    expect(within(row('这处高亮')!).getByRole('radio', { name: /绿色/ })).toBeChecked();
    await press('蓝色', '这处高亮');
    expect(shapes(2)).toContainEqual(shape('blue', DETECTION));
    expect(row('这处高亮')).toBeInTheDocument();
    key('Backspace');
    await settled();
    expect(added().map((b) => b.id)).toEqual(['note', 'qa']);
    expect(row('这处高亮')).toBeNull();
  });

  it('a note written about a highlight takes its words and its colour; a question leaves it there', async () => {
    await open((ws) => [highlight(ws, 'marked', detection(), 'green')]);
    await clickOn(2, 100, 130);
    await press('追问', '这处高亮');
    expect(added().map((b) => b.type)).toEqual(['highlight', 'qa']);
    await clickOn(2, 100, 130);
    await press('批注', '这处高亮');
    expect(added().map((b) => b.type)).toEqual(['qa', 'note']);
    expect(added()[1]).toMatchObject({ payload: { colorTheme: 'green', quote: detection() } });
    act(() => store().undo());
    expect(added().map((b) => b.type)).toEqual(['highlight', 'qa']);
  });

  it('N does the same for a highlight that is picked, and writes one note only', async () => {
    await open((ws) => [highlight(ws, 'marked', detection(), 'green')]);
    await clickOn(2, 100, 130);
    key('n');
    await settled();
    expect(added()).toMatchObject([{ type: 'note', payload: { colorTheme: 'green', quote: detection() } }]);
    expect(added()).toHaveLength(1);
  });

  it('a click on the words of a note or a question picks it, and brings it before one\'s eyes', async () => {
    await open(three);
    await clickOn(2, 100, 160);
    expect(store().ui.selectedBoxIds).toEqual(['qa']);
    expect(onScreen('note').top).toBeGreaterThan(920);
    await clickOn(2, 60, 40);
    expect(store().ui.selectedBoxIds).toEqual(['note']);
    expect(onScreen('note').top).toBeLessThan(800);
  });

  it('a click on nothing lets go of what is picked', async () => {
    await open(three);
    await clickOn(2, 100, 130);
    await clickOn(2, 400, 350);
    expect(store().ui.selectedBoxIds).toEqual([]);
  });

  it('whichever of the two one points at, the words and the block light up together', async () => {
    await open(three);
    const block = document.querySelector<HTMLElement>('.mx-block[data-box-id="qa"]')!;
    const words = mark('追问「Description」');
    pointOn(2, 100, 160);
    expect([block.dataset.lit, words.getAttribute('data-lit'), page(2).dataset.on]).toEqual(['true', 'true', 'mark']);
    pointOn(2, 400, 350);
    expect([block.dataset.lit, words.getAttribute('data-lit'), page(2).dataset.on]).toEqual(['false', 'false', undefined]);
    fireEvent.pointerEnter(block);
    expect(words).toHaveAttribute('data-lit', 'true');
    fireEvent.pointerLeave(block);
    expect(words).toHaveAttribute('data-lit', 'false');
  });

  it('they can be picked with the keyboard', async () => {
    await open(three);
    mark('高亮「Detection」').focus();
    key('Enter');
    expect(store().ui.selectedBoxIds).toEqual(['marked']);
  });

  describe('in the original of a card, where one does not see the page', () => {
    const inOriginal = (text: string, more: Partial<PageQuote> = {}): PageQuote => ({ ...onPage(2, text), rects: [], ...more });
    const places = () => (added() as HighlightBox[]).map((b) => [(b.payload.quote as PageQuote).page, (b.payload.quote as PageQuote).rects]);

    it('are found on it when it is drawn, by what stands around them; that is nothing to undo', async () => {
      writeOn(2, { text: 'points first', x: 60, y: 60, w: 120, h: 20 }, DETECT, DESCRIBE);
      await open((ws) => [highlight(ws, 'h', inOriginal('points', { before: 'Detection: detect same ', after: ' Description' }))]);
      const there = at(290, 120, 60, 20);
      await waitFor(() => expect(places()).toEqual([[2, [there]]]));
      expect(shapes(2)).toEqual([shape('yellow', there)]);
      expect(store().canUndo()).toBe(false);
    });

    it('so are the words of a note that is written there', async () => {
      await open();
      act(() => void addAbout('note', inOriginal('Detection', { after: ': detect same points' }), { home: store().snapshot!.boxes[0] }));
      await waitFor(() => expect(added()).toMatchObject([{ type: 'note', payload: { quote: { rects: [DETECTION] } } }]));
      act(() => store().undo());
      expect(added()).toEqual([]);
    });

    it('on the next page, when the paragraph goes on there', async () => {
      writeOn(3, { text: 'and the next page goes on with it', x: 40, y: 30, w: 330, h: 20 });
      await open((ws) => [highlight(ws, 'h', inOriginal('the next page goes on', { before: 'same points, and ', after: ' with it' }))]);
      await waitFor(() => expect(places()).toEqual([[3, [at(80, 30, 210, 20)]]]));
      expect(shapes(2)).toEqual([]);
      expect(shapes(3)).toHaveLength(1);
    });

    it('nowhere, when only the same word stands there with other words around it', async () => {
      await open((ws) => [highlight(ws, 'h', inOriginal('points', { before: 'the robot first reaches ', after: ' of contact' })), highlight(ws, 'gone', inOriginal('nowhere at all'))]);
      await settled();
      expect(places()).toEqual([[2, []], [2, []]]);
      expect(shapes(2)).toEqual([]);
    });
  });
});

describe('a piece of the page that is framed', () => {
  const frame = async (from: [number, number], to: [number, number], n = 2) => {
    fireEvent.click(within(page(n)).getByRole('button', { name: '框选' }));
    const over = await waitFor(() => page(n).querySelector<HTMLElement>('.mx-framing')!);
    const { left, top } = page(n).getBoundingClientRect();
    const place = ([x, y]: [number, number]) => ({ clientX: left + x * viewport().zoom, clientY: top + y * viewport().zoom, isPrimary: true, button: 0 });
    fireEvent.pointerDown(over, place(from));
    fireEvent.pointerMove(over, { ...place(to), buttons: 1 });
    fireEvent.pointerUp(over, place(to));
    fireEvent.click(page(n), place(to)); // the browser sends it to what is still there
    await act(() => new Promise<void>((r) => setTimeout(r)));
  };
  const frames = () => [...page(2).querySelectorAll('.mx-page-frame')].map((p) => p.getAttribute('d'));

  it('a formula or a figure: what is drawn around is marked, with the words that are in it', async () => {
    await open();
    await frame([50, 110], [370, 180]);
    const framed = at(50, 110, 320, 70);
    expect(frames()).toEqual([pathOf([framed], PAGE)]);
    expect(within(row()!).getAllByRole('button').map((b) => b.textContent)).toEqual(['批注', '追问']);
    await press('绿色');
    expect(added()).toMatchObject([
      { type: 'highlight', payload: { color: 'green', quote: { region: true, page: 2, rects: [framed], text: 'Detection: detect same points Description: characterise each' } } },
    ]);
    expect(frames()).toEqual([pathOf([framed], PAGE)]);
    expect(shapes(2)).toEqual([]); // the words in it are not marked one by one
    expect(page(2).querySelector('.mx-framing')).toBeNull();
  });

  it('from whichever corner, and no further than the page', async () => {
    await open();
    await frame([700, 600], [400, 300]);
    expect(frames()).toEqual([pathOf([at(400, 300, 240, 180)], PAGE)]);
  });

  it('asks about it; a press in it picks what it belongs to', async () => {
    await open();
    await frame([400, 300], [500, 400]);
    await press('追问');
    expect(added()).toMatchObject([{ type: 'qa', page: { page: 2 }, payload: { quote: { region: true, text: '' } } }]);
    act(() => store().setSelectedBoxIds([]));
    await clickOn(2, 450, 350);
    expect(store().ui.selectedBoxIds).toEqual([added()[0].id]);
  });

  it('a highlight on words in it stays', async () => {
    await open((ws) => [highlight(ws, 'marked', detection(), 'green')]);
    await frame([50, 110], [370, 180]);
    await press('黄色');
    expect(added().map((b) => b.type)).toEqual(['highlight', 'highlight']);
    await clickOn(2, 100, 130);
    expect(store().ui.selectedBoxIds).toEqual(['marked']); // the smaller one
  });

  it('a click frames nothing, Escape gives it up', async () => {
    await open();
    await frame([50, 110], [52, 111]);
    expect([row(), page(2).querySelector('.mx-framing')]).toEqual([null, null]);
    fireEvent.click(within(page(2)).getByRole('button', { name: '框选' }));
    expect(page(2).querySelector('.mx-framing')).not.toBeNull();
    key('Escape');
    expect(page(2).querySelector('.mx-framing')).toBeNull();
  });
});

describe('the page in the drawer', () => {
  it('has the same marks, to be looked at', async () => {
    await open((ws) => [highlight(ws, 'marked', detection(), 'green'), createBox({ type: 'qa', workspaceId: ws, id: 'qa', page: { sourceId: 'src', page: 2, y: 0.3 }, payload: { quote: onPage(2, 'Description', at(60, 150, 110, 20)) } })]);
    render(<PdfDrawer top={74} bottom={74} />);
    act(() => store().openPdfPreview('src', 2));
    const drawer = await screen.findByRole('dialog', { name: /原文 PDF/ });
    expect([...drawer.querySelectorAll('[data-over="multiply"] path')].map((p) => [p.getAttribute('fill'), p.getAttribute('d')])).toEqual([shape('green', DETECTION)]);
    expect(drawer.querySelectorAll('.mx-asked-line')).toHaveLength(1);
    expect(within(drawer).queryByRole('button', { name: /「/ })).toBeNull();
    expect(drawer.querySelector('[data-words]')).toBeNull();
    act(() => store().openPdfPreview('src', 3));
    await settled();
    expect(drawer.querySelectorAll('svg path[fill]')).toHaveLength(0);
  });
});

describe('words one is led to', () => {
  const flash = (n = 2) => page(n).querySelector('.mx-flash');

  it('light up', async () => {
    await open();
    expect(flash()).toBeNull();
    act(() => goToWords(detection()));
    await settled();
    expect(flash()!.getAttribute('d')).toBe(pathOf([DETECTION], PAGE));
  });

  it('once: not again when their page comes back into the window', async () => {
    const shown = await open();
    act(() => goToWords(detection()));
    await settled();
    act(() => store().setView('nested'));
    await settled();
    act(() => store().setView('read'));
    await settled();
    expect(shown.container.querySelector('.mx-flash')).toBeNull();
  });

  it('when only their page is known they are looked for, by what stands around them', async () => {
    writeOn(2, { text: 'points first', x: 60, y: 60, w: 120, h: 20 }, DETECT);
    await open();
    act(() => goToWords({ ...onPage(2, 'points'), rects: [], before: 'detect same ' }));
    await waitFor(() => expect(flash()?.getAttribute('d')).toBe(pathOf([at(290, 120, 60, 20)], PAGE)));
    act(() => goToWords({ ...onPage(2, 'points'), rects: [], after: ' first' }));
    await waitFor(() => expect(flash()?.getAttribute('d')).toBe(pathOf([at(60, 60, 60, 20)], PAGE)));
  });

  it('on the next page, when their paragraph goes on there', async () => {
    await open();
    act(() => goToWords({ ...onPage(2, 'Next page'), rects: [] }));
    await waitFor(() => expect(flash(3)?.getAttribute('d')).toBe(pathOf([at(40, 30, 90, 20)], PAGE)));
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: { page: 3 } });
  });
});
