import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSampleDictionary, makeSampleReadNext, SAMPLE_IDS, SAMPLE_WS_ID } from '../helpers';

const api = vi.hoisted(() => ({
  getPaperDictionary: vi.fn(),
  listReadNext: vi.fn(),
  updateDictionaryEntry: vi.fn(),
  unlinkDictionaryEntry: vi.fn(),
  addReadNext: vi.fn(),
  updateReadNext: vi.fn(),
  deleteReadNext: vi.fn(),
}));
vi.mock('../../src/web/api/client', () => ({ api }));

import { masteryOf, readNextCounts, useKnowledgeStore } from '../../src/web/store/knowledgeStore';

const store = () => useKnowledgeStore.getState();

describe('knowledgeStore', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const { entries, links } = makeSampleDictionary();
    api.getPaperDictionary.mockResolvedValue({
      items: entries.map((entry) => ({ entry, link: links.find((l) => l.entryId === entry.id) ?? null })),
    });
    api.listReadNext.mockResolvedValue({ items: [makeSampleReadNext()] });
    store().reset();
    await store().loadForWorkspace(SAMPLE_WS_ID);
  });

  it('loads the paper dictionary and read-next list', () => {
    expect(store().status).toBe('ready');
    expect(store().paperItems).toHaveLength(4);
    expect(masteryOf(store(), SAMPLE_IDS.termHbm)).toBe('mastered');
    expect(masteryOf(store(), SAMPLE_IDS.symbolN)).toBeUndefined();
    expect(readNextCounts(store())).toEqual({ papers: 1, concepts: 0 });
  });

  it('setMastery stores the server answer', async () => {
    const entry = { ...store().paperItems.find((i) => i.entry.id === SAMPLE_IDS.termAttention)!.entry, masteryStatus: 'mastered' };
    api.updateDictionaryEntry.mockResolvedValue({ entry });
    await store().setMastery(SAMPLE_IDS.termAttention, 'mastered');
    expect(api.updateDictionaryEntry).toHaveBeenCalledWith(SAMPLE_IDS.termAttention, { patch: { masteryStatus: 'mastered' } });
    expect(masteryOf(store(), SAMPLE_IDS.termAttention)).toBe('mastered');
  });

  it('a failed write leaves the store unchanged', async () => {
    api.updateDictionaryEntry.mockRejectedValue(new Error('offline'));
    await expect(store().setMastery(SAMPLE_IDS.termAttention, 'mastered')).rejects.toThrow('offline');
    expect(masteryOf(store(), SAMPLE_IDS.termAttention)).toBe('learning');
  });

  it('mergeItems takes what the server found for this paper and leaves out what it found for another', () => {
    const term = (id: string) => ({ entry: { ...store().paperItems[0].entry, id }, link: null });
    store().mergeItems([term('t_other')], 'ws_other'); // an answer for a document the user has left
    expect(store().paperItems).toHaveLength(4);
    store().mergeItems([term('t_mine')], SAMPLE_WS_ID);
    expect(store().paperItems.map((i) => i.entry.id)).toContain('t_mine');
    store().mergeItems([term('t_any')]); // no document named: as before
    expect(store().paperItems).toHaveLength(6);
  });

  it('a read-next item whose answer arrives after another document was opened is not listed there', async () => {
    let answer!: (value: { item: ReturnType<typeof makeSampleReadNext> }) => void;
    api.addReadNext.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const adding = store().addReadNext({ kind: 'concept', label: 'IO complexity' });
    api.getPaperDictionary.mockResolvedValue({ items: [] });
    api.listReadNext.mockResolvedValue({ items: [] });
    await store().loadForWorkspace('ws_other');
    const item = { ...makeSampleReadNext(), id: 'rn_late', kind: 'concept' as const, label: 'IO complexity' };
    answer({ item });
    expect(await adding).toEqual(item); // the caller still gets it: it was saved for the document it was asked for
    expect(api.addReadNext).toHaveBeenCalledWith(SAMPLE_WS_ID, { kind: 'concept', label: 'IO complexity' });
    expect(store().workspaceId).toBe('ws_other');
    expect(store().readNext).toEqual([]);
  });

  it('adds, updates and removes read-next items', async () => {
    const item = { ...makeSampleReadNext(), id: 'rn2', kind: 'concept' as const, label: 'IO complexity' };
    api.addReadNext.mockResolvedValue({ item });
    await store().addReadNext({ kind: 'concept', label: 'IO complexity' });
    expect(readNextCounts(store())).toEqual({ papers: 1, concepts: 1 });
    api.updateReadNext.mockResolvedValue({ item: { ...item, status: 'done' } });
    await store().updateReadNext('rn2', { status: 'done' });
    expect(readNextCounts(store())).toEqual({ papers: 1, concepts: 0 });
    api.deleteReadNext.mockResolvedValue(undefined);
    await store().removeReadNext('rn2');
    expect(store().readNext).toHaveLength(1);
  });
});
