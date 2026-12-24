import { describe, expect, it } from 'vitest';
import { materialFor } from '../../src/server/pipeline/material';
import { createBox } from '../../src/shared/factories';
import type { CitationCardBox, FigureTableBox, FoldBox, Quote, WorkspaceSnapshot } from '../../src/shared/types';
import { InMemoryStorageAdapter, makeSampleParsedPaper, makeSampleSnapshot, SAMPLE_IDS as I, SAMPLE_WS_ID } from '../helpers';

interface Place { homeId?: string; page?: number; quote?: Quote; context?: string }

/** What a question or a demo that stands at a place is about. */
async function at(place: Place, change: (s: WorkspaceSnapshot) => void = () => undefined): Promise<string> {
  const storage = new InMemoryStorageAdapter([makeSampleSnapshot()]);
  const paper = makeSampleParsedPaper();
  paper.paragraphs.push({ index: 6, kind: 'equation', text: '(1)', latex: 'a = b', pageNumber: 9, sectionPath: [] });
  paper.figures.push({ id: 'tab-1', kind: 'table', label: 'Table 1', caption: 'The results.', pageNumber: 9, imagePath: null, structuredData: { columns: ['Model', 'Score'], rows: [['ours', '71']] }, cropRect: null });
  await storage.saveParsedPaper(I.source, paper);
  const snapshot = makeSampleSnapshot();
  change(snapshot);
  const where = { workspaceId: SAMPLE_WS_ID, homeId: place.homeId ?? null, page: place.page ? { sourceId: I.source, page: place.page, y: 0.5 } : null };
  return materialFor(
    storage,
    snapshot,
    place.context
      ? createBox({ type: 'interactive', ...where, payload: { contextBoxId: place.context } })
      : createBox({ type: 'qa', ...where, payload: place.quote ? { quote: place.quote } : {} }),
  );
}
const find = <T>(s: WorkspaceSnapshot, id: string) => s.boxes.find((b) => b.id === id) as T;

describe('what a question or a demo is about', () => {
  it('a card: what it says, and the original behind it', async () => {
    const material = await at({ homeId: I.foldMethod });
    for (const part of ['Recomputation', '反向传播时重算 attention', '- 省显存', 'We recompute attention in the backward pass']) expect(material).toContain(part);
    expect(material).not.toContain('IO-aware exact attention');
  });

  it('a page: its number, the section it is in, its words and what is in its figures and tables', async () => {
    const material = await at({ page: 2 });
    for (const part of ['Page 2 of the paper', 'We propose FlashAttention', 'Computing exact attention', 'Figure 1: FlashAttention speedup']) expect(material).toContain(part);
    expect(material).toContain(`In the section "${find<FoldBox>(makeSampleSnapshot(), I.foldClaims).payload.title}"`);
    expect(material).not.toContain('We recompute attention');
    expect(await at({ page: 9 })).toContain('$$ a = b $$\nTable 1: The results.\nModel | Score\nours | 71');
  });

  it('a page without words has its number, and one of a paper that was never read as well', async () => {
    expect(await at({ page: 11 })).toContain('Page 11 of the paper');
  });

  it('a figure or a table: its caption, what it shows, and the cells of a table', async () => {
    const material = await at({ homeId: I.figure }, (s) => {
      find<FigureTableBox>(s, I.figure).payload.structuredData = { columns: ['Model', 'Speedup'], rows: [['GPT-2', '3.5x']] };
    });
    for (const part of ['Figure 1', 'FlashAttention speedup over PyTorch attention on GPT-2.', '在 GPT-2 上相对 PyTorch attention 有明显加速。', 'Model | Speedup', 'GPT-2 | 3.5x']) expect(material).toContain(part);
  });

  it('a paper that is cited: who wrote it, what it says of itself, and how this paper compares', async () => {
    const material = await at({ homeId: I.citation }, (s) => {
      Object.assign(find<CitationCardBox>(s, I.citation).payload, { abstract: 'We propose a systematic approach.', comparisonWithCurrentZh: '- 本文只重算 attention' });
    });
    for (const part of ['Training deep nets with sublinear memory cost', 'T. Chen', '2016', 'We propose a systematic approach.', '本文只重算 attention']) expect(material).toContain(part);
  });

  it('a card of the reader’s own for some pages: the words of these pages', async () => {
    const material = await at({ homeId: 'mine' }, (s) => {
      s.boxes.push(createBox({ type: 'fold', workspaceId: SAMPLE_WS_ID, id: 'mine', payload: { title: '我的卡', sourceId: I.source, pages: [2, 4] } }));
    });
    expect(material).toContain('我的卡');
    for (const part of ['We propose FlashAttention', 'We recompute attention in the backward pass']) expect(material).toContain(part);
    expect(material).not.toContain('Transformers are slow');
  });

  it('where it stands now counts, not where it was made', async () => {
    const inClaims = { text: 'IO', boxId: I.foldClaims, ranges: [] };
    expect(await at({ homeId: I.foldMethod, quote: inClaims })).toContain('We recompute attention');
    expect(await at({ page: 9, context: I.foldMethod })).toContain('The results.');
    expect(await at({ quote: { ...inClaims, boxId: I.foldMethod } })).toContain('We recompute attention');
    expect(await at({ context: I.foldMethod })).toContain('We recompute attention');
    expect(await at({})).toBe('');
  });

  it('words: what they stand with, when they are in that; else the page they are on', async () => {
    const words = (text: string, page: number): Quote => ({ text, sourceId: I.source, page, rects: [] });
    const inCard = await at({ homeId: I.foldMethod, quote: words('recompute attention in the backward pass', 4) });
    expect(inCard).toContain('反向传播时重算 attention');
    expect(inCard).not.toContain('Page 4 of the paper');
    expect(await at({ homeId: I.figure, quote: words('speedup over PyTorch', 2) })).toContain('在 GPT-2 上相对 PyTorch attention 有明显加速。');
    for (const homeId of [undefined, I.foldMethod]) expect(await at({ homeId, page: 4, quote: words('long sequences', 1) })).toMatch(/^Page 1 of the paper\n[^]*Transformers are slow/);
  });
});
