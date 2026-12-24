// A paper the open one cites, opened large: what is known of it and where that comes from, how the two compare, and
// opening it as a document of its own.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { api, ApiClientError } = vi.hoisted(() => {
  class ApiClientError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) {
      super(message);
    }
  }
  return { ApiClientError, api: { citationCard: vi.fn(), openPaper: vi.fn(), getLibrary: vi.fn(), getPaperDictionary: vi.fn(), listReadNext: vi.fn() } };
});
vi.mock('../../../src/web/api/client', () => ({ api, ApiClientError }));

import { OpenBlock } from '../../../src/web/components/paper/OpenBlock';
import { PAPER_OPENED_EVENT } from '../../../src/web/components/shared/citations';
import { useKnowledgeStore } from '../../../src/web/store/knowledgeStore';
import { useLibraryStore } from '../../../src/web/store/libraryStore';
import { configureWorkspaceStore, useWorkspaceStore } from '../../../src/web/store/workspaceStore';
import type { CitationCardBoxPayload } from '../../../src/shared/types';
import { makeSampleSnapshot, SAMPLE_IDS as I } from '../../helpers';

const store = () => useWorkspaceStore.getState();
const view = () => screen.getByRole('dialog', { name: 'Training deep nets with sublinear memory cost' });
const press = (name: string | RegExp) => fireEvent.click(within(view()).getByRole('button', { name }));
const change = (patch: (p: CitationCardBoxPayload) => CitationCardBoxPayload) => store().updateBoxPayload<'citation'>(I.citation, patch, { history: false });

function open() {
  store().openBox(I.citation);
  render(<OpenBlock />);
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getLibrary.mockResolvedValue({ library: [] });
  api.getPaperDictionary.mockResolvedValue({ items: [] });
  api.listReadNext.mockResolvedValue({ items: [] });
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  useLibraryStore.getState().reset();
  store().reset();
  store().loadSnapshot(makeSampleSnapshot());
  useKnowledgeStore.setState({ workspaceId: 'ws_sample', paperItems: [], readNext: [], status: 'ready', error: null });
});

describe('what is known of it', () => {
  it('what was only read in the list of references is said to be just that; there is no abstract then', () => {
    open();
    expect(view()).toHaveTextContent('引用 [2]');
    expect(view()).toHaveTextContent('T. Chen · 2016');
    expect(within(view()).getByText('外部元数据待联网核验')).toBeInTheDocument();
    expect(view()).toHaveTextContent('以上信息只来自本文的参考文献列表。');
    expect(view()).toHaveTextContent('学术库没有提供摘要。');
  });

  it('what was looked up says where; the abstract is that of the authors, and the address leads to the paper', () => {
    change((p) => ({ ...p, abstract: 'We propose a systematic approach.', paper: { ...p.paper, verificationStatus: 'verified', matchedBy: 'semantic_scholar', citationCount: 1234 } }));
    open();
    expect(within(view()).getByText('已核验')).toBeInTheDocument();
    expect(view()).toHaveTextContent('来自 Semantic Scholar');
    expect(view()).toHaveTextContent('被引 1234');
    expect(view()).toHaveTextContent('We propose a systematic approach.');
    expect(view()).not.toHaveTextContent('只来自本文的参考文献列表');
    expect(within(view()).getByRole('link', { name: '原文' })).toHaveAttribute('href', 'https://arxiv.org/abs/1604.06174');
  });

  it('an address that is not one of the web is not a link', () => {
    change((p) => ({ ...p, paper: { ...p.paper, meta: { ...p.paper.meta, url: 'javascript:alert(1)' } } }));
    open();
    expect(within(view()).queryByRole('link')).toBeNull();
  });

  it('that it was retracted or corrected', () => {
    change((p) => ({ ...p, paper: { ...p.paper, verificationStatus: 'verified', matchedBy: 'crossref', retracted: true, correctionNotice: 'Retracted in 2020.' } }));
    open();
    expect(within(view()).getByText('已撤稿')).toBeInTheDocument();
    expect(within(view()).getByRole('note')).toHaveTextContent('这篇论文已被撤稿。Retracted in 2020.');
  });
});

describe('本文 vs Baseline', () => {
  it('is made when asked for, and once more after it failed', async () => {
    api.citationCard.mockRejectedValueOnce(new Error('rate limited')).mockResolvedValueOnce({ payload: { comparisonWithCurrentZh: '本文把 **recompute** 用在 attention 上。' }, box: null });
    open();
    press('生成对比');
    expect(await within(view()).findByRole('alert')).toHaveTextContent('没有生成出来：rate limited');
    press('重试');
    await waitFor(() => expect(view()).toHaveTextContent('本文把 recompute 用在 attention 上。'));
    expect(api.citationCard).toHaveBeenLastCalledWith('ws_sample', expect.objectContaining({ boxId: I.citation }));
    expect(within(view()).queryByRole('alert')).toBeNull();
  });

  it('one left waiting by a request this window is not making offers it again', async () => {
    change((p) => ({ ...p, status: 'pending' })); // what the saved copy says when the answer failed after the user had left the document
    api.citationCard.mockResolvedValueOnce({ payload: { comparisonWithCurrentZh: '这次生成出来了。' }, box: null });
    open();
    expect(within(view()).queryByText('核验中')).toBeNull();
    press('生成对比');
    await waitFor(() => expect(view()).toHaveTextContent('这次生成出来了。'));
  });

  it('while this window waits for the answer it says so and offers nothing to press', async () => {
    let answer!: (value: unknown) => void;
    api.citationCard.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    open();
    press('生成对比');
    await waitFor(() => expect(api.citationCard).toHaveBeenCalled());
    expect(within(view()).getByText('核验中')).toBeInTheDocument();
    expect(view()).toHaveTextContent('正在对比两篇论文…');
    expect(within(view()).queryByRole('button', { name: '生成对比' })).toBeNull();
    await act(async () => answer({ payload: { comparisonWithCurrentZh: '好了。' }, box: null }));
    await waitFor(() => expect(view()).toHaveTextContent('好了。'));
    expect(within(view()).queryByText('核验中')).toBeNull();
  });
});

describe('以此开新精读画布', () => {
  const another = () => {
    const next = makeSampleSnapshot();
    next.workspace = { ...next.workspace, id: 'ws_next', title: 'Sublinear memory' };
    for (const b of next.boxes) b.workspaceId = 'ws_next';
    api.openPaper.mockResolvedValue({ snapshot: next, workspace: next.workspace, source: { id: 'src_next' } });
  };
  const isOpen = () => waitFor(() => expect(store().snapshot!.workspace.id).toBe('ws_next'));

  it('makes a document of it, shows that, and has the workbench start on it', async () => {
    another();
    const onOpened = vi.fn();
    window.addEventListener(PAPER_OPENED_EVENT, onOpened);
    open();
    press('以此开新精读画布');
    await isOpen();
    expect(api.openPaper).toHaveBeenCalledWith({ input: '1604.06174', parentFolderId: null });
    expect((onOpened.mock.calls[0][0] as CustomEvent).detail).toEqual({ workspaceId: 'ws_next', sourceId: 'src_next' });
    await waitFor(() => expect(api.getPaperDictionary).toHaveBeenLastCalledWith('ws_next'));
    expect(screen.queryByRole('dialog')).toBeNull();
    window.removeEventListener(PAPER_OPENED_EVENT, onOpened);
  });

  it('puts it into the folder of the document it was opened from', async () => {
    useLibraryStore.setState({
      nodes: [{ kind: 'folder', id: 'fld_reading', name: '精读', children: [{ kind: 'document', id: 'ws_sample', title: 'FlashAttention', updatedAt: '2026-01-01T00:00:00.000Z' }] }],
    });
    another();
    open();
    press('以此开新精读画布');
    await isOpen();
    expect(api.openPaper).toHaveBeenCalledWith({ input: '1604.06174', parentFolderId: 'fld_reading' });
  });

  it('not while this document has changes that cannot be saved; it says why', async () => {
    configureWorkspaceStore({ save: vi.fn(async () => Promise.reject(new Error('disk full'))), saveDebounceMs: 10_000 });
    open();
    act(() => store().updateBoxPayload<'note'>(I.note, { markdownContent: 'not saved yet' }));
    press('以此开新精读画布');
    expect(await within(view()).findByText(/「FlashAttention」有改动没能保存，所以没有切换/)).toBeInTheDocument();
    expect(api.openPaper).not.toHaveBeenCalled();
    expect(store().snapshot!.workspace.id).toBe('ws_sample');
  });

  it('needs an arXiv ID or a DOI', () => {
    change((p) => ({ ...p, paper: { ...p.paper, meta: { ...p.paper.meta, arxivId: null, doi: null } } }));
    open();
    expect(within(view()).getByRole('button', { name: '以此开新精读画布' })).toBeDisabled();
  });
});
