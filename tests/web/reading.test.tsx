import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaperDictionaryItem, VerifiedPaper } from '../../src/shared/types';
import { makeSampleDictionary, makeSampleSnapshot, SAMPLE_IDS } from '../helpers';

const { api, ApiClientError } = vi.hoisted(() => {
  class ApiClientError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) {
      super(message);
    }
  }
  return {
    ApiClientError,
    api: {
      microExplain: vi.fn(),
      sentenceAssist: vi.fn(),
      addReadNext: vi.fn(),
      updateDictionaryEntry: vi.fn(),
      setMastery: vi.fn(),
      getGlobalDictionary: vi.fn(),
      listWorkspaces: vi.fn(),
      citationCard: vi.fn(),
    },
  };
});
vi.mock('../../src/web/api/client', () => ({ api, ApiClientError }));

import { InfoTipLayer, WikilinkTextarea } from '../../src/web/components/reading';
import { resetMicroCache } from '../../src/web/components/reading/MicroCard';
import { resetSentenceCache } from '../../src/web/components/reading/SentenceTip';
import { resetWikilinkCandidateCache } from '../../src/web/components/reading/WikilinkTextarea';
import { useKnowledgeStore } from '../../src/web/store/knowledgeStore';
import { configureWorkspaceStore, useWorkspaceStore, type InfoTip } from '../../src/web/store/workspaceStore';
import { applyWikilinkCompletion, findWikilinkQuery, rankCandidates } from '../../src/web/utils/wikilinks';

const I = SAMPLE_IDS;
const ws = () => useWorkspaceStore.getState();
const anchor = { x: 100, y: 100, w: 40, h: 16 };

const verified: VerifiedPaper = {
  meta: {
    title: 'Online normalizer calculation for softmax',
    authors: ['Maxim Milakov', 'Natalia Gimelshein'],
    year: 2018,
    venue: null,
    doi: null,
    arxivId: '1805.02867',
    url: 'https://arxiv.org/abs/1805.02867',
    abstract: null,
  },
  verificationStatus: 'verified',
  retracted: false,
  correctionNotice: null,
  matchedBy: 'arxiv',
  citationCount: 120,
  fetchedAt: '2026-12-18T00:00:00.000Z',
};

const citationTip = (refs = [1]): InfoTip => ({ kind: 'citation', id: `tip_c_${refs.join('_')}`, anchor, boxId: I.foldClaims, referenceIndexes: refs, contextText: 'IO-aware [1]' });

beforeEach(() => {
  vi.clearAllMocks();
  resetMicroCache();
  resetSentenceCache();
  resetWikilinkCandidateCache();
  api.getGlobalDictionary.mockResolvedValue({ items: [] });
  api.listWorkspaces.mockResolvedValue({ workspaces: [] });
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  ws().reset();
  ws().loadSnapshot(makeSampleSnapshot());
  const { entries, links } = makeSampleDictionary();
  const paperItems = entries.map((entry) => ({ entry, link: links.find((l) => l.entryId === entry.id) ?? null })) as PaperDictionaryItem[];
  useKnowledgeStore.setState({ workspaceId: 'ws_sample', paperItems, readNext: [], status: 'ready', error: null });
});

describe('InfoTipLayer citation micro card', () => {
  it('shows a verified citation with its badge and nothing when no tip is open', async () => {
    api.microExplain.mockResolvedValue({ text: '提出了 online softmax。这里借来做分块的归一化。', citation: verified });
    const { container } = render(<InfoTipLayer />);
    expect(container.querySelector('[data-infotip]')).toBeNull();
    act(() => ws().openInfoTip(citationTip()));
    const dialog = await screen.findByRole('dialog', { name: '引用微卡' });
    expect(await within(dialog).findByText('提出了 online softmax。这里借来做分块的归一化。')).toBeInTheDocument();
    expect(within(dialog).getByText('已核验')).toBeInTheDocument();
    expect(within(dialog).getByText('Online normalizer calculation for softmax')).toBeInTheDocument();
    expect(api.microExplain).toHaveBeenCalledWith('ws_sample', { kind: 'citation', referenceIndex: 1, contextText: 'IO-aware [1]' });
  });

  it('marks unverified metadata and never invents a title', async () => {
    api.microExplain.mockResolvedValue({ text: '经典 IO 复杂度分析。', citation: null });
    render(<InfoTipLayer />);
    act(() => ws().openInfoTip(citationTip()));
    const dialog = await screen.findByRole('dialog', { name: '引用微卡' });
    await within(dialog).findByText('经典 IO 复杂度分析。');
    expect(within(dialog).getByText('外部元数据待联网核验')).toBeInTheDocument();
    expect(within(dialog).getByText('引用 [1]')).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/已核验/);
  });

  it('switches between several references of one marker', async () => {
    api.microExplain.mockImplementation(async (_ws: string, body: { referenceIndex: number }) => ({ text: `解释 ${body.referenceIndex}`, citation: null }));
    render(<InfoTipLayer />);
    act(() => ws().openInfoTip(citationTip([1, 2])));
    await screen.findByText('解释 1');
    fireEvent.click(screen.getByRole('button', { name: '[2]' }));
    expect(await screen.findByText('解释 2')).toBeInTheDocument();
  });

  it('queues 读后拓展 silently with a reason and closes the card', async () => {
    api.microExplain.mockResolvedValue({ text: '提出了 online softmax。', citation: verified });
    api.addReadNext.mockImplementation(async (_ws: string, body: Record<string, unknown>) => ({ item: { id: 'rn_new', workspaceId: 'ws_sample', status: 'queued', createdAt: '', ...body } }));
    render(<InfoTipLayer />);
    act(() => ws().openInfoTip(citationTip()));
    await screen.findByText('提出了 online softmax。');
    fireEvent.click(screen.getByRole('button', { name: '写原因' }));
    fireEvent.change(screen.getByRole('textbox', { name: '拓展原因' }), { target: { value: '想看 online softmax 的推导' } });
    fireEvent.click(screen.getByRole('button', { name: /读后拓展/ }));
    await waitFor(() => expect(ws().ui.infoTip).toBeNull());
    expect(api.addReadNext).toHaveBeenCalledWith('ws_sample', expect.objectContaining({ kind: 'paper', label: 'Online normalizer calculation for softmax', reason: '想看 online softmax 的推导', referenceIndex: 1, paper: verified }));
    expect(useKnowledgeStore.getState().readNext.map((r) => r.id)).toContain('rn_new');
    expect(ws().ui.goTo).toBeNull();
  });

  it('pulls a citation card onto the canvas', async () => {
    api.microExplain.mockResolvedValue({ text: '提出了 online softmax。', citation: verified });
    api.citationCard.mockResolvedValue({ payload: { comparisonWithCurrentZh: '本文在此基础上做了 IO-aware 分块。' } });
    render(<InfoTipLayer />);
    act(() => ws().openInfoTip(citationTip()));
    await screen.findByText('提出了 online softmax。');
    fireEvent.click(screen.getByRole('button', { name: /上画布/ }));
    const s = ws().snapshot!;
    const card = s.boxes.find((b) => b.type === 'citation' && b.id !== I.citation)!;
    expect(card.type === 'citation' && card.payload.paper.meta.title).toBe('Online normalizer calculation for softmax');
    expect(s.edges.some((e) => e.relationType === 'citation_ref' && e.targetBoxId === card.id && e.sourceBoxId === I.foldClaims)).toBe(true);
    expect(ws().ui.infoTip).toBeNull();
  });

  it('shows a retry when the explanation fails', async () => {
    api.microExplain.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ text: '好了。', citation: null });
    render(<InfoTipLayer />);
    act(() => ws().openInfoTip(citationTip()));
    fireEvent.click(await screen.findByRole('button', { name: '重试' }));
    expect(await screen.findByText('好了。')).toBeInTheDocument();
  });
});

describe('InfoTipLayer single popover, term and sentence tips', () => {
  it('replaces the previous popover and closes on Escape and outside click', async () => {
    api.microExplain.mockResolvedValue({ text: '解释。', citation: null });
    render(<InfoTipLayer />);
    act(() => ws().openInfoTip(citationTip()));
    await screen.findByRole('dialog', { name: '引用微卡' });
    act(() => ws().openInfoTip({ kind: 'term', id: 'tip_t', anchor, boxId: I.foldClaims, entryId: I.termHbm }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: '术语微注' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(ws().ui.infoTip).toBeNull();

    act(() => ws().openInfoTip({ kind: 'term', id: 'tip_t2', anchor, boxId: I.foldClaims, entryId: I.termHbm }));
    fireEvent.mouseDown(document.body);
    expect(ws().ui.infoTip).toBeNull();
  });

  it('sets mastery from the term tip and opens the dictionary', async () => {
    api.updateDictionaryEntry.mockImplementation(async (id: string, { patch }: { patch: object }) => ({
      entry: { ...useKnowledgeStore.getState().paperItems.find((it) => it.entry.id === id)!.entry, ...patch },
    }));
    render(<InfoTipLayer />);
    act(() => ws().openInfoTip({ kind: 'term', id: 'tip_t', anchor, boxId: I.foldClaims, entryId: I.termAttention }));
    const dialog = screen.getByRole('dialog', { name: '术语微注' });
    fireEvent.click(within(dialog).getByRole('radio', { name: '已掌握' }));
    await waitFor(() => expect((useKnowledgeStore.getState().paperItems.find((it) => it.entry.id === I.termAttention)!.entry as { masteryStatus?: string }).masteryStatus).toBe('mastered'));
    fireEvent.click(within(dialog).getByRole('button', { name: /词典/ }));
    expect(ws().ui.dictionaryDrawer).toMatchObject({ entryId: I.termAttention });
    expect(ws().ui.infoTip).toBeNull();
  });

  it('uses a stored sentence translation without calling the model', () => {
    const snap = ws().snapshot!;
    const fold = snap.boxes.find((b) => b.id === I.foldClaims)!;
    if (fold.type !== 'fold') throw new Error('fold');
    const sentences = fold.payload.paragraphs[0].sentences.map((s, i) => (i === 0 ? { ...s, zhAssist: '已存的译文。' } : s));
    ws().updateBoxPayload<'fold'>(I.foldClaims, (p) => ({ ...p, paragraphs: p.paragraphs.map((x, i) => (i === 0 ? { ...x, sentences } : x)) }), { history: false });
    render(<InfoTipLayer />);
    act(() => ws().openInfoTip({ kind: 'sentence', id: 'tip_s', anchor, boxId: I.foldClaims, paragraphIndex: 0, sentenceIndex: 0 }));
    expect(screen.getByRole('dialog', { name: '单句助读' })).toHaveTextContent('已存的译文。');
    expect(api.sentenceAssist).not.toHaveBeenCalled();
  });
});

describe('wikilinks', () => {
  it('finds the [[ query at the caret and completes it', () => {
    expect(findWikilinkQuery('参见 [[Flash', 11)).toEqual({ start: 3, query: 'Flash' });
    expect(findWikilinkQuery('参见 [[done]] x', 14)).toBeNull();
    const out = applyWikilinkCompletion('参见 [[Flash', 3, 11, 'FlashAttention-2');
    expect(out.text).toBe('参见 [[FlashAttention-2]]');
    expect(out.caret).toBe(out.text.length);
    const c = (label: string) => ({ label, kind: 'term' });
    expect(rankCandidates([c('KV-Cache'), c('FlashAttention'), c('attention'), c('Attention')], 'att', 5).map((x) => x.label)).toEqual(['attention', 'FlashAttention']);
  });

  it('offers paper terms and remote candidates in the [[ menu', async () => {
    api.getGlobalDictionary.mockResolvedValue({ items: [{ entry: { id: 'g1', kind: 'domain_term', canonicalTerm: 'Tiling' } }] });
    api.listWorkspaces.mockResolvedValue({ workspaces: [{ id: 'ws_other', title: 'Online softmax', paper: null }] });
    function Harness() {
      const [v, setV] = useState('');
      return <WikilinkTextarea ariaLabel="笔记" value={v} onChange={setV} />;
    }
    render(<Harness />);
    const box = screen.getByRole('textbox', { name: '笔记' }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '[[', selectionStart: 2, selectionEnd: 2 } });
    const menu = await screen.findByRole('listbox', { name: '双链补全' });
    await waitFor(() => expect(within(menu).getByText('Tiling')).toBeInTheDocument());
    expect(within(menu).getByText('Online softmax')).toBeInTheDocument();
    expect(within(menu).getByText('Self-Attention')).toBeInTheDocument();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box.value).toMatch(/^\[\[.+\]\]$/);
  });
});
