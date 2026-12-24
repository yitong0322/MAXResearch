// Finding words anywhere in the document, also in what is folded away and in its dictionary, and being led to where they
// stand.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createBox } from '../../src/shared/factories';
import { toSentencePairs } from '../../src/shared/text';
import type { NoteBox, PaperDictionaryItem, WorkspaceSnapshot } from '../../src/shared/types';
import { GlobalSearchModal, reveal } from '../../src/web/components/panels/GlobalSearchModal';
import { useKnowledgeStore } from '../../src/web/store/knowledgeStore';
import { goToWords } from '../../src/web/store/uncover';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { searchWorkspace } from '../../src/web/utils/search';
import { makeSampleDictionary, makeSampleSnapshot, SAMPLE_IDS as I } from '../helpers';
import { allBut, cardId, figureId, highlight, makePaper, nodeId, onPage } from '../helpers/paper';

const store = () => useWorkspaceStore.getState();
const load = (document: WorkspaceSnapshot) => {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(document);
};
const paperItems = (): PaperDictionaryItem[] => {
  const { entries, links } = makeSampleDictionary();
  return entries.map((entry) => ({ entry, link: links.find((l) => l.entryId === entry.id) ?? null }));
};

beforeEach(() => useKnowledgeStore.setState({ workspaceId: 'ws_sample', paperItems: paperItems(), readNext: [], status: 'ready', error: null }));

describe('searchWorkspace', () => {
  const { boxes } = makeSampleSnapshot();

  it('finds words of the original, and says in which paragraph and on which page they are', () => {
    const hit = searchWorkspace(boxes, 'backward pass').find((h) => h.field === 'full');
    expect(hit).toMatchObject({ boxId: I.foldMethod, boxType: 'fold', paragraphIndex: 1, pageNumber: 4 });
    expect(hit!.snippet.toLowerCase()).toContain('backward pass');
  });

  it('a paragraph counts once, whether its English or its translation has the words, or both', () => {
    const text = 'We use tiling here.';
    const box = createBox({
      type: 'fold',
      workspaceId: 'ws',
      payload: { paragraphs: [{ sourceParagraphIndex: 0, kind: 'text', text, pageNumber: 3, sentences: toSentencePairs(text).map((s) => ({ ...s, zhAssist: '这里用 tiling 分块。' })) }] },
    });
    expect(searchWorkspace([box], 'tiling')).toEqual([expect.objectContaining({ field: 'full', paragraphIndex: 0, pageNumber: 3, snippet: 'We use tiling here.' })]);
    expect(searchWorkspace([box], '分块')).toEqual([expect.objectContaining({ field: 'full', paragraphIndex: 0, snippet: '这里用 tiling 分块。' })]);
  });

  it('finds captions, cited papers, questions, demos and the dictionary', () => {
    const fields = (query: string) => searchWorkspace(boxes, query, paperItems()).map((h) => `${h.field}:${h.boxId ?? h.entryId}`);
    expect(searchWorkspace(boxes, 'speedup').find((h) => h.field === 'caption')).toMatchObject({ boxId: I.figure, pageNumber: 2 });
    expect(fields('序列长度')).toEqual([`dictionary:${I.symbolN}`]);
  });

  it('finds marked words, with their page, and a note or a question by the words it is about', () => {
    const on = (query: string, id: string) => searchWorkspace(boxes, query).find((h) => h.boxId === id);
    expect(on('missing principle', I.highlight)).toMatchObject({ boxType: 'highlight', field: 'highlight', pageNumber: 1, snippet: 'a missing principle' });
    const note = boxes.find((b) => b.id === I.annotation) as NoteBox;
    expect(on(note.payload.quote!.text.slice(0, 12), I.annotation)).toMatchObject({ field: 'note', pageNumber: 2 });
    expect(on('IO-aware', I.qa)).toMatchObject({ field: 'qa', pageNumber: 1 });
  });

  it('nothing for an empty line, in capitals or not, titles first', () => {
    expect(searchWorkspace(boxes, '   ')).toEqual([]);
    expect(searchWorkspace(boxes, 'RECOMPUTATION')[0]).toMatchObject({ boxId: I.foldMethod, field: 'title' });
  });

  it('an excerpt has its formulas whole, and none of the signs a PDF has no letter for', () => {
    const note = (markdownContent: string) => createBox({ type: 'note', workspaceId: 'ws', payload: { markdownContent } });
    const excerpt = (text: string, query: string) => searchWorkspace([note(text)], query)[0].snippet;
    const long = '$\\sum_{k=-\\infty}^{\\infty} c_k e^{i 2 \\pi k t}$';
    expect(excerpt(`a periodic signal ${long} and its coefficients`, 'and its')).toBe(`…${long} and its coefficients`);
    expect(excerpt(`its coefficients ${long} of a periodic signal`, 'coefficients')).toBe(`its coefficients ${long}…`);
    expect(excerpt('the two eigenvalues of M: \uE0F71 and \uE0F72', 'and')).toBe('the two eigenvalues of M: 1 and 2');
  });
});

describe('being led to a hit', () => {
  const paper = (pages = true) =>
    makePaper({
      kind: pages ? 'pdf' : 'arxiv',
      pageCount: pages ? 20 : null,
      tree: ['A', 'B'].map((title, i) => ({ title, ...(pages ? { pages: [i * 3 + 1, i * 3 + 3] as [number, number] } : { text: ['One.', 'Two.', 'Three.'] }) })),
      figures: [{ label: 'Figure 1', page: 2, home: 'A' }],
      extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('B') }), ...(pages ? [highlight(ws, 'marked', onPage(2, 'words of A'))] : [])],
    });
  beforeEach(() => load(paper()));
  const view = () => store().snapshot!.workspace.view;

  it('a card, a figure or a note is picked and gone to in the view that is open', () => {
    store().setView('nested');
    for (const [boxId, field] of [[cardId('B'), 'takeaway'], [figureId('Figure 1'), 'caption'], ['note', 'note']] as const) {
      reveal({ boxId, field, paragraphIndex: null }, '…');
      expect(store().ui.selectedBoxIds).toEqual([boxId]);
      expect(store().ui.goTo).toMatchObject({ kind: 'box', id: boxId });
    }
    expect(view()).toBe('nested');
  });

  it('words of the original are on their page, in 通读, to be found there by what stands around them', () => {
    store().setView('tree');
    reveal({ boxId: cardId('B'), field: 'full', paragraphIndex: 1 }, ' WORDS of');
    expect(view()).toBe('read');
    expect(store().ui.selectedBoxIds).toEqual([cardId('B')]);
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: { text: 'words of', sourceId: 'src', page: 5, rects: [], before: 'The ', after: ' B on page 5.' } });
  });

  it('of words of its translation, the sentence they translate', () => {
    const text = 'One thing. Another thing here.';
    load(makePaper({ tree: [{ title: 'A', pages: [1, 1], card: { paragraphs: [{ sourceParagraphIndex: 0, kind: 'text', text, pageNumber: 1, sentences: toSentencePairs(text).map((s, i) => ({ ...s, zhAssist: ['一件事。', '这里另一件。'][i] })) }] } }] }));
    reveal({ boxId: cardId('A'), field: 'full', paragraphIndex: 0 }, '另一件');
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: { text: 'Another thing here.', page: 1 } });
  });

  it('marked words are there too, and they are picked', () => {
    store().setView('nested');
    reveal({ boxId: 'marked', field: 'highlight', paragraphIndex: null }, 'words');
    expect(view()).toBe('read');
    expect(store().ui.selectedBoxIds).toEqual(['marked']);
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: onPage(2, 'words of A') });
  });

  it('of a paper without a PDF, in the paragraph itself', () => {
    load(paper(false));
    reveal({ boxId: cardId('B'), field: 'full', paragraphIndex: 2 }, 'three');
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: { text: 'Three', boxId: cardId('B'), ranges: [{ paragraphIndex: 2, start: 0, end: 5 }] } });
  });

  it('where the paper is folded, that section is opened and the others stay as they are', () => {
    store().setLevel('takeaway');
    store().toggleOpened(nodeId('A'));
    reveal({ boxId: cardId('B'), field: 'full', paragraphIndex: 1 }, 'words');
    expect(store().ui.opened.read).toEqual([nodeId('A'), nodeId('B')]);
    reveal({ boxId: cardId('B'), field: 'full', paragraphIndex: 2 }, 'words');
    expect(store().ui.opened.read).toEqual([nodeId('A'), nodeId('B')]); // open already
  });

  it('marked words open the section that has them', () => {
    store().setLevel('takeaway');
    reveal({ boxId: 'marked', field: 'highlight', paragraphIndex: null }, 'words');
    expect(store().ui.opened.read).toEqual([nodeId('A')]);
  });

  it('words of an answer, or of the sentence of a card, lead to that, in the view that is open', () => {
    store().setView('nested');
    goToWords({ text: '一句回答', boxId: 'note', ranges: [] });
    expect([view(), store().ui.goTo]).toMatchObject(['nested', { kind: 'box', id: 'note' }]);
  });

  it('among the sentences the one that is opened is about the section this one is in', () => {
    load(makePaper({ tree: [{ title: 'A', kids: [{ title: 'a', kids: [{ title: 'deep', pages: [1, 3] }] }, { title: 'b', pages: [4, 5] }] }] }));
    store().setLevel('takeaway');
    reveal({ boxId: cardId('deep'), field: 'full', paragraphIndex: 1 }, 'words');
    expect(store().ui.opened.read).toEqual([nodeId('a')]);
    store().setLevel('topic');
    reveal({ boxId: cardId('deep'), field: 'full', paragraphIndex: 1 }, 'words');
    expect(store().ui.opened.read).toEqual([nodeId('deep')]);
  });

  it('the sentence of a card and its points are opened where they are folded away, and nothing else', () => {
    const opens = (field: 'takeaway' | 'key') => {
      reveal({ boxId: cardId('B'), field, paragraphIndex: null }, 'B');
      reveal({ boxId: cardId('B'), field, paragraphIndex: null }, 'B'); // open already
      const { views } = store().snapshot!.workspace;
      const ids = [...store().ui.opened[view()]].sort();
      store().setLevel(views[view()].level); // folds all of it again
      return ids;
    };
    const [card, section] = [cardId('B'), nodeId('B')];
    const at = (level: 'full' | 'takeaway' | 'topic') => {
      store().setLevel(level);
      return { takeaway: opens('takeaway'), key: opens('key') };
    };
    expect(at('full')).toEqual({ takeaway: [], key: [card] });
    expect(at('takeaway')).toEqual({ takeaway: [], key: [card, section] });
    expect(at('topic')).toEqual({ takeaway: [section], key: [card, section] });
    store().setView('nested');
    expect(at('full')).toEqual({ takeaway: [], key: [] });
    expect(at('takeaway')).toEqual({ takeaway: [], key: [card] });
    expect(at('topic')).toEqual({ takeaway: [card], key: [card] });
    store().setView('tree');
    expect(at('topic')).toEqual({ takeaway: [section], key: [section] });
  });

  it('a filter or a branch is given up only when it hides the hit', () => {
    store().setHidden(allBut('note'));
    store().setBranch(nodeId('B'));
    reveal({ boxId: cardId('B'), field: 'title', paragraphIndex: null }, 'B');
    expect(store().ui).toMatchObject({ hidden: allBut('note'), branchId: nodeId('B') });
    reveal({ boxId: cardId('A'), field: 'title', paragraphIndex: null }, 'A');
    expect(store().ui).toMatchObject({ hidden: [], branchId: null });
    store().setBranch(nodeId('A'));
    reveal({ boxId: 'marked', field: 'highlight', paragraphIndex: null }, 'words'); // in A
    expect(store().ui.branchId).toBe(nodeId('A'));
    store().setBranch(nodeId('B'));
    reveal({ boxId: 'marked', field: 'highlight', paragraphIndex: null }, 'words');
    expect(store().ui.branchId).toBeNull();
  });

  it('what has been deleted meanwhile leads nowhere', () => {
    reveal({ boxId: 'gone', field: 'title', paragraphIndex: null }, 'A');
    expect(store().ui.goTo).toBeNull();
  });
});

describe('the search panel', () => {
  const type = (value: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value } });

  it('lists what it finds; a press leads there and closes it', () => {
    load(makeSampleSnapshot());
    const onClose = vi.fn();
    render(<GlobalSearchModal open onClose={onClose} />);
    type('instead of storing');
    fireEvent.click(screen.getByRole('option', { name: /instead of storing/ }));
    expect(store().ui.selectedBoxIds).toEqual([I.foldMethod]);
    expect(store().ui.goTo).not.toBeNull();
    expect(onClose).toHaveBeenCalled();
  });

  it('a formula is drawn as one; words found in it have all of it marked', () => {
    load(makePaper({ tree: ['A', 'B'].map((title) => ({ title, pages: [1, 1] as [number, number], card: { levels: { takeaway: `由 $\\frac{a}{b}$ 得到 ${title}`, key: [] } } })) }));
    render(<GlobalSearchModal open onClose={() => {}} />);
    const marked = () => screen.getAllByRole('option')[0].querySelector('mark')!;
    type('得到');
    expect(screen.getAllByRole('option')[0].querySelector('.katex')).not.toBeNull();
    expect(marked()).toHaveTextContent('得到');
    type('frac');
    expect(marked().querySelector('.katex')).not.toBeNull();
  });

  it('each hit has the name of its block, what of it has the words, and the page they are on', () => {
    load(makeSampleSnapshot());
    render(<GlobalSearchModal open onClose={() => {}} />);
    type('instead of storing');
    expect(screen.getByRole('option')).toHaveTextContent('Recomputation原文 · P.4');
    type('speedup over');
    expect(screen.getByRole('option')).toHaveTextContent('Figure 1图注 · P.2');
  });

  it('without page numbers it says which paragraph', () => {
    load(makePaper({ pageCount: null, tree: [{ title: 'A', text: ['One here.', 'Two here.'] }] }));
    render(<GlobalSearchModal open onClose={() => {}} />);
    type('Two');
    expect(screen.getByRole('option')).toHaveTextContent('A原文 · 第 2 段');
  });

  it('a hit in the dictionary opens it there', () => {
    load(makeSampleSnapshot());
    render(<GlobalSearchModal open onClose={() => {}} />);
    type('序列长度');
    fireEvent.click(screen.getByRole('option'));
    expect(store().ui.dictionaryDrawer).toEqual({ scope: 'paper', tab: 'math_symbol', entryId: I.symbolN });
  });

  it('the arrow keys and Enter do the same', () => {
    load(makeSampleSnapshot());
    const onClose = vi.fn();
    render(<GlobalSearchModal open onClose={onClose} />);
    type('tiling');
    expect(screen.getAllByRole('option').length).toBeGreaterThan(1);
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    expect(store().ui.selectedBoxIds).toHaveLength(1);
    expect(onClose).toHaveBeenCalled();
  });

  it('says when nothing matches', () => {
    load(makeSampleSnapshot());
    render(<GlobalSearchModal open onClose={() => {}} />);
    type('zzzz-not-there');
    expect(screen.getByText('没有找到「zzzz-not-there」')).toBeInTheDocument();
  });
});
