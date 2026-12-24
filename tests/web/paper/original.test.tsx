// The original words of a card, opened large: the English of the paper with its terms and citations, the translation
// beside it, and marking what one reads.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { api, ApiClientError } = vi.hoisted(() => {
  class ApiClientError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) {
      super(message);
    }
  }
  return { ApiClientError, api: { translate: vi.fn(), collectDictionary: vi.fn(), microExplain: vi.fn(), sentenceAssist: vi.fn(), updateDictionaryEntry: vi.fn() } };
});
vi.mock('../../../src/web/api/client', () => ({ api, ApiClientError }));

import { createVocabEntry } from '../../../src/shared/factories';
import type { HighlightBox, NoteBox, PaperDictionaryItem, QABox } from '../../../src/shared/types';
import { OpenBlock } from '../../../src/web/components/paper/OpenBlock';
import { InfoTipLayer } from '../../../src/web/components/reading';
import { resetTranslations } from '../../../src/web/components/shared/translations';
import { useKnowledgeStore } from '../../../src/web/store/knowledgeStore';
import { configureWorkspaceStore, findBox, useWorkspaceStore } from '../../../src/web/store/workspaceStore';
import { makeSampleDictionary, makeSampleSnapshot, SAMPLE_IDS as I } from '../../helpers';
import { selectWords } from '../../helpers/selectWords';

const store = () => useWorkspaceStore.getState();
const card = () => findBox(store(), I.foldClaims, 'fold')!;
const view = () => screen.getByRole('dialog', { name: 'IO-aware exact attention' });
const press = (name: string | RegExp) => fireEvent.click(within(view()).getByRole('button', { name }));
const paragraph = (index = 0) => view().querySelector<HTMLElement>(`[data-paragraph-index="${index}"]`)!;
const select = (words: string, index = 0) => selectWords(paragraph(index), words);

function open() {
  store().openBox(I.foldClaims);
  render(
    <>
      <OpenBlock />
      <InfoTipLayer />
    </>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  resetTranslations();
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(makeSampleSnapshot());
  const { entries, links } = makeSampleDictionary();
  const paperItems: PaperDictionaryItem[] = entries.map((entry) => ({ entry, link: links.find((l) => l.entryId === entry.id) ?? null }));
  useKnowledgeStore.setState({ workspaceId: 'ws_sample', paperItems, readNext: [], status: 'ready', error: null });
});

describe('the English', () => {
  it('is there word for word, with its page, which leads there', () => {
    open();
    expect(paragraph().textContent).toContain('Transformers are slow and memory-hungry on long sequences');
    expect(paragraph().querySelector('.katex')).not.toBeNull();
    press('查看原文 P.2');
    expect(store().ui.goTo).toMatchObject({ kind: 'page', sourceId: I.source, page: 2 });
    expect(store().ui.pdfPreview).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('where the pages are not on the canvas, the page opens beside it', () => {
    store().setView('nested');
    open();
    press('查看原文 P.2');
    expect(store().ui.pdfPreview).toEqual({ sourceId: I.source, page: 2 });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a term one has not mastered has its note where it first comes up, one that is mastered only a line', () => {
    open();
    expect(view().querySelector(`[data-term-note="${I.termAttention}"]`)).not.toBeNull();
    expect(view().querySelector(`[data-term-note="${I.termHbm}"]`)).toBeNull();
    expect(view().querySelector(`.mx-term[data-term-entry="${I.termHbm}"]`)).not.toBeNull();
    act(() =>
      useKnowledgeStore.setState((s) => ({
        paperItems: s.paperItems.map((it) => (it.entry.id === I.termAttention ? { ...it, entry: { ...it.entry, masteryStatus: 'mastered' } } : it)) as PaperDictionaryItem[],
      })),
    );
    expect(view().querySelector(`[data-term-note="${I.termAttention}"]`)).toBeNull();
  });

  it('a term opens what it means; [1] opens what is cited there; one at a time', async () => {
    api.microExplain.mockResolvedValue({ text: '经典 IO 复杂度分析。这里当作 IO 模型的来源即可。', citation: null });
    open();
    fireEvent.click(view().querySelector(`.mx-term[data-term-entry="${I.termHbm}"]`)!);
    expect(await screen.findByRole('dialog', { name: '术语微注' })).toHaveTextContent('GPU 上容量大但比 SRAM 慢的显存');
    fireEvent.click(view().querySelector('[data-citation="1"]')!);
    expect(store().ui.infoTip).toMatchObject({ kind: 'citation', referenceIndexes: [1], boxId: I.foldClaims });
    expect(screen.queryByRole('dialog', { name: '术语微注' })).toBeNull();
    expect(await screen.findByText('经典 IO 复杂度分析。这里当作 IO 模型的来源即可。')).toBeInTheDocument();
  });

  it('✦ at a sentence says it in Chinese', async () => {
    api.sentenceAssist.mockResolvedValue({ zhAssist: 'Transformer 在长序列上又慢又耗显存。' });
    open();
    fireEvent.click(within(view()).getAllByRole('button', { name: '第 1 句助读' })[0]);
    expect(store().ui.infoTip).toMatchObject({ kind: 'sentence', paragraphIndex: 0, sentenceIndex: 0 });
    expect(await screen.findByText('Transformer 在长序列上又慢又耗显存。')).toBeInTheDocument();
  });
});

describe('marking', () => {
  const tools = (name = '选中的字') => within(view()).queryByRole('toolbar', { name });
  const pick = (colour: string | RegExp) => fireEvent.click(within(view()).getByRole('radio', { name: colour }));
  const marked = (id: string) => view().querySelector<HTMLElement>(`[data-marks~="${id}"]`)!;
  const made = <T extends HighlightBox | NoteBox | QABox>() => store().snapshot!.boxes.at(-1) as T;
  const row = (id: string) => view().querySelector<HTMLElement>(`[data-annotation-id="${id}"]`);
  const writing = () => within(view()).queryByRole('textbox', { name: '编辑批注' });

  it('a highlight with its meaning: the words of their page, with what stands around them', () => {
    open();
    select('memory-hungry');
    pick(/^核心主张/);
    expect(made<HighlightBox>()).toMatchObject({
      type: 'highlight',
      payload: { color: 'yellow', quote: { text: 'memory-hungry', sourceId: I.source, page: 1, rects: [], before: 'Transformers are slow and ', after: ' on long sequences, since the time and m' } },
    });
    expect(marked(made().id)).toHaveTextContent('memory-hungry');
    expect(marked(made().id).style.background).toBe('var(--sk-yellow-mid)');
    expect(tools()).toBeNull();
    act(() => store().undo());
    expect(made().id).not.toContain('highlight');
  });

  it('a highlight that is pressed can have another colour, and can go', () => {
    open();
    fireEvent.click(marked(I.highlight));
    expect(within(tools('这处高亮')!).getByRole('radio', { name: /^核心主张/ })).toBeChecked();
    pick(/^存疑/);
    expect(marked(I.highlight).style.background).toBe('var(--sk-red-mid)');
    fireEvent.click(marked(I.highlight));
    press('删除');
    expect(marked(I.highlight)).toBeNull();
    expect(store().snapshot!.boxes.some((b) => b.id === I.highlight)).toBe(false);
    expect(view()).toBeInTheDocument();
  });

  it('a selection that ends inside a formula takes the whole formula', () => {
    open();
    const { text } = card().payload.paragraphs[0];
    const at = text.indexOf('$N$');
    const formula = paragraph().querySelector(`[data-src-start="${at}"][data-atomic]`)!;
    const before = paragraph().querySelector(`[data-src-start="${text.indexOf('self-attention') + 14}"]`)!.firstChild!;
    const range = document.createRange();
    range.setStart(before, 0);
    range.setEnd(formula, 0);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.mouseUp(paragraph());
    pick(/^方法/);
    expect(made<HighlightBox>().payload.quote.text).toMatch(/in sequence length \$N\$$/);
    expect(marked(made().id)).not.toBeNull();
  });

  it('批注: written right under the words, with links to other papers; a double click changes it', () => {
    open();
    select('memory-hungry');
    press('批注');
    expect(made<NoteBox>()).toMatchObject({ type: 'note', homeId: I.foldClaims, page: null, payload: { colorTheme: 'orange', quote: { text: 'memory-hungry', page: 1 } } });
    expect(view()).toBeInTheDocument(); // one goes on reading here
    expect(writing()).toHaveFocus();
    const { id } = made();
    fireEvent.change(writing()!, { target: { value: '参见 [[FlashAttention-2]] 的改进' } });
    fireEvent.blur(writing()!);
    expect(made<NoteBox>().payload).toMatchObject({ markdownContent: '参见 [[FlashAttention-2]] 的改进', wikilinks: ['FlashAttention-2'] });
    expect(row(id)!.querySelector('.mx-wikilink')).toHaveTextContent('FlashAttention-2');
    expect(row(id)!.closest('section')).toContainElement(paragraph());
    fireEvent.doubleClick(row(id)!);
    fireEvent.change(writing()!, { target: { value: '改成 [[SIFT]]' } });
    fireEvent.keyDown(writing()!, { key: 'Escape' });
    expect(made<NoteBox>().payload).toMatchObject({ markdownContent: '改成 [[SIFT]]', wikilinks: ['SIFT'] });
    expect(view()).toBeInTheDocument();
    fireEvent.click(within(row(id)!).getByRole('button', { name: '删除批注' }));
    expect(row(id)).toBeNull();
    expect(marked(id)).toBeNull();
  });

  it('one that is left empty was never made; the highlight it was made of is there again', () => {
    open();
    fireEvent.click(marked(I.highlight));
    press('批注');
    expect(store().snapshot!.boxes.some((b) => b.id === I.highlight)).toBe(false);
    expect(made<NoteBox>()).toMatchObject({ type: 'note', payload: { colorTheme: 'yellow', quote: { text: 'a missing principle' } } });
    fireEvent.keyDown(writing()!, { key: 'Escape' });
    expect(store().snapshot!.boxes.map((b) => b.id)).toContain(I.highlight);
    expect(store().snapshot!.boxes.filter((b) => b.type === 'note').map((b) => b.id)).toEqual([I.note, I.annotation, I.region]);
    expect(store().canUndo()).toBe(false);
  });

  it('a press on the words of an annotation shows which one it is', () => {
    open();
    expect(row(I.annotation)).toHaveAttribute('data-lit', 'false');
    fireEvent.click(marked(I.annotation));
    expect(row(I.annotation)).toHaveAttribute('data-lit', 'true');
    expect(view()).toBeInTheDocument();
  });

  it('收词典: the word with its sentence and its place; its kind can be put right', async () => {
    const entry = createVocabEntry({ id: 'vocab_quadratic', lemma: 'quadratic', contextualMeaningZh: '二次的' });
    api.collectDictionary.mockResolvedValue({ item: { entry, link: null }, merged: false });
    api.updateDictionaryEntry.mockResolvedValue({ entry: { ...entry, kind: 'domain_term', canonicalTerm: 'quadratic' } });
    open();
    select('quadratic');
    press('收词典');
    expect(await screen.findByText('已收为生词')).toBeInTheDocument();
    const { text } = card().payload.paragraphs[0];
    expect(api.collectDictionary).toHaveBeenCalledWith('ws_sample', {
      text: 'quadratic',
      contextSentence: text,
      anchor: { workspaceId: 'ws_sample', boxId: I.foldClaims, paragraphIndex: 0, sourceParagraphIndex: 1, pageNumber: 1, quote: text },
    });
    expect(useKnowledgeStore.getState().paperItems.some((it) => it.entry.id === 'vocab_quadratic')).toBe(true);
    press('改为术语');
    await waitFor(() => expect(api.updateDictionaryEntry).toHaveBeenCalledWith('vocab_quadratic', { patch: { kind: 'domain_term' } }));
    press('好');
    expect(tools()).toBeNull();
  });

  it('极简解释 and 单句助读 for what is selected', () => {
    api.microExplain.mockReturnValue(new Promise(() => {}));
    api.sentenceAssist.mockReturnValue(new Promise(() => {}));
    open();
    select('memory-hungry');
    press('极简解释');
    expect(store().ui.infoTip).toMatchObject({ kind: 'concept', boxId: I.foldClaims, text: 'memory-hungry', contextText: expect.stringContaining('Transformers are slow') });
    expect(tools()).toBeNull();
    select('a missing principle', 1);
    press('单句助读');
    expect(store().ui.infoTip).toMatchObject({ kind: 'sentence', boxId: I.foldClaims, paragraphIndex: 1, sentenceIndex: 0 });
  });

  it('追问: it stands with the card, where one is led; its words lead to it from here', () => {
    open();
    select('memory-hungry');
    press('追问');
    const { id } = made();
    expect(made<QABox>()).toMatchObject({ type: 'qa', homeId: I.foldClaims, payload: { quote: { text: 'memory-hungry', page: 1 } } });
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id });
    expect(screen.queryByRole('dialog', { name: 'IO-aware exact attention' })).toBeNull();
    act(() => {
      store().setSelectedBoxIds([]);
      store().openBox(I.foldClaims);
    });
    expect(marked(id)).toHaveClass('mx-asked');
    fireEvent.click(marked(id));
    expect(screen.queryByRole('dialog', { name: 'IO-aware exact attention' })).toBeNull();
    expect(store().ui.selectedBoxIds).toEqual([id]);
  });
});

describe('双语对照', () => {
  const translated = () => card().payload.paragraphs.map((p, i) => ({ paragraphIndex: i, sentences: p.sentences.map((s, j) => ({ ...s, zhAssist: `译文 ${i}-${j}` })) }));
  const chinese = (index = 0) => view().querySelector<HTMLElement>(`[data-zh-paragraph="${index}"]`);

  it('for this card: what is not translated yet is asked for once, and kept', async () => {
    api.translate.mockResolvedValue({ box: card(), filled: translated() });
    open();
    expect(chinese()).toBeNull();
    fireEvent.click(within(view()).getByRole('radio', { name: '对照' }));
    expect(await within(view()).findByText('译文 0-0')).toBeInTheDocument();
    expect(api.translate).toHaveBeenCalledTimes(1);
    expect(api.translate).toHaveBeenCalledWith('ws_sample', { boxId: I.foldClaims, paragraphIndexes: [0, 1, 2] });
    expect(card().payload.paragraphs[0].sentences[0].zhAssist).toBe('译文 0-0');
    fireEvent.click(within(view()).getByRole('radio', { name: '纯英' }));
    expect(chinese()).toBeNull();
  });

  it('for the whole canvas: a sentence and its translation light up together', async () => {
    api.translate.mockResolvedValue({ box: card(), filled: translated() });
    store().setBilingualGlobal(true);
    open();
    await within(view()).findByText('译文 0-0');
    const en = paragraph().querySelector<HTMLElement>('[data-sentence-index="0"]')!;
    const zh = chinese()!.querySelector<HTMLElement>('[data-zh-sentence="0"]')!;
    fireEvent.mouseEnter(en);
    expect([en.dataset.sync, zh.dataset.sync]).toEqual(['on', 'on']);
    fireEvent.mouseLeave(en);
    expect([en.dataset.sync, zh.dataset.sync]).toEqual([undefined, undefined]);
    fireEvent.mouseEnter(zh);
    expect(en.dataset.sync).toBe('on');
  });

  it('when it fails it says why, and asks again only when told to', async () => {
    api.translate.mockRejectedValueOnce(new Error('no model')).mockResolvedValueOnce({ box: card(), filled: translated() });
    store().setBilingualGlobal(true);
    open();
    expect(await within(view()).findByText(/译文没取到：no model/)).toBeInTheDocument();
    expect(api.translate).toHaveBeenCalledTimes(1);
    press('重试翻译');
    expect(await within(view()).findByText('译文 0-0')).toBeInTheDocument();
  });

  it('what the server left out is not asked for over and over', async () => {
    api.translate.mockResolvedValue({ box: card(), filled: [] });
    store().setBilingualGlobal(true);
    open();
    await waitFor(() => expect(api.translate).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(api.translate).toHaveBeenCalledTimes(1);
    expect(chinese()).toHaveTextContent('（未翻译）');
  });
});
