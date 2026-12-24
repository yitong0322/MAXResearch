// What the user marked in the words of the paper, right where those words stand.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox } from '../../../src/shared/factories';
import type { TextQuote } from '../../../src/shared/types';
import { goToWords } from '../../../src/web/store/uncover';
import { openPaper, settled, store } from '../../helpers/canvas';
import { cardId, highlight, makePaper } from '../../helpers/paper';
import { select } from '../../helpers/pageText';

describe('in a file without pages', () => {
  const quote = (text: string, start: number): TextQuote => ({ text, boxId: cardId('A'), ranges: [{ paragraphIndex: 0, start, end: start + text.length }] });
  const paper = () =>
    makePaper({
      kind: 'arxiv',
      pageCount: null,
      tree: [{ title: 'A', text: ['两个特征值都很大时，这里是角点。', '第二段'] }],
      extras: (ws) => [
        highlight(ws, 'marked', quote('两个特征值', 0), 'green'),
        createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('A'), payload: { markdownContent: '考过', colorTheme: 'pink', quote: quote('特征值都很大', 2) } }),
        createBox({ type: 'qa', workspaceId: ws, id: 'qa', homeId: cardId('A'), payload: { quote: quote('角点', 13) } }),
      ],
    });
  const parts = () => [...document.querySelectorAll<HTMLElement>('.mx-original [data-paragraph-index="0"] span')].map((s) => [s.textContent, s.style.background, s.className]);

  it('it is marked in the text: in its colour, the last one on top; the words of a question are underlined', async () => {
    await openPaper(paper());
    const [green, pink] = ['green', 'pink'].map((c) => `var(--sk-${c}-mid)`);
    expect(parts()).toEqual([['两个', green, ''], ['特征值', pink, ''], ['都很大', pink, ''], ['时，这里是', '', ''], ['角点', '', 'mx-asked'], ['。', '', '']]);
    act(() => store().removeBoxes(['note', 'qa']));
    await settled();
    expect(parts()).toEqual([['两个特征值', green, ''], ['都很大时，这里是角点。', '', '']]);
  });

  const text = `text:${cardId('A')}`;
  const row = (name = '选中的字') => screen.queryByRole('toolbar', { name });
  const press = async (button: string, name?: string) => {
    fireEvent.click(within(row(name)!).getByRole(/色$/.test(button) ? 'radio' : 'button', { name: /色$/.test(button) ? new RegExp(`${button}）?$`) : button }));
    await settled();
  };
  const added = () => store().snapshot!.boxes.filter((b) => b.type !== 'fold' && !['marked', 'note', 'qa'].includes(b.id));

  it('one selects in the text as on a page: over its paragraphs, without the spaces at the ends', async () => {
    await openPaper(paper());
    await select(text, '这里是', '第二');
    await press('蓝色');
    expect(added()).toMatchObject([
      { type: 'highlight', payload: { color: 'blue', quote: { text: '这里是角点。第二', boxId: cardId('A'), ranges: [{ paragraphIndex: 0, start: 10, end: 16 }, { paragraphIndex: 1, start: 0, end: 2 }] } } },
    ]);
    expect(row()).toBeNull();
  });

  it('a note about them stands with the card', async () => {
    await openPaper(paper());
    await select(text, '第二段');
    await press('批注');
    expect(added()).toMatchObject([{ type: 'note', homeId: cardId('A'), page: null, payload: { quote: { text: '第二段' } } }]);
    expect(screen.getByRole('textbox', { name: '编辑笔记' })).toHaveFocus();
  });

  it('a click on marked words picks what marks the fewest of them', async () => {
    await openPaper(paper());
    fireEvent.click(screen.getAllByRole('button', { name: '高亮「两个特征值」' })[0]);
    await settled();
    expect(store().ui.selectedBoxIds).toEqual(['marked']);
    await press('紫色', '这处高亮');
    expect(store().snapshot!.boxes.find((b) => b.id === 'marked')).toMatchObject({ payload: { color: 'purple' } });
    fireEvent.click(screen.getByRole('button', { name: '追问「角点」' }));
    await settled();
    expect(store().ui.selectedBoxIds).toEqual(['qa']);
    const block = document.querySelector<HTMLElement>('.mx-block[data-box-id="note"]')!;
    fireEvent.pointerEnter(block);
    expect([...document.querySelectorAll<HTMLElement>('[data-marks~="note"]')].map((s) => [s.textContent, s.dataset.lit])).toEqual([['特征值', 'true'], ['都很大', 'true']]);
  });

  it('a formula is taken whole, as the original has it', async () => {
    await openPaper(makePaper({ kind: 'arxiv', pageCount: null, tree: [{ title: 'A', text: ['The threshold $\\lambda_t$ decides it.'] }] }));
    const words = document.querySelector<HTMLElement>('.mx-original [data-paragraph-index="0"]')!;
    const formula = words.querySelector('[data-atomic]')!;
    fireEvent.pointerDown(words.firstElementChild!, { button: 0, buttons: 1, isPrimary: true, clientX: 10, clientY: 10 });
    const inside = document.createTreeWalker(formula, NodeFilter.SHOW_TEXT).nextNode()!;
    window.getSelection()!.setBaseAndExtent(words.firstElementChild!.firstChild!, 4, inside, 1);
    fireEvent.pointerUp(formula, { button: 0, isPrimary: true, clientX: 90, clientY: 10 });
    await settled();
    await press('黄色');
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ payload: { quote: { text: 'threshold $\\lambda_t$', ranges: [{ paragraphIndex: 0, start: 4, end: 25 }] } } });
    expect([...words.querySelectorAll('[data-marks]')]).toHaveLength(2);
  });

  it('words one is led to light up', async () => {
    await openPaper(paper());
    act(() => goToWords({ text: '第二段', boxId: cardId('A'), ranges: [{ paragraphIndex: 1, start: 0, end: 3 }] }));
    await settled();
    expect([...document.querySelectorAll('.mx-flash')].map((s) => s.textContent)).toEqual(['第二段']);
  });
});
