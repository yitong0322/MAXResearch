// Pages with words at known places, for tests of selecting and marking them: the file as pdf.js gives it, the browser that
// laid them out (here nothing has a place), and the mouse that selects them. At the top of a test file:
//   vi.mock('pdfjs-dist', async () => (await import('<path>/helpers/pageText')).pdfjsWithWords());
import { act, fireEvent } from '@testing-library/react';
import { clearPdfCache } from '../../src/web/components/pdf/pdfLoader';
import { onScreen, settled, viewport } from './canvas';

/** Words and where they stand on a page 640 wide and 480 high; all letters are equally wide. */
export interface Words { text: string; x: number; y: number; w: number; h: number }
export const PAGE = { w: 640, h: 480 };

const written = new Map<number, Words[]>();
/** Which words a part of the text layer is: the same sign can stand in front of several lines. */
const laidOut = new WeakMap<Element, Words>();
/** The words of a page, in the order the file has them. */
export const writeOn = (page: number, ...words: Words[]) => void written.set(page, words);
export function blankPages() {
  written.clear();
  clearPdfCache();
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
}

export function pdfjsWithWords() {
  const getPage = async (n: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: PAGE.w * scale, height: PAGE.h * scale, scale, rotation: 0 }),
    streamTextContent: () => written.get(n) ?? [],
    // from the foot of the page up, and from the line the letters stand on
    getTextContent: async () => ({ items: (written.get(n) ?? []).map(({ text, x, y, w, h }) => ({ str: text, width: w, height: h, transform: [h, 0, 0, h, x, PAGE.h - y - h * 0.8] })) }),
    render: () => ({ promise: Promise.resolve(), cancel() {} }),
  });
  class TextLayer {
    readonly textDivs: HTMLElement[] = [];
    constructor(private readonly from: { textContentSource: Words[]; container: HTMLElement }) {}
    async render() {
      for (const words of this.from.textContentSource) {
        const span = document.createElement('span');
        span.textContent = words.text;
        laidOut.set(span, words);
        this.textDivs.push(span);
        this.from.container.append(span, document.createElement('br'));
      }
    }
    cancel() {}
  }
  return { GlobalWorkerOptions: {}, getDocument: () => ({ promise: Promise.resolve({ numPages: 20, getPage }), destroy() {} }), TextLayer };
}

// ---- the browser
const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON: () => null }) as DOMRect;
/** The page something is on, where that is in the window, and the words it is. */
function seen(of: Node) {
  const el = of instanceof Element ? of : of.parentElement;
  const node = el?.closest<HTMLElement>('.react-flow__node');
  const n = Number(node?.querySelector<HTMLElement>('.mx-page')?.dataset.page);
  if (!node || !n) return null;
  return { at: onScreen(node.dataset.id!), zoom: viewport().zoom, words: laidOut.get(el!) ?? written.get(n)?.find((w) => w.text === of.textContent) };
}
const nowhere = Element.prototype.getBoundingClientRect;
Element.prototype.getBoundingClientRect = function (this: Element) {
  const page = seen(this);
  if (page && this.matches('.mx-page, .mx-framing, [data-words]')) return rect(page.at.left, page.at.top, page.at.right - page.at.left, page.at.bottom - page.at.top);
  if (!page?.words) return nowhere.call(this);
  const { at, zoom, words: w } = page;
  return rect(at.left + w.x * zoom, at.top + w.y * zoom, w.w * zoom, w.h * zoom);
};
Range.prototype.getClientRects = function (this: Range) {
  const page = seen(this.startContainer);
  if (!page?.words) return [] as never;
  const { at, zoom, words: w } = page;
  const letter = w.w / w.text.length;
  return [rect(at.left + (w.x + letter * this.startOffset) * zoom, at.top + w.y * zoom, letter * (this.endOffset - this.startOffset) * zoom, w.h * zoom)] as never;
};

// ---- the mouse
/** What can be selected of a page, or of the original of a card without pages. */
/** What can be selected of a page, or of the original of a card without pages, or of what a card says. */
export const wordsIn = (place: number | string) =>
  typeof place === 'number'
    ? document.querySelector<HTMLElement>(`.mx-page[data-page="${place}"] [data-words]`)
    : document.querySelector<HTMLElement>(`.react-flow__node[data-id="${place}"] [data-words], .react-flow__node[data-id="${place}"] [data-written]`);
export function textsIn(words: Element): Text[] {
  const walk = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  const all: Text[] = [];
  while (walk.nextNode()) all.push(walk.currentNode as Text);
  return all;
}
function find(place: number | string, text: string): [node: Text, at: number] {
  const node = textsIn(wordsIn(place)!).find((t) => t.data.includes(text));
  if (!node) throw new Error(`"${text}" cannot be found there`);
  return [node, node.data.indexOf(text)];
}
type At = [node: Text, at: number];
let pressed: At | null = null;
let pointer = { clientX: 0, clientY: 0 };
/** Where a letter begins in the window. The words of a file without pages have no place here: any will do, one for each. */
function placeOf([node, at]: At) {
  const range = document.createRange();
  range.setStart(node, at);
  range.setEnd(node, at);
  const [r] = range.getClientRects();
  return r ? { clientX: r.left, clientY: r.top + r.height / 2 } : { clientX: at * 8, clientY: 20 * textsIn(document.body).indexOf(node) };
}
const selected = () => act(async () => void document.dispatchEvent(new Event('selectionchange')));

/** Presses where some words begin, … */
export async function pressOn(place: number | string, words: string) {
  pressed = find(place, words);
  pointer = placeOf(pressed);
  fireEvent.pointerDown(pressed[0].parentElement!, { button: 0, buttons: 1, isPrimary: true, ...pointer });
  window.getSelection()!.collapse(...pressed);
  await selected();
}
/** … moves to where others end, … With `anew` the browser forgets where one pressed, as Chrome does now and then: it
 * begins a new selection at every move. */
export async function moveTo(place: number | string, words: string, { anew = false } = {}) {
  const [node, at] = find(place, words);
  const to: At = [node, at + words.length];
  pointer = placeOf(to);
  fireEvent.pointerMove(node.parentElement!, { buttons: 1, isPrimary: true, ...pointer });
  if (anew) window.getSelection()!.collapse(...to);
  else window.getSelection()!.setBaseAndExtent(...pressed!, ...to);
  await selected();
}
/** … or to a place beside the page, in its own pixels. There the browser goes by what stands before what in the document,
 * not by where it is: to the first word. */
export async function moveOut(page: number, x: number, y: number) {
  const { left, top } = wordsIn(page)!.getBoundingClientRect();
  pointer = { clientX: left + x * viewport().zoom, clientY: top + y * viewport().zoom };
  fireEvent.pointerMove(document.body, { buttons: 1, isPrimary: true, ...pointer });
  window.getSelection()!.setBaseAndExtent(...pressed!, textsIn(wordsIn(page)!)[0], 0);
  await selected();
}
/** … and lets go. */
export async function release(times = 1) {
  const on = pressed![0].parentElement!;
  fireEvent.pointerUp(on, { button: 0, isPrimary: true, ...pointer });
  fireEvent.click(on, { detail: times, ...pointer });
  await selected();
  await settled();
}
export async function select(place: number | string, from: string, to = from, inPlace = place) {
  await pressOn(place, from);
  await moveTo(inPlace, to);
  await release();
}
/** A click on a place of a page, in its own pixels. */
export async function clickOn(page: number, x: number, y: number) {
  const el = document.querySelector<HTMLElement>(`.mx-page[data-page="${page}"]`)!;
  const { left, top } = el.getBoundingClientRect();
  const at = { clientX: left + x * viewport().zoom, clientY: top + y * viewport().zoom };
  fireEvent.pointerDown(el, { ...at, button: 0, isPrimary: true });
  fireEvent.pointerUp(el, { ...at, button: 0, isPrimary: true });
  fireEvent.click(el, at);
  await settled();
}
export function pointOn(page: number, x: number, y: number) {
  const el = document.querySelector<HTMLElement>(`.mx-page[data-page="${page}"]`)!;
  const { left, top } = el.getBoundingClientRect();
  fireEvent.pointerMove(el, { clientX: left + x * viewport().zoom, clientY: top + y * viewport().zoom });
}
