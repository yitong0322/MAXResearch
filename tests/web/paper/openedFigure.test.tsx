// A figure or table of the paper, opened large: to look at it closely, read its caption and mark words in it, and say
// what it is evidence for.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { api, ApiClientError } = vi.hoisted(() => {
  class ApiClientError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) {
      super(message);
    }
  }
  return { ApiClientError, api: { regenerateBox: vi.fn(), collectDictionary: vi.fn(), microExplain: vi.fn(), updateDictionaryEntry: vi.fn() } };
});
vi.mock('../../../src/web/api/client', () => ({ api, ApiClientError }));

import { createTermEntry } from '../../../src/shared/factories';
import type { HighlightBox, NoteBox } from '../../../src/shared/types';
import { OpenBlock } from '../../../src/web/components/paper/OpenBlock';
import { InfoTipLayer } from '../../../src/web/components/reading';
import { useKnowledgeStore } from '../../../src/web/store/knowledgeStore';
import { configureWorkspaceStore, findBox, useWorkspaceStore } from '../../../src/web/store/workspaceStore';
import { makeSampleSnapshot, SAMPLE_IDS as I } from '../../helpers';
import { selectWords } from '../../helpers/selectWords';

const store = () => useWorkspaceStore.getState();
const figure = () => findBox(store(), I.figure, 'figure_table')!;
const view = () => screen.getByRole('dialog', { name: 'Figure 1' });
const press = (name: string | RegExp) => fireEvent.click(within(view()).getByRole('button', { name }));
const caption = () => view().querySelector<HTMLElement>('[data-paragraph-index="0"]')!;
const select = (words: string) => selectWords(caption(), words);

function open(payload: Partial<ReturnType<typeof figure>['payload']> = {}) {
  store().updateBoxPayload<'figure_table'>(I.figure, payload, { history: false });
  store().openBox(I.figure);
  render(
    <>
      <OpenBlock />
      <InfoTipLayer />
    </>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(makeSampleSnapshot());
  useKnowledgeStore.setState({ workspaceId: 'ws_sample', paperItems: [], readNext: [], status: 'ready', error: null });
});

describe('what one sees', () => {
  it('its picture, what it shows, its caption word for word, and its page, which leads there', () => {
    open();
    expect(within(view()).getByRole('img', { name: 'Figure 1' })).toHaveAttribute('src', '/api/sources/src_arxiv/figures/fig-1');
    expect(view()).toHaveTextContent('在 GPT-2 上相对 PyTorch attention 有明显加速。');
    expect(caption()).toHaveTextContent('FlashAttention speedup over PyTorch attention on GPT-2.');
    press('查看原文 P.2');
    expect(store().ui.goTo).toMatchObject({ kind: 'page', sourceId: I.source, page: 2 });
    expect(screen.queryByRole('dialog')).toBeNull(); // it would be over the page
  });

  it('a table that came as data, all of it, also next to its picture', () => {
    open({ kind: 'table', structuredData: { columns: ['方法', '$AP$'], rows: Array.from({ length: 30 }, (_, i) => [`m${i}`, `${i}.5`]) } });
    expect(within(view()).getByRole('img')).toBeInTheDocument();
    expect(within(view()).getAllByRole('row')).toHaveLength(31);
    expect(view().querySelector('th .katex')).not.toBeNull();
  });

  it('where there is no picture, or it does not load, it says so', () => {
    open();
    fireEvent.error(within(view()).getByRole('img'));
    expect(view()).toHaveTextContent('图片没有加载出来');
    act(() => store().updateBoxPayload<'figure_table'>(I.figure, { imageUrl: null }));
    expect(view()).toHaveTextContent('没有提取到这张图的图片');
  });
});

describe('what it is evidence for', () => {
  const bears = (on: string) => store().snapshot!.edges.filter((e) => e.sourceBoxId === I.figure && e.targetBoxId === on).map((e) => e.relationType);

  it('the kind of evidence can be changed, as one step to undo', () => {
    open();
    fireEvent.change(within(view()).getByRole('combobox', { name: '证据类型：IO-aware exact attention' }), { target: { value: 'ablation_proof' } });
    expect(bears(I.foldClaims)).toEqual(['ablation_proof']);
    act(() => store().undo());
    expect(bears(I.foldClaims)).toEqual(['supports_claim']);
    expect(store().canUndo()).toBe(false);
  });

  it('it can be linked to another card, and leads to the ones it is linked to', () => {
    open();
    press('证据连线');
    const cards = within(view()).getByRole('combobox', { name: '连到论点卡片' });
    expect(within(cards).queryByRole('option', { name: 'IO-aware exact attention' })).toBeNull(); // it is linked to that one
    fireEvent.change(cards, { target: { value: I.foldMethod } });
    expect(bears(I.foldMethod)).toEqual(['supports_claim']);
    press('Recomputation');
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: I.foldMethod });
    expect(store().ui.selectedBoxIds).toEqual([I.foldMethod]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a link can be taken away', () => {
    open();
    press('去掉到「IO-aware exact attention」的连线');
    expect(bears(I.foldClaims)).toEqual([]);
  });

  it('追问这条结论: a question about it, which stands with the figure', () => {
    open();
    press('追问这条结论');
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({
      type: 'qa', homeId: I.figure, payload: { quote: { boxId: I.figure, text: '在 GPT-2 上相对 PyTorch attention 有明显加速。', ranges: [] } },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('marking words of the caption', () => {
  const pick = (colour: RegExp) => fireEvent.click(within(view()).getByRole('radio', { name: colour }));
  const last = <T extends HighlightBox | NoteBox>() => store().snapshot!.boxes.at(-1) as T;

  it('a highlight, another colour for it, a note to it, and taking it away', () => {
    open();
    select('speedup');
    pick(/^实验证据/);
    const { id } = last();
    expect(last<HighlightBox>().payload).toMatchObject({ color: 'green', quote: { text: 'speedup', sourceId: I.source, page: 2, before: 'FlashAttention ' } });
    const marked = (of: string) => view().querySelector<HTMLElement>(`[data-marks~="${of}"]`)!;
    fireEvent.click(marked(id));
    pick(/^存疑/);
    expect(last<HighlightBox>()).toMatchObject({ id, payload: { color: 'red' } });
    fireEvent.click(marked(id));
    press('批注');
    fireEvent.change(within(view()).getByRole('textbox', { name: '编辑批注' }), { target: { value: '和 [[xFormers]] 比呢' } });
    fireEvent.blur(within(view()).getByRole('textbox', { name: '编辑批注' }));
    expect(last<NoteBox>()).toMatchObject({ type: 'note', homeId: I.figure, payload: { colorTheme: 'red', wikilinks: ['xFormers'] } });
    expect(view().querySelector('[data-annotation-id] .mx-wikilink')).toHaveTextContent('xFormers');
    expect(store().snapshot!.boxes.some((b) => b.id === id)).toBe(false); // its words are those of the note now
    press('删除批注');
    expect(view().querySelector('.mx-caption [data-marks]')).toBeNull();
  });

  const entry = createTermEntry({ id: 'term_speedup', canonicalTerm: 'speedup', intuitionZh: '加速比' });

  it('收词典: the word goes into the dictionary of this paper, with where it was', async () => {
    api.collectDictionary.mockResolvedValue({ item: { entry, link: null }, merged: false });
    open();
    select('speedup');
    press('收词典');
    await waitFor(() => expect(useKnowledgeStore.getState().paperItems.map((i) => i.entry.id)).toEqual(['term_speedup']));
    const sentence = 'FlashAttention speedup over PyTorch attention on GPT-2.';
    expect(api.collectDictionary).toHaveBeenCalledWith('ws_sample', {
      text: 'speedup',
      contextSentence: sentence,
      anchor: { workspaceId: 'ws_sample', boxId: I.figure, paragraphIndex: 0, sourceParagraphIndex: null, pageNumber: 2, quote: sentence },
    });
  });

  it('but not into the one on screen when that is of another document by then', async () => {
    let answer!: (value: unknown) => void;
    api.collectDictionary.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    open();
    select('speedup');
    press('收词典');
    await waitFor(() => expect(api.collectDictionary).toHaveBeenCalled());
    act(() => useKnowledgeStore.setState({ workspaceId: 'ws_other', paperItems: [], readNext: [], status: 'ready', error: null }));
    await act(async () => answer({ item: { entry, link: null }, merged: false }));
    expect(useKnowledgeStore.getState().paperItems).toEqual([]);
  });

  it('极简解释 and 追问 AI are about the words', () => {
    api.microExplain.mockReturnValue(new Promise(() => {}));
    open();
    select('PyTorch attention');
    press('极简解释');
    expect(store().ui.infoTip).toMatchObject({ kind: 'concept', boxId: I.figure, text: 'PyTorch attention', contextText: 'FlashAttention speedup over PyTorch attention on GPT-2.' });
    select('speedup');
    press('追问');
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ type: 'qa', homeId: I.figure, payload: { quote: { text: 'speedup', page: 2 } } });
  });

  it('Escape takes away one thing at a time: the tools, the explanation, the figure', () => {
    api.microExplain.mockReturnValue(new Promise(() => {}));
    open();
    select('speedup');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('toolbar', { name: '选中的字' })).toBeNull();
    expect(view()).toBeInTheDocument();
    select('speedup');
    press('极简解释');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(store().ui.infoTip).toBeNull();
    expect(view()).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
