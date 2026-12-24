// A line under words, as a second way of marking them beside the highlighter: on the pages and in a text without pages
//.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', async () => (await import('../../helpers/pageText')).pdfjsWithWords());
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox } from '../../../src/shared/factories';
import type { CanvasBox, ColorFamily, HighlightBox, PageQuote, Quote, TextQuote } from '../../../src/shared/types';
import { pickBoxes } from '../../../src/web/store/picked';
import { underOf } from '../../../src/web/utils/pageWords';
import { openPaper, settled, store } from '../../helpers/canvas';
import { cardId, highlight, makePaper, onPage } from '../../helpers/paper';
import { blankPages, PAGE, select, wordsIn, writeOn } from '../../helpers/pageText';

beforeEach(() => {
  blankPages();
  writeOn(2, { text: 'Detection: detect same points', x: 60, y: 120, w: 290, h: 20 });
});

const underline = (ws: string, id: string, quote: Quote, color: ColorFamily = 'pink') =>
  createBox({ type: 'highlight', workspaceId: ws, id, payload: { quote, color, style: 'underline' } });
const row = (name = '选中的字') => screen.queryByRole('toolbar', { name });
const pick = async (name: string, toolbar?: string) => {
  fireEvent.click(within(row(toolbar)!).getByRole('radio', { name }));
  await settled();
};
const marks = () => store().snapshot!.boxes.filter((b): b is HighlightBox => b.type === 'highlight');
const page = (n: number) => document.querySelector<HTMLElement>(`.mx-page[data-page="${n}"]`)!;
const lines = (n: number) => [...page(n).querySelectorAll<SVGPathElement>('.mx-under-mark')].map((p) => [p.style.stroke, p.getAttribute('d')]);
const fills = (n: number) => [...page(n).querySelectorAll('[data-over="multiply"] path')].map((p) => p.getAttribute('fill'));

describe('on a page', () => {
  const open = async (extras?: (ws: string) => CanvasBox[]) => {
    await openPaper(makePaper({ pageCount: 8, tree: [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [3, 8] }], extras }));
    await waitFor(() => expect(wordsIn(2)).not.toBeNull());
  };

  it('下划线 and then a colour draw a line under the words in that colour, as one step to undo', async () => {
    await open();
    await select(2, 'Detection');
    await pick('下划线');
    expect(within(row()!).getByRole('radiogroup', { name: '下划线颜色' })).toBeInTheDocument();
    await pick('紫色');
    const [mark] = marks();
    expect(mark.payload).toMatchObject({ color: 'purple', style: 'underline', quote: { text: 'Detection' } });
    expect(lines(2)).toEqual([['color-mix(in srgb, var(--sk-purple-solid) 50%, var(--sk-purple-on))', underOf((mark.payload.quote as PageQuote).rects, PAGE)]]);
    expect(fills(2)).toEqual([]);
    act(() => store().undo());
    await settled();
    expect(marks()).toEqual([]);
    expect(lines(2)).toEqual([]);
  });

  it('the next words are marked the way one marked the last ones', async () => {
    await open();
    await select(2, 'Detection');
    await pick('下划线');
    await pick('粉色');
    await select(2, 'points');
    expect(within(row()!).getByRole('radio', { name: '下划线' })).toHaveAttribute('aria-checked', 'true');
    await pick('高亮');
    await pick('粉色');
    expect(marks().map((m) => m.payload.style ?? 'highlight')).toEqual(['underline', 'highlight']);
  });

  it('a highlight and a line under the same words stay together; a line takes the place of the lines it covers', async () => {
    const words = onPage(2, 'Detection', { x: 60 / PAGE.w, y: 120 / PAGE.h, w: 90 / PAGE.w, h: 20 / PAGE.h });
    await open((ws) => [highlight(ws, 'hl', words, 'pink'), underline(ws, 'old', words, 'yellow')]);
    await select(2, 'Detection');
    await pick('下划线');
    await pick('紫色');
    expect(marks().map((m) => [m.id === 'hl' ? 'hl' : m.id === 'old' ? 'old' : 'new', m.payload.color])).toEqual([['hl', 'pink'], ['new', 'purple']]);
  });

  it('a picked mark becomes the other kind, as one step to undo', async () => {
    await open((ws) => [highlight(ws, 'hl', onPage(2, 'Detection'), 'pink')]);
    act(() => pickBoxes(['hl']));
    await settled();
    await pick('下划线', '这处高亮');
    expect(marks()[0].payload).toMatchObject({ style: 'underline', color: 'pink' });
    expect(row('这处下划线')).not.toBeNull();
    act(() => store().undo());
    await settled();
    expect(marks()[0].payload.style ?? 'highlight').toBe('highlight');
  });
});

describe('in a file without pages', () => {
  const quote = (text: string, start: number): TextQuote => ({ text, boxId: cardId('A'), ranges: [{ paragraphIndex: 0, start, end: start + text.length }] });

  it('the words have a line under them in its colour', async () => {
    await openPaper(makePaper({ kind: 'arxiv', pageCount: null, tree: [{ title: 'A', text: ['two eigenvalues are large here'] }], extras: (ws) => [underline(ws, 'u', quote('eigenvalues', 4), 'purple')] }));
    const span = [...document.querySelectorAll<HTMLElement>('.mx-original [data-paragraph-index="0"] span')].find((s) => s.textContent === 'eigenvalues')!;
    expect(span.style.textDecorationColor).toBe('var(--sk-purple-text)');
    expect(span.style.background).toBe('');
    expect(screen.getAllByRole('button', { name: '下划线「eigenvalues」' }).length).toBeGreaterThan(0);
  });
});
