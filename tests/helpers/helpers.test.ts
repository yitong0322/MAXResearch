import { describe, expect, it } from 'vitest';
import {
  FakeModelGateway,
  FakePaperParser,
  FakeScholar,
  InMemoryStorageAdapter,
  makeSampleDictionary,
  makeSampleParsedPaper,
  makeSampleReadNext,
  makeSampleSnapshot,
  SAMPLE_IDS,
  SAMPLE_PAPER_META,
  SAMPLE_WS_ID,
} from './index';
import { createBox } from '../../src/shared/factories';
import { WorkspaceSnapshotSchema, DictionaryEntrySchema, ReadNextItemSchema } from '../../src/shared/schemas';

describe('test helpers', () => {
  it('sample data passes the shared schemas', () => {
    expect(WorkspaceSnapshotSchema.safeParse(makeSampleSnapshot()).success).toBe(true);
    for (const e of makeSampleDictionary().entries) expect(DictionaryEntrySchema.safeParse(e).success).toBe(true);
    expect(ReadNextItemSchema.safeParse(makeSampleReadNext()).success).toBe(true);
    const paper = makeSampleParsedPaper();
    for (const m of paper.citationMentions) {
      expect(paper.paragraphs[m.paragraphIndex].text.slice(m.start, m.end)).toMatch(/^\[\d\]$/);
    }
  });

  it('InMemoryStorageAdapter round-trips snapshots, sources and parsed papers', async () => {
    const storage = new InMemoryStorageAdapter([makeSampleSnapshot()]);
    const snap = (await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!;
    expect(snap.boxes).toHaveLength(10);
    expect(new Set(snap.boxes.map((b) => b.type)).size).toBe(7);
    await storage.addBox(createBox({ type: 'note', workspaceId: SAMPLE_WS_ID, id: 'n2' }));
    expect((await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!.boxes).toHaveLength(11);
    const beside = await storage.updateBox(SAMPLE_WS_ID, 'n2', (b) => ({ ...b, page: { sourceId: SAMPLE_IDS.source, page: 3, y: 0 } }) as typeof b);
    expect((await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!.boxes.at(-1)).toEqual(beside);
    expect(await storage.updateBox(SAMPLE_WS_ID, 'gone', (b) => b)).toBeNull();
    await storage.saveParsedPaper(SAMPLE_IDS.source, makeSampleParsedPaper());
    expect(await storage.listParsedPapers()).toHaveLength(1);
    await storage.deleteWorkspace(SAMPLE_WS_ID);
    expect(await storage.getWorkspaceSnapshot(SAMPLE_WS_ID)).toBeNull();
  });

  it('InMemoryStorageAdapter keeps dictionary entries global and links per paper', async () => {
    const storage = new InMemoryStorageAdapter([makeSampleSnapshot()]);
    const { entries, links } = makeSampleDictionary();
    for (const e of entries) await storage.upsertDictionaryEntry(e);
    for (const l of links) await storage.linkDictionaryEntry(l);
    expect(await storage.listDictionary({ workspaceId: SAMPLE_WS_ID })).toHaveLength(4);
    expect(await storage.listDictionary()).toHaveLength(3); // symbols only when asked
    expect(await storage.listDictionary({ kind: 'math_symbol' })).toHaveLength(1);
    expect((await storage.findDictionaryEntryByKey('domain_term', '  self-attention '))?.id).toBe(SAMPLE_IDS.termAttention);
    await storage.upsertReadNext(makeSampleReadNext());
    await storage.deleteWorkspace(SAMPLE_WS_ID);
    expect(await storage.listDictionary()).toHaveLength(3); // global entries survive
    expect(await storage.listDictionary({ kind: 'math_symbol' })).toHaveLength(0);
    expect(await storage.listReadNext()).toHaveLength(0);
  });

  it('FakeModelGateway returns queued responses, throws queued errors and streams', async () => {
    const gw = new FakeModelGateway().enqueue('first', new Error('boom')).respondWith((_r, n) => `call ${n}`);
    expect((await gw.generateText({ tier: 'fast', messages: [] })).text).toBe('first');
    await expect(gw.generateText({ tier: 'strong', messages: [] })).rejects.toThrow('boom');
    let streamed = '';
    for await (const chunk of gw.streamText({ tier: 'strong', messages: [] })) streamed += chunk;
    expect(streamed).toBe('call 2');
    expect(gw.calls.map((c) => c.tier)).toEqual(['fast', 'strong', 'strong']);
  });

  it('FakeScholar verifies known papers and falls back to unverified', async () => {
    const scholar = new FakeScholar().known(SAMPLE_PAPER_META);
    expect((await scholar.verify({ arxivId: '2205.14135' }, SAMPLE_PAPER_META)).verificationStatus).toBe('verified');
    const other = { ...SAMPLE_PAPER_META, arxivId: null, title: 'Unknown' };
    expect((await scholar.verify({ title: 'Unknown' }, other)).verificationStatus).toBe('unverified_context_only');
    const parser = new FakePaperParser();
    expect((await parser.importByIdentifier('https://arxiv.org/abs/2205.14135', '/tmp')).resolved.arxivId).toBe('2205.14135');
    expect(() => parser.resolveIdentifier('hello')).toThrow();
  });
});
