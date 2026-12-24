// Marks in what a card says, its sentence and its points: highlighted, underlined, written about, asked about, as in the
// original; and still listed under the card when the card is written anew and they are no longer in it.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox } from '../../../src/shared/factories';
import type { CanvasBox, FoldBox, HighlightBox, TextQuote } from '../../../src/shared/types';
import { pickBoxes } from '../../../src/web/store/picked';
import { openPaper, settled, store } from '../../helpers/canvas';
import { cardId, makePaper } from '../../helpers/paper';
import { select } from '../../helpers/pageText';

/** Chrome paints what is registered in CSS.highlights; jsdom has none of it. */
class FakeHighlight extends Set<Range> {
  priority = 0;
  constructor(...ranges: Range[]) {
    super(ranges);
  }
}
beforeEach(() => {
  vi.stubGlobal('Highlight', FakeHighlight);
  Object.assign(CSS, { highlights: new Map<string, FakeHighlight>() });
});
const painted = () =>
  Object.fromEntries([...(CSS as unknown as { highlights: Map<string, FakeHighlight> }).highlights].filter(([, h]) => h.size).map(([name, h]) => [name, [...h].map((r) => r.toString())]));

const A = cardId('A');
const said = (text: string, paragraphIndex: number, start: number): TextQuote => ({ text, boxId: A, ranges: [{ paragraphIndex, start, end: start + text.length }], written: true });
const open = (extras?: (ws: string) => CanvasBox[]) =>
  openPaper(
    makePaper({ pageCount: 8, tree: [{ title: 'A', pages: [1, 2], card: { levels: { takeaway: '两个特征值都很大时是**角点**。', key: ['用 Harris 响应判断', '边缘只有一个大'] } } }], extras }),
    'nested',
    'full',
  );
const row = (name = '选中的字') => screen.queryByRole('toolbar', { name });
const press = async (name: string, toolbar?: string) => {
  const r = within(row(toolbar)!);
  fireEvent.click(r.queryByRole('radio', { name }) ?? r.getByRole('button', { name }));
  await settled();
};
const marks = () => store().snapshot!.boxes.filter((b): b is HighlightBox => b.type === 'highlight');
const rewrite = async (takeaway: string, key: string[]) => {
  act(() => store().updateBoxPayload<'fold'>(A, { levels: { takeaway, key } }));
  await settled();
};

describe('what a card says', () => {
  it('one selects in its sentence and marks it: the words are found by where they are in what is shown', async () => {
    await open();
    act(() => pickBoxes([A]));
    await settled();
    await select(A, '特征值', '很大');
    expect(painted()).toEqual({ 'mx-selected': ['特征值都很大'] }); // the card is no longer picked, and the browser shows nothing of it
    await press('粉色');
    expect(marks()).toMatchObject([{ payload: { color: 'pink', quote: { text: '特征值都很大', boxId: A, written: true, ranges: [{ paragraphIndex: 0, start: 2, end: 8 }] } } }]);
    expect(painted()).toEqual({ 'mx-hl-pink': ['特征值都很大'] });
  });

  it('and in its points, with a line under them', async () => {
    await open();
    await select(A, '一个大');
    await press('下划线');
    await press('紫色');
    expect(marks()[0].payload).toMatchObject({ style: 'underline', quote: { text: '一个大', ranges: [{ paragraphIndex: 2, start: 4, end: 7 }] } });
    expect(painted()).toEqual({ 'mx-ul-purple': ['一个大'] });
    expect(screen.getByRole('button', { name: '一个大' }).closest('li')).not.toHaveAttribute('data-lost');
  });

  it('a note about them stands with the card and has them in its colour; a question has them dotted', async () => {
    await open((ws) => [createBox({ type: 'qa', workspaceId: ws, id: 'qa', homeId: A, payload: { quote: said('Harris', 1, 2) } })]);
    await select(A, '角点');
    await press('批注');
    const note = store().snapshot!.boxes.find((b) => b.type === 'note');
    expect(note).toMatchObject({ homeId: A, payload: { quote: { text: '角点', written: true } } });
    expect(painted()).toEqual({ [`mx-hl-${note!.type === 'note' ? note!.payload.colorTheme : ''}`]: ['角点'], 'mx-asked': ['Harris'] });
  });

  it('written anew, it has them where they stand now; where they are gone they stay listed under the card', async () => {
    await open((ws) => [
      createBox({ type: 'highlight', workspaceId: ws, id: 'moved', payload: { quote: said('Harris', 1, 2), color: 'purple' } }),
      createBox({ type: 'highlight', workspaceId: ws, id: 'gone', payload: { quote: said('特征值', 0, 2), color: 'pink' } }),
    ]);
    expect(painted()).toEqual({ 'mx-hl-purple': ['Harris'], 'mx-hl-pink': ['特征值'] });
    await rewrite('角点处 Harris 响应大。', ['平坦处都小']);
    expect(painted()).toEqual({ 'mx-hl-purple': ['Harris'] });
    expect(marks().map((m) => m.id)).toEqual(['moved', 'gone']);
    const lost = document.querySelector<HTMLElement>('.mx-card .mx-marks li[data-lost="true"]')!;
    expect(lost).toHaveTextContent('特征值');
    expect(lost).toHaveAttribute('title', '卡片改过，这几个字已不在卡片里');
    expect(document.querySelectorAll('.mx-card .mx-marks li[data-lost="true"]')).toHaveLength(1);
    fireEvent.click(within(lost).getByRole('button'));
    await settled();
    expect(store().ui.selectedBoxIds).toEqual(['gone']);
    await press('删除', '这处高亮');
    expect(marks().map((m) => m.id)).toEqual(['moved']);
    await rewrite('角点处 Harris 响应大，特征值都大。', []);
    expect(painted()).toEqual({ 'mx-hl-purple': ['Harris'] });
  });

  it('a mark of the original is not drawn in what the card says', async () => {
    await open((ws) => [createBox({ type: 'highlight', workspaceId: ws, id: 'm', payload: { quote: { text: '响应', boxId: A, ranges: [{ paragraphIndex: 1, start: 9, end: 11 }] }, color: 'pink' } })]);
    expect(painted()).toEqual({});
    expect((store().snapshot!.boxes.find((b) => b.id === A) as FoldBox).type).toBe('fold');
  });
});
