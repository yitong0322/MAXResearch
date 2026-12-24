import { describe, expect, it } from 'vitest';
import { findPagesAgain } from '../../src/server/pipeline/findPagesAgain';
import { buildServer } from '../../src/server';
import { createSymbolEntry } from '../../src/shared/factories';
import type { FigureTableBox, FoldBox, LanguageVocabEntry, MathSymbolEntry, ParsedPaper } from '../../src/shared/types';
import { FakePaperParser, InMemoryStorageAdapter, makeSampleDictionary, makeSampleParsedPaper, makeSampleSnapshot, SAMPLE_IDS, SAMPLE_WS_ID } from '../helpers';

/** Finds every paragraph and figure on page 16. */
class Finder extends FakePaperParser {
  asked: string[] = [];
  constructor(private readonly found: 'all' | 'nothing to do' | 'no pdf' = 'all') {
    super();
  }
  async findPages(pdfPath: string, parsed: ParsedPaper): Promise<ParsedPaper | null> {
    this.asked.push(pdfPath);
    if (this.found === 'no pdf') throw new Error('ENOENT');
    if (this.found === 'nothing to do') return null;
    const on16 = <T extends object>(x: T) => ({ ...x, pageNumber: 16 });
    return { ...parsed, paragraphs: parsed.paragraphs.map(on16), figures: parsed.figures.map(on16), pagesFoundBy: 1 };
  }
}

async function stored() {
  const sample = makeSampleSnapshot();
  sample.sources = sample.sources.map((s) => ({ ...s, storagePath: '/data/paper.pdf' }));
  const storage = new InMemoryStorageAdapter([sample]);
  await storage.saveParsedPaper(SAMPLE_IDS.source, makeSampleParsedPaper());
  const { entries, links } = makeSampleDictionary();
  for (const e of entries) await storage.upsertDictionaryEntry(e);
  for (const l of links) await storage.linkDictionaryEntry(l);
  return { storage, snapshot: (await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))! };
}
const card = (s: { boxes: Array<{ id: string }> }) => s.boxes.find((b) => b.id === SAMPLE_IDS.foldClaims) as FoldBox;

describe('a paper whose pages were looked for in an older way', () => {
  it('has them looked for again in its PDF, for its cards, its figures and its dictionary', async () => {
    const { storage, snapshot } = await stored();
    await storage.upsertDictionaryEntry(createSymbolEntry({
      id: 'sym', workspaceId: SAMPLE_WS_ID, latexSymbol: 'N', meaningZh: '长度',
      definedAtAnchor: { workspaceId: SAMPLE_WS_ID, boxId: SAMPLE_IDS.foldMethod, paragraphIndex: 0, sourceParagraphIndex: 1, pageNumber: 3, quote: null },
    }));
    const parser = new Finder();
    const out = await findPagesAgain(snapshot, storage, parser);

    expect(parser.asked).toEqual(['/data/paper.pdf']);
    expect(card(out).payload.paragraphs.map((p) => p.pageNumber)).toEqual(card(snapshot).payload.paragraphs.map(() => 16));
    expect((out.boxes.find((b) => b.id === SAMPLE_IDS.figure) as FigureTableBox).payload.pageNumber).toBe(16);
    expect((await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!.boxes).toEqual(out.boxes);
    expect((await storage.getParsedPaper(SAMPLE_IDS.source))!.pagesFoundBy).toBe(1);
    expect(((await storage.getDictionaryEntry('sym')) as MathSymbolEntry).definedAtAnchor!.pageNumber).toBe(16);
    const words = (await storage.listDictionary({ workspaceId: SAMPLE_WS_ID })).map((i) => i.link?.firstAnchor).filter((a) => a?.sourceParagraphIndex != null);
    expect(words.map((a) => a!.pageNumber)).toEqual(words.map(() => 16));
  });

  it('keeps the page of a word whose sentence is not in the paper', async () => {
    const { storage, snapshot } = await stored();
    const word = (await storage.getDictionaryEntry(SAMPLE_IDS.vocabIntractable)) as LanguageVocabEntry;
    await storage.upsertDictionaryEntry({ ...word, examples: [{ ...word.examples[0], sentence: 'From somewhere else.', pageNumber: 9 }] });
    await findPagesAgain(snapshot, storage, new Finder());
    expect(((await storage.getDictionaryEntry(SAMPLE_IDS.vocabIntractable)) as LanguageVocabEntry).examples[0].pageNumber).toBe(9);
  });

  it('opens as it was when there is nothing to look for, or the PDF is gone', async () => {
    for (const how of ['nothing to do', 'no pdf'] as const) {
      const { storage, snapshot } = await stored();
      expect(await findPagesAgain(snapshot, storage, new Finder(how))).toBe(snapshot);
      expect((await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!.workspace.updatedAt).toBe(snapshot.workspace.updatedAt);
    }
    const { storage, snapshot } = await stored();
    expect(await findPagesAgain(snapshot, storage, new FakePaperParser())).toBe(snapshot);
  });

  it('is what the web gets when it opens the paper', async () => {
    const { storage } = await stored();
    const app = buildServer({ storage, parser: new Finder(), dataDir: '/nowhere' });
    const res = await app.inject({ method: 'GET', url: `/api/workspaces/${SAMPLE_WS_ID}` });
    expect(card(res.json().snapshot).payload.paragraphs[0].pageNumber).toBe(16);
    await app.close();
  });
});
