// 双语对照 in 通读: beside each page stands the Chinese of what it says, sentence by sentence, under the card that says it,
// and one points at a sentence in either language to see it in the other.
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

vi.mock('pdfjs-dist', async () => (await import('../../helpers/pageText')).pdfjsWithWords());
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import type { FoldBox, WorkspaceSnapshot } from '../../../src/shared/types';
import { api } from '../../../src/web/api/client';
import { resetTranslations } from '../../../src/web/components/shared/translations';
import { pathOf } from '../../../src/web/utils/pageWords';
import { ROOM } from '../../../src/web/views/stage';
import { onScreen, openPaper, piece, settled, store, viewport } from '../../helpers/canvas';
import { cardId, makePaper } from '../../helpers/paper';
import { blankPages, PAGE, wordsIn, writeOn, type Words } from '../../helpers/pageText';

const FIND: Words = { text: 'Detection finds the same points.', x: 60, y: 120, w: 320, h: 20 };
const TELL: Words = { text: 'Description characterises each of them.', x: 60, y: 150, w: 390, h: 20 };
const GO_ON: Words = { text: 'And it goes on to the next page here.', x: 60, y: 40, w: 370, h: 20 };
const ENGLISH = [FIND, TELL, GO_ON].map((w) => w.text).join(' ');
const CHINESE = ['检测找出相同的点。', '描述刻画其中每一个。', '它在下一页接着说。'];

let translate: MockInstance<typeof api.translate>;
beforeEach(() => {
  blankPages();
  writeOn(2, FIND, TELL);
  writeOn(3, GO_ON);
  resetTranslations();
  translate = vi.spyOn(api, 'translate').mockImplementation(async (_, { boxId, paragraphIndexes }) => {
    const box = store().snapshot!.boxes.find((b) => b.id === boxId) as FoldBox;
    const filled = (paragraphIndexes ?? []).map((i) => ({ paragraphIndex: i, sentences: box.payload.paragraphs[i].sentences.map((s, j) => ({ ...s, zhAssist: CHINESE[j] ?? `译文 ${j}` })) }));
    return { box, filled };
  });
});

function paper({ compare = true, translated = true } = {}): WorkspaceSnapshot {
  const p = makePaper({ pageCount: 20, tree: [{ title: 'A', pages: [2, 2], text: [ENGLISH] }, { title: 'B', pages: [15, 16] }] });
  p.workspace.bilingualGlobal = compare;
  if (translated) {
    const a = p.boxes.find((b) => b.id === cardId('A')) as FoldBox;
    a.payload.paragraphs[0].sentences = a.payload.paragraphs[0].sentences.map((s, j) => ({ ...s, zhAssist: CHINESE[j] }));
  }
  return p;
}

async function open(p: WorkspaceSnapshot) {
  const shown = await openPaper(p);
  await waitFor(() => expect(wordsIn(2)).not.toBeNull());
  return shown;
}

const card = () => piece(cardId('A'))!;
/** The Chinese of what card A says on page 2. */
const zh = () => piece(`zh:${cardId('A')}:2`);
const chinese = () => [...(zh()?.querySelectorAll<HTMLElement>('[data-zh-sentence]') ?? [])];
const page = (n: number) => document.querySelector<HTMLElement>(`.mx-page[data-page="${n}"]`)!;
/** The English that is lit on a page. */
const lit = (n: number) => page(n).querySelector('.mx-said')?.getAttribute('d') ?? null;
/** Fractions of the page, from its pixels. */
const at = ({ x, y, w, h }: Words) => {
  const part = (v: number, of: number) => Math.round((v / of) * 10_000) / 10_000;
  return { x: part(x, PAGE.w), y: part(y, PAGE.h), w: part(w, PAGE.w), h: part(h, PAGE.h) };
};

describe('the Chinese beside the pages', () => {
  it('stands under the card that says it, sentence by sentence, as wide as the card, which is wider for it', async () => {
    await open(paper());
    expect(chinese().map((s) => s.textContent)).toEqual(CHINESE);
    expect(onScreen(zh()!.dataset.id!).top).toBeGreaterThan(onScreen(cardId('A')).bottom);
    expect([parseFloat(card().style.width), parseFloat(zh()!.style.width)]).toEqual([480, 480]);
    expect(translate).not.toHaveBeenCalled(); // it has it already
  });

  it('without 双语对照 there is nothing of it', async () => {
    await open(paper({ compare: false }));
    expect(zh()).toBeNull();
    expect(parseFloat(card().style.width)).toBe(296);
  });

  it('what is not translated yet is asked for once the card comes near, and stands there when it comes; for cards far away nothing is asked', async () => {
    let answer = () => {};
    translate.mockImplementationOnce(async (_, { boxId, paragraphIndexes }) => {
      await new Promise<void>((r) => (answer = r));
      const box = store().snapshot!.boxes.find((b) => b.id === boxId) as FoldBox;
      return { box, filled: (paragraphIndexes ?? []).map((i) => ({ paragraphIndex: i, sentences: box.payload.paragraphs[i].sentences.map((s, j) => ({ ...s, zhAssist: CHINESE[j] })) })) };
    });
    await open(paper({ translated: false }));
    expect(translate).toHaveBeenCalledTimes(1);
    expect(translate).toHaveBeenCalledWith('ws_paper', { boxId: cardId('A'), paragraphIndexes: [0] });
    expect(zh()!.textContent).toBe('翻译中…'); // said once for the paragraph, not for each of its sentences
    await act(async () => answer());
    await settled();
    expect(chinese().map((s) => s.textContent)).toEqual(CHINESE);
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it('what cannot be had says so in the card, and is asked for again only when one says so', async () => {
    translate.mockRejectedValueOnce(new Error('no model'));
    await open(paper({ translated: false }));
    const problem = await within(zh()!).findByRole('status');
    expect(problem).toHaveTextContent('译文没取到：no model');
    expect(translate).toHaveBeenCalledTimes(1);
    fireEvent.click(within(problem).getByRole('button', { name: '重试翻译' }));
    await waitFor(() => expect(chinese().map((s) => s.textContent)).toEqual(CHINESE));
    expect(translate).toHaveBeenCalledTimes(2);
  });

  it('turned on and off, the window stays as wide as pages and cards, and the page one reads stays where it is', async () => {
    await open(paper({ compare: false }));
    act(() => store().goTo({ kind: 'page', sourceId: 'src', page: 3 }));
    await settled();
    expect(viewport().zoom).toBeCloseTo(885 / 988, 3);
    act(() => store().setBilingualGlobal(true));
    await settled();
    expect(viewport().zoom).toBeCloseTo(885 / 1172, 3);
    expect(onScreen('page:src:3').top).toBeCloseTo(ROOM.top, 0);
    act(() => store().setBilingualGlobal(false));
    await settled();
    expect(viewport().zoom).toBeCloseTo(885 / 988, 3);
    expect(onScreen('page:src:3').top).toBeCloseTo(ROOM.top, 0);
  });
});

describe('pointing at a sentence', () => {
  it('in Chinese lights it in English on the page, also where it goes on to the next page', async () => {
    await open(paper());
    const [, tell, goOn] = chinese();
    fireEvent.pointerEnter(tell);
    expect(tell).toHaveAttribute('data-sync', 'on');
    expect(lit(2)).toBe(pathOf([at(TELL)], PAGE));
    fireEvent.pointerLeave(tell);
    expect(lit(2)).toBeNull();
    expect(tell).not.toHaveAttribute('data-sync');
    await waitFor(() => expect(wordsIn(3)).not.toBeNull());
    fireEvent.pointerEnter(goOn);
    expect(lit(3)).toBe(pathOf([at(GO_ON)], PAGE));
    expect(lit(2)).toBeNull();
    fireEvent.pointerLeave(goOn);
    fireEvent.pointerEnter(tell, { buttons: 1 }); // selecting the Chinese: what is selected shows, nothing else
    expect(lit(2)).toBeNull();
    expect(tell).not.toHaveAttribute('data-sync');
  });

  it('in English on the page lights it there and in Chinese', async () => {
    await open(paper());
    const [find, tell] = chinese();
    const { left, top } = page(2).getBoundingClientRect();
    const z = viewport().zoom;
    fireEvent.pointerMove(page(2), { clientX: left + 100 * z, clientY: top + 130 * z });
    expect(find).toHaveAttribute('data-sync', 'on');
    expect(lit(2)).toBe(pathOf([at(FIND)], PAGE));
    fireEvent.pointerMove(page(2), { clientX: left + 100 * z, clientY: top + 158 * z });
    expect([find.dataset.sync, tell.dataset.sync]).toEqual([undefined, 'on']);
    fireEvent.pointerMove(page(2), { clientX: left + 600 * z, clientY: top + 400 * z }); // beside the words
    expect(lit(2)).toBeNull();
    fireEvent.pointerMove(page(2), { clientX: left + 100 * z, clientY: top + 130 * z, buttons: 1 }); // selecting
    expect(lit(2)).toBeNull();
  });

  it('what goes away from under the pointer is not lit when it comes back', async () => {
    await open(paper());
    fireEvent.pointerEnter(chinese()[1]);
    expect(lit(2)).not.toBeNull();
    act(() => store().setBilingualGlobal(false)); // with the keyboard, the pointer still where it was
    await settled();
    act(() => store().setBilingualGlobal(true));
    await settled();
    expect(lit(2)).toBeNull();
    expect(chinese().some((s) => s.dataset.sync)).toBe(false);
  });
});
