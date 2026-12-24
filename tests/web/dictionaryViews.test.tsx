import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { useKnowledgeStore } from '../../src/web/store/knowledgeStore';
import { PaperDictionaryDrawer } from '../../src/web/components/dictionary/PaperDictionaryDrawer';
import { GlobalDictionaryView, groupByPaper } from '../../src/web/components/dictionary/GlobalDictionaryView';
import { isOnPage } from '../../src/shared/cardText';
import type { DictionaryEntry, FoldBox, PageQuote, PaperDictionaryItem } from '../../src/shared/types';
import { api } from '../../src/web/api/client';
import { makeSampleDictionary, makeSampleSnapshot, SAMPLE_IDS } from '../helpers';

vi.mock('../../src/web/api/client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/web/api/client')>();
  return {
    ...mod,
    api: {
      updateDictionaryEntry: vi.fn(),
      getGlobalDictionary: vi.fn(),
      exportDictionary: vi.fn(),
      getWorkspace: vi.fn(),
      getPaperDictionary: vi.fn(async () => ({ items: [] })),
      listReadNext: vi.fn(async () => ({ items: [] })),
    },
  };
});

const I = SAMPLE_IDS;
const mocked = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

/** The same items with the first occurrence of HBM in another paper (ws_other), at the same card and paragraph. */
function inOtherPaper(items: PaperDictionaryItem[]): PaperDictionaryItem[] {
  return items.map((it) =>
    it.entry.id === I.termHbm && it.entry.kind === 'domain_term' && it.entry.firstAnchor
      ? { ...it, entry: { ...it.entry, firstAnchor: { ...it.entry.firstAnchor, workspaceId: 'ws_other' } } }
      : it,
  );
}

/** What the server has for that other paper: the sample canvas under another id. */
function otherPaper() {
  const other = makeSampleSnapshot();
  other.workspace = { ...other.workspace, id: 'ws_other', title: 'Longformer' };
  for (const b of other.boxes) b.workspaceId = 'ws_other';
  return other;
}

/** The words of a page one has been led to. */
function goneTo(): PageQuote | null {
  const { goTo } = useWorkspaceStore.getState().ui;
  return goTo?.kind === 'words' && isOnPage(goTo.quote) ? goTo.quote : null;
}

function paperItems(): PaperDictionaryItem[] {
  const { entries, links } = makeSampleDictionary();
  return entries.map((entry) => ({ entry, link: links.find((l) => l.entryId === entry.id) ?? null }));
}

beforeEach(() => {
  vi.clearAllMocks();
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
  useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
  useKnowledgeStore.setState({ workspaceId: 'ws_sample', paperItems: paperItems(), readNext: [], status: 'ready', error: null });
  mocked.updateDictionaryEntry.mockImplementation(async (id: string, { patch }: { patch: Partial<DictionaryEntry> }) => {
    const entry = useKnowledgeStore.getState().paperItems.find((i) => i.entry.id === id)!.entry;
    return { entry: { ...entry, ...patch } };
  });
});

describe('PaperDictionaryDrawer', () => {
  it('stays closed until ui.dictionaryDrawer opens it, then shows the requested tab', () => {
    const { container } = render(<PaperDictionaryDrawer />);
    expect(container).toBeEmptyDOMElement();
    act(() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'paper', tab: 'domain_term', entryId: I.termHbm }));
    const drawer = screen.getByRole('complementary', { name: '本篇词典' });
    expect(within(drawer).getByRole('article', { name: 'Self-Attention' })).toBeInTheDocument();
    expect(within(drawer).getByRole('article', { name: 'HBM' })).toBeInTheDocument();
    expect(within(drawer).queryByRole('article', { name: 'intractable' })).toBeNull();
    expect(within(drawer).getByRole('radio', { name: '专业术语 2' })).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(within(drawer).getByRole('radio', { name: '数学符号 1' }));
    expect(useWorkspaceStore.getState().ui.dictionaryDrawer?.tab).toBe('math_symbol');
    expect(within(drawer).getByText('序列长度')).toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole('radio', { name: '语言生词 1' }));
    expect(within(drawer).getByText('/ɪnˈtræktəbl/')).toBeInTheDocument();
  });

  it('changes mastery, reclassifies and edits the meaning through the server', async () => {
    act(() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'paper', tab: 'domain_term', entryId: null }));
    render(<PaperDictionaryDrawer />);
    const card = screen.getByRole('article', { name: 'Self-Attention' });

    fireEvent.click(within(card).getByRole('radio', { name: '已掌握' }));
    await waitFor(() => expect(mocked.updateDictionaryEntry).toHaveBeenCalledWith(I.termAttention, { patch: { masteryStatus: 'mastered' } }));
    await waitFor(() => expect(within(screen.getByRole('article', { name: 'Self-Attention' })).getByRole('radio', { name: '已掌握' })).toHaveAttribute('aria-checked', 'true'));

    fireEvent.click(within(screen.getByRole('article', { name: 'Self-Attention' })).getByRole('button', { name: '编辑释义' }));
    fireEvent.change(screen.getByRole('textbox', { name: '编辑释义' }), { target: { value: '每个位置看所有位置' } });
    fireEvent.click(screen.getByRole('button', { name: '保存释义' }));
    await waitFor(() => expect(mocked.updateDictionaryEntry).toHaveBeenCalledWith(I.termAttention, { patch: { intuitionZh: '每个位置看所有位置' } }));

    fireEvent.click(within(screen.getByRole('article', { name: 'HBM' })).getByRole('button', { name: '改为语言生词' }));
    await waitFor(() => expect(mocked.updateDictionaryEntry).toHaveBeenCalledWith(I.termHbm, { patch: { kind: 'language_vocab' } }));
  });

  it('jumps to the first occurrence in this paper', async () => {
    act(() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'paper', tab: 'domain_term', entryId: null }));
    render(<PaperDictionaryDrawer />);
    fireEvent.click(within(screen.getByRole('article', { name: 'HBM' })).getByRole('button', { name: '跳到首次出现' }));
    await waitFor(() => expect(goneTo()).toMatchObject({ text: 'HBM', sourceId: I.source, page: 2 }));
    expect(goneTo()!.before).toMatch(/high bandwidth memory \($/); // which of those on the page it is
    expect(mocked.getWorkspace).not.toHaveBeenCalled();
  });

  describe('a word that is written otherwise there', () => {
    const jump = async (id: string, tab: 'domain_term' | 'math_symbol', change: Partial<DictionaryEntry>, name: string) => {
      const items = paperItems().map((i) => (i.entry.id === id ? ({ ...i, entry: { ...i.entry, ...change } } as PaperDictionaryItem) : i));
      useKnowledgeStore.setState({ paperItems: items });
      act(() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'paper', tab, entryId: null }));
      render(<PaperDictionaryDrawer />);
      fireEvent.click(within(screen.getByRole('article', { name })).getByRole('button', { name: '跳到首次出现' }));
      await waitFor(() => expect(goneTo()).not.toBeNull());
      return goneTo()!.text;
    };
    const anchor = (boxId: string, paragraphIndex: number, quote: string | null) => ({ workspaceId: 'ws_sample', boxId, paragraphIndex, sourceParagraphIndex: null, pageNumber: 2, quote });

    it('its other name', async () => {
      expect(await jump(I.termHbm, 'domain_term', { canonicalTerm: '高带宽显存' }, '高带宽显存')).toBe('high bandwidth memory');
    });

    it('or else the sentence it was met in', async () => {
      const said = 'uses tiling to reduce the number of memory reads/writes';
      expect(await jump(I.termHbm, 'domain_term', { canonicalTerm: '高带宽显存', aliases: [], firstAnchor: anchor(I.foldClaims, 2, said) }, '高带宽显存')).toBe(said);
    });

    it('a symbol stands in a formula', async () => {
      const method = useWorkspaceStore.getState().snapshot!.boxes.find((b) => b.id === I.foldMethod) as FoldBox;
      const at = method.payload.paragraphs.findIndex((p) => p.kind === 'text' && /\$[^$]+\$/.test(p.text));
      const [formula] = /\$[^$]+\$/.exec(method.payload.paragraphs[at].text)!;
      const latexSymbol = formula.slice(1, -1);
      expect(await jump(I.symbolN, 'math_symbol', { latexSymbol, definedAtAnchor: anchor(I.foldMethod, at, null) }, latexSymbol)).toBe(formula);
    });
  });

  it('a word from a page that no card speaks of: to the word on that page', async () => {
    act(() => useWorkspaceStore.getState().removeBoxes([I.foldClaims, I.foldMethod]));
    act(() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'paper', tab: 'domain_term', entryId: null }));
    render(<PaperDictionaryDrawer />);
    fireEvent.click(within(screen.getByRole('article', { name: 'HBM' })).getByRole('button', { name: '跳到首次出现' }));
    await waitFor(() => expect(goneTo()).toMatchObject({ text: 'HBM', sourceId: I.source, rects: [] }));
    expect(goneTo()!.page).toBeGreaterThan(0);
  });

  it('a term first seen in another paper, while this document cannot be saved: no switch, and the drawer says why', async () => {
    configureWorkspaceStore({ save: vi.fn(async () => Promise.reject(new Error('disk full'))), saveDebounceMs: 10_000 });
    useKnowledgeStore.setState({ paperItems: inOtherPaper(paperItems()) });
    act(() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'paper', tab: 'domain_term', entryId: null }));
    render(<PaperDictionaryDrawer />);
    act(() => useWorkspaceStore.getState().setBilingualGlobal(true)); // a change the server will not take
    fireEvent.click(within(screen.getByRole('article', { name: 'HBM' })).getByRole('button', { name: '跳到首次出现' }));
    const drawer = screen.getByRole('complementary', { name: '本篇词典' });
    expect(await within(drawer).findByText(/「FlashAttention」有改动没能保存，所以没有切换/)).toBeInTheDocument();
    expect(useWorkspaceStore.getState().snapshot!.workspace.id).toBe('ws_sample');
    expect(mocked.getWorkspace).not.toHaveBeenCalled();
  });

  it('filters by text', () => {
    act(() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'paper', tab: 'domain_term', entryId: null }));
    render(<PaperDictionaryDrawer />);
    fireEvent.change(screen.getByRole('textbox', { name: '在本篇词典中查找' }), { target: { value: '显存' } });
    expect(screen.queryByRole('article', { name: 'Self-Attention' })).toBeNull();
    expect(screen.getByRole('article', { name: 'HBM' })).toBeInTheDocument();
  });
});

describe('GlobalDictionaryView', () => {
  it('groups examples and roles by paper', () => {
    const [attention, , vocab] = makeSampleDictionary().entries;
    expect(groupByPaper(attention)).toEqual([{ paperTitle: 'FlashAttention', workspaceId: 'ws_sample', lines: ['被加速的对象'] }]);
    expect(groupByPaper(vocab)[0].lines[0]).toContain('intractable');
  });

  it('loads with filters, shows papers, and exports Markdown / CSV', async () => {
    mocked.getGlobalDictionary.mockResolvedValue({ items: paperItems() });
    mocked.exportDictionary.mockResolvedValue({ blob: new Blob(['# x']), fileName: 'dictionary.md' });
    const createObjectURL = vi.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });

    act(() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'global', tab: 'domain_term', entryId: null }));
    render(<GlobalDictionaryView />);
    const dialog = screen.getByRole('dialog', { name: '全局词典' });
    await waitFor(() => expect(within(dialog).getByText('共 4 个词条')).toBeInTheDocument());
    expect(mocked.getGlobalDictionary).toHaveBeenLastCalledWith({});
    expect(within(dialog).getAllByLabelText('出自 FlashAttention').length).toBeGreaterThan(0);

    fireEvent.click(within(screen.getByRole('radiogroup', { name: '词条分类' })).getByRole('radio', { name: '专业术语' }));
    fireEvent.click(within(screen.getByRole('radiogroup', { name: '掌握程度' })).getByRole('radio', { name: '学习中' }));
    await waitFor(() => expect(mocked.getGlobalDictionary).toHaveBeenLastCalledWith({ kind: 'domain_term', mastery: 'learning' }));

    fireEvent.click(within(dialog).getByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(mocked.exportDictionary).toHaveBeenCalledWith({ format: 'csv', kind: 'domain_term', mastery: 'learning' }));
    expect(createObjectURL).toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
    expect(useWorkspaceStore.getState().ui.dictionaryDrawer).toBeNull();
  });

  /** The global dictionary open on the terms, with HBM first seen in another paper. */
  async function openOnTerms() {
    mocked.getGlobalDictionary.mockResolvedValue({ items: inOtherPaper(paperItems()) });
    act(() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'global', tab: 'domain_term', entryId: null }));
    render(<GlobalDictionaryView />);
    const dialog = screen.getByRole('dialog', { name: '全局词典' });
    await waitFor(() => expect(within(dialog).getByRole('article', { name: 'HBM' })).toBeInTheDocument());
    return dialog;
  }

  it('jumping to a term first seen in another paper opens that paper, closes the dictionary and flies to the card', async () => {
    mocked.getWorkspace.mockResolvedValue({ snapshot: otherPaper() });
    const dialog = await openOnTerms();
    fireEvent.click(within(within(dialog).getByRole('article', { name: 'HBM' })).getByRole('button', { name: '跳到首次出现' }));
    await waitFor(() => expect(useWorkspaceStore.getState().snapshot!.workspace.id).toBe('ws_other'));
    expect(mocked.getWorkspace).toHaveBeenCalledWith('ws_other');
    await waitFor(() => expect(useWorkspaceStore.getState().ui.goTo).toMatchObject({ kind: 'words', quote: { text: 'HBM', sourceId: I.source, page: 2 } }));
    expect(useWorkspaceStore.getState().ui.dictionaryDrawer).toBeNull();
    expect(screen.queryByRole('dialog', { name: '全局词典' })).not.toBeInTheDocument();
  });

  it('jumping to a term in the paper that is open closes the dictionary and flies to the card', async () => {
    mocked.getGlobalDictionary.mockResolvedValue({ items: paperItems() });
    act(() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'global', tab: 'domain_term', entryId: null }));
    render(<GlobalDictionaryView />);
    const dialog = screen.getByRole('dialog', { name: '全局词典' });
    await waitFor(() => expect(within(dialog).getByRole('article', { name: 'HBM' })).toBeInTheDocument());
    fireEvent.click(within(within(dialog).getByRole('article', { name: 'HBM' })).getByRole('button', { name: '跳到首次出现' }));
    await waitFor(() => expect(useWorkspaceStore.getState().ui.dictionaryDrawer).toBeNull());
    expect(useWorkspaceStore.getState().ui.goTo).toMatchObject({ kind: 'words', quote: { text: 'HBM', sourceId: I.source, page: 2 } });
    expect(mocked.getWorkspace).not.toHaveBeenCalled();
  });

  it('while the open document cannot be saved, a jump to another paper does not happen: the dictionary stays open and says why', async () => {
    configureWorkspaceStore({ save: vi.fn(async () => Promise.reject(new Error('disk full'))), saveDebounceMs: 10_000 });
    const dialog = await openOnTerms();
    act(() => useWorkspaceStore.getState().setBilingualGlobal(true)); // a change the server will not take
    fireEvent.click(within(within(dialog).getByRole('article', { name: 'HBM' })).getByRole('button', { name: '跳到首次出现' }));
    expect(await screen.findByText(/「FlashAttention」有改动没能保存，所以没有切换/)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '全局词典' })).toBeInTheDocument();
    expect(useWorkspaceStore.getState().snapshot!.workspace.id).toBe('ws_sample');
    expect(mocked.getWorkspace).not.toHaveBeenCalled();
  });
});
