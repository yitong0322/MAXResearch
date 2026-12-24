import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '../../src/shared/adapters';
import { createBox, createEdge, createReadNextItem, createSymbolEntry, createTermEntry, createVocabEntry, unverifiedPaper } from '../../src/shared/factories';
import { WorkspaceSnapshotSchema } from '../../src/shared/schemas';
import type { CanvasBox, DomainTermEntry, LanguageVocabEntry, WorkspaceSnapshot } from '../../src/shared/types';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { createStorage } from '../../src/server/storage';
import {
  InMemoryStorageAdapter,
  makeSampleDictionary,
  makeSampleParsedPaper,
  makeSampleReadNext,
  makeSampleSnapshot,
  SAMPLE_IDS,
  SAMPLE_PAPER_META,
  SAMPLE_WS_ID,
} from '../helpers';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxresearch-storage-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const opened: SqliteStorageAdapter[] = [];
afterEach(() => {
  while (opened.length) opened.pop()!.close();
});

function openSqlite(): SqliteStorageAdapter {
  const s = new SqliteStorageAdapter({ filename: join(dir, 'maxresearch.db'), sourcesDir: join(dir, 'sources') });
  opened.push(s);
  return s;
}

/** Load the sample canvas (with its source) through the public API. */
async function seed(storage: StorageAdapter, sample = makeSampleSnapshot()): Promise<WorkspaceSnapshot> {
  await storage.saveWorkspaceSnapshot({ ...sample, sources: [] });
  for (const src of sample.sources) await storage.saveSourceDocument(src);
  return (await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!;
}

const adapters: Array<[string, () => StorageAdapter]> = [
  ['InMemoryStorageAdapter (reference)', () => new InMemoryStorageAdapter()],
  ['SqliteStorageAdapter', () => openSqlite()],
];

describe.each(adapters)('StorageAdapter contract: %s', (_name, make) => {
  let storage: StorageAdapter;
  beforeEach(() => {
    storage = make();
  });

  it('round-trips snapshots with every kind of box and sources', async () => {
    const sample = makeSampleSnapshot();
    const saved = await seed(storage, sample);
    expect(saved.boxes).toEqual(sample.boxes);
    expect(saved.treeNodes).toEqual(sample.treeNodes);
    expect(saved.edges).toEqual(sample.edges);
    expect(saved.sources).toEqual(sample.sources);
    expect(new Set(saved.boxes.map((b) => b.type)).size).toBe(7);
    expect(saved.workspace.paper).toEqual(SAMPLE_PAPER_META);
  });

  it('saveWorkspaceSnapshot replaces rows, keeps sources and refreshes updatedAt', async () => {
    const saved = await seed(storage);
    const next = structuredClone(saved);
    next.boxes = next.boxes.slice(0, 3);
    next.edges = [];
    next.sources = []; // must not delete stored sources
    const out = await storage.saveWorkspaceSnapshot(next);
    expect(out.workspace.updatedAt >= saved.workspace.updatedAt).toBe(true);
    expect(out.workspace.createdAt).toBe(saved.workspace.createdAt);
    const read = (await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!;
    expect(read.boxes.map((b) => b.id)).toEqual(saved.boxes.slice(0, 3).map((b) => b.id));
    expect(read.edges).toEqual([]);
    expect(read.sources).toHaveLength(1);
  });

  it('createWorkspace / listWorkspaces / updateWorkspace', async () => {
    const a = await storage.createWorkspace({ title: 'A' });
    const b = await storage.createWorkspace({ title: 'B', paper: SAMPLE_PAPER_META });
    expect((await storage.getWorkspaceSnapshot(a.id))!.boxes).toEqual([]);
    const upd = await storage.updateWorkspace(a.id, { title: 'A2', paper: SAMPLE_PAPER_META });
    expect(upd.title).toBe('A2');
    expect(upd.paper?.arxivId).toBe('2205.14135');
    const list = await storage.listWorkspaces();
    expect(list.map((w) => w.id)).toEqual([a.id, b.id]); // most recently updated first
    await expect(storage.updateWorkspace('nope', { title: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('addBox puts a box after the others, and into no document that is gone', async () => {
    await seed(storage);
    const before = (await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!;
    const note = createBox({ type: 'note', workspaceId: SAMPLE_WS_ID, id: 'n2' });
    await storage.addBox(note);
    const after = (await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!;
    expect(after.boxes).toEqual([...before.boxes, note]);
    expect(after.workspace.updatedAt > before.workspace.updatedAt).toBe(true);
    await expect(storage.addBox({ ...note, id: 'n3', workspaceId: 'nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('updateBox changes a box as it is stored by now, and makes none that is gone', async () => {
    const saved = await seed(storage);
    const fails = (b: CanvasBox): CanvasBox => (b.type === 'fold' ? { ...b, payload: { ...b.payload, status: 'error' } } : b);
    const renamed = { ...saved, boxes: saved.boxes.map((b) => (b.id === SAMPLE_IDS.foldClaims && b.type === 'fold' ? { ...b, payload: { ...b.payload, title: '新名字' } } : b)) };
    const { workspace } = await storage.saveWorkspaceSnapshot(renamed);
    const card = await storage.updateBox(SAMPLE_WS_ID, SAMPLE_IDS.foldClaims, fails);
    expect(card).toMatchObject({ id: SAMPLE_IDS.foldClaims, payload: { title: '新名字', status: 'error' } });
    const read = (await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!;
    expect(read.boxes).toEqual(renamed.boxes.map((b) => (b.id === SAMPLE_IDS.foldClaims ? card : b)));
    expect(read.workspace.updatedAt > workspace.updatedAt).toBe(true);

    expect(await storage.updateBox(SAMPLE_WS_ID, 'gone', fails)).toBeNull();
    expect(await storage.updateBox('ws_gone', SAMPLE_IDS.foldClaims, fails)).toBeNull();
    expect(await storage.getWorkspaceSnapshot(SAMPLE_WS_ID)).toEqual(read);
  });

  it('addLinks links cards as they are stored by now, after the links there are; none twice, none into a document that is gone', async () => {
    const seeded = await seed(storage);
    const later = createBox({ type: 'fold', workspaceId: SAMPLE_WS_ID, id: 'later', payload: { title: '后来的' } });
    const saved = await storage.saveWorkspaceSnapshot({ ...seeded, boxes: [...seeded.boxes, later] });
    const link = (id: string, to: string) => createEdge({ id, workspaceId: SAMPLE_WS_ID, sourceBoxId: SAMPLE_IDS.foldMethod, targetBoxId: to, relationType: 'ablation_proof' });
    const [known, unknown] = [link('new', later.id), link('none', 'gone')];
    expect(await storage.addLinks(SAMPLE_WS_ID, [known, unknown])).toEqual([known]);
    expect(await storage.addLinks(SAMPLE_WS_ID, [{ ...known, id: 'again', sourceBoxId: later.id, targetBoxId: SAMPLE_IDS.foldMethod }])).toEqual([]);
    expect(await storage.addLinks('ws_gone', [known])).toEqual([]);
    const read = (await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!;
    expect(read.edges).toEqual([...saved.edges, known]);
    expect(read.boxes).toEqual(saved.boxes);
    expect(read.workspace.updatedAt > saved.workspace.updatedAt).toBe(true);
  });

  it('caches parsed papers per source and lists them with their workspace', async () => {
    await seed(storage);
    await storage.saveParsedPaper(SAMPLE_IDS.source, makeSampleParsedPaper());
    expect(await storage.getParsedPaper(SAMPLE_IDS.source)).toEqual(makeSampleParsedPaper());
    expect(await storage.getParsedPaper('nope')).toBeNull();
    expect(await storage.listParsedPapers()).toEqual([
      { workspaceId: SAMPLE_WS_ID, sourceId: SAMPLE_IDS.source, parsed: makeSampleParsedPaper() },
    ]);
    await expect(storage.saveParsedPaper('nope', makeSampleParsedPaper())).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await storage.getSourceDocument(SAMPLE_IDS.source)).toMatchObject({ workspaceId: SAMPLE_WS_ID });
    expect(await storage.getSourceDocument('nope')).toBeNull();
  });

  it('keeps dictionary entries global, links per paper, symbols per workspace', async () => {
    await seed(storage);
    const { entries, links } = makeSampleDictionary();
    for (const e of entries) await storage.upsertDictionaryEntry(e);
    for (const l of links) await storage.linkDictionaryEntry(l);
    const paper = await storage.listDictionary({ workspaceId: SAMPLE_WS_ID });
    expect(paper).toHaveLength(4);
    expect(paper.find((i) => i.entry.kind === 'math_symbol')!.link).toBeNull();
    expect(paper.find((i) => i.entry.id === SAMPLE_IDS.termHbm)!.link).toMatchObject({ addedBy: 'ai' });
    expect(await storage.listDictionary()).toHaveLength(3);
    expect(await storage.listDictionary({ kind: 'math_symbol' })).toHaveLength(1);
    expect(await storage.listDictionary({ kind: 'domain_term' })).toHaveLength(2);
    expect(await storage.listDictionary({ mastery: 'mastered' })).toHaveLength(1);
    expect((await storage.listDictionary({ query: 'BANDWIDTH' })).map((i) => i.entry.id)).toEqual([SAMPLE_IDS.termHbm]);
    expect(await storage.listDictionary({ query: '100%_' })).toHaveLength(0); // LIKE wildcards are literal
    expect((await storage.findDictionaryEntryByKey('domain_term', '  self-ATTENTION '))?.id).toBe(SAMPLE_IDS.termAttention);
    expect(await storage.findDictionaryEntryByKey('language_vocab', 'self-attention')).toBeNull();
    expect((await storage.getDictionaryEntry(SAMPLE_IDS.vocabIntractable))?.kind).toBe('language_vocab');

    // unique merge key per kind
    await expect(
      storage.upsertDictionaryEntry(createTermEntry({ canonicalTerm: 'self-attention', intuitionZh: 'dup' })),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    // same key in another kind is fine
    await storage.upsertDictionaryEntry(createVocabEntry({ lemma: 'Self-Attention', contextualMeaningZh: '自注意' }));

    await storage.unlinkDictionaryEntry(SAMPLE_WS_ID, SAMPLE_IDS.termHbm);
    expect(await storage.listDictionary({ workspaceId: SAMPLE_WS_ID })).toHaveLength(3);
    await storage.deleteDictionaryEntry(SAMPLE_IDS.termAttention);
    expect(await storage.getDictionaryEntry(SAMPLE_IDS.termAttention)).toBeNull();
    expect(await storage.listDictionary({ workspaceId: SAMPLE_WS_ID })).toHaveLength(2);
    await expect(
      storage.linkDictionaryEntry({ ...links[0], entryId: 'nope' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('upsertDictionaryEntry replaces by id (vocab ⇄ term switch keeps the id)', async () => {
    await seed(storage);
    const v = await storage.upsertDictionaryEntry(createVocabEntry({ id: 'e1', lemma: 'rollout', contextualMeaningZh: '展开' }));
    const t = createTermEntry({ id: 'e1', canonicalTerm: 'Rollout', intuitionZh: '展开', createdAt: v.createdAt });
    await storage.upsertDictionaryEntry(t);
    expect((await storage.getDictionaryEntry('e1'))?.kind).toBe('domain_term');
    expect(await storage.findDictionaryEntryByKey('language_vocab', 'rollout')).toBeNull();
    expect((await storage.findDictionaryEntryByKey('domain_term', 'rollout'))?.id).toBe('e1');
  });

  it('read-next queue: newest first, per workspace, upsert and delete', async () => {
    await seed(storage);
    const other = await storage.createWorkspace({ title: 'Other' });
    const a = makeSampleReadNext();
    const b = createReadNextItem({ workspaceId: other.id, kind: 'concept', label: 'KV-Cache', conceptText: 'KV-Cache', createdAt: '2026-12-19T00:00:00.000Z' });
    await storage.upsertReadNext(a);
    await storage.upsertReadNext(b);
    expect((await storage.listReadNext()).map((i) => i.id)).toEqual([b.id, a.id]);
    expect((await storage.listReadNext(SAMPLE_WS_ID)).map((i) => i.id)).toEqual([a.id]);
    await storage.upsertReadNext({ ...a, status: 'done', doneAt: '2026-12-20T00:00:00.000Z' });
    expect((await storage.getReadNext(a.id))?.status).toBe('done');
    await storage.deleteReadNext(a.id);
    expect(await storage.getReadNext(a.id)).toBeNull();
  });

  it('paper relations are replaced per workspace', async () => {
    await seed(storage);
    const other = await storage.createWorkspace({ title: 'Other' });
    const rel = (ws: string, n: number) => ({
      workspaceId: ws,
      targetKey: `arxiv:0000.000${n}`,
      targetMeta: { ...SAMPLE_PAPER_META, arxivId: `0000.000${n}` },
      relation: 'cites' as const,
      referenceIndex: n,
    });
    await storage.setPaperRelations(SAMPLE_WS_ID, [rel(SAMPLE_WS_ID, 1), rel(SAMPLE_WS_ID, 2)]);
    await storage.setPaperRelations(other.id, [rel(other.id, 3)]);
    await storage.setPaperRelations(SAMPLE_WS_ID, [rel(SAMPLE_WS_ID, 4)]);
    const all = await storage.listPaperRelations();
    expect(all.map((r) => r.referenceIndex).sort()).toEqual([3, 4]);
  });

  it('scholar cache stores hits and misses', async () => {
    const miss = unverifiedPaper({ ...SAMPLE_PAPER_META, arxivId: null });
    await storage.putScholarCache('title:x', miss);
    expect(await storage.getScholarCache('title:x')).toEqual(miss);
    const hit = { ...miss, verificationStatus: 'verified' as const, matchedBy: 'arxiv' as const };
    await storage.putScholarCache('title:x', hit);
    expect(await storage.getScholarCache('title:x')).toEqual(hit);
    expect(await storage.getScholarCache('nope')).toBeNull();
  });

  it('deleteWorkspace cascades but keeps global entries (minus this paper\'s roles / examples)', async () => {
    await seed(storage);
    const other = await storage.createWorkspace({ title: 'Other' });
    await storage.saveParsedPaper(SAMPLE_IDS.source, makeSampleParsedPaper());
    const { entries, links } = makeSampleDictionary();
    for (const e of entries) await storage.upsertDictionaryEntry(e);
    for (const l of links) await storage.linkDictionaryEntry(l);
    // the attention term is also used by the other paper
    const att = (await storage.getDictionaryEntry(SAMPLE_IDS.termAttention)) as DomainTermEntry;
    await storage.upsertDictionaryEntry({ ...att, paperRoles: [...att.paperRoles, { workspaceId: other.id, paperTitle: 'Other', roleZh: '基础' }] });
    await storage.linkDictionaryEntry({ ...links[0], workspaceId: other.id });
    await storage.upsertDictionaryEntry(createSymbolEntry({ workspaceId: other.id, latexSymbol: 'd', meaningZh: '维度' }));
    await storage.upsertReadNext(makeSampleReadNext());
    await storage.setPaperRelations(SAMPLE_WS_ID, [
      { workspaceId: SAMPLE_WS_ID, targetKey: 'arxiv:1604.06174', targetMeta: SAMPLE_PAPER_META, relation: 'cites', referenceIndex: 2 },
    ]);

    await storage.deleteWorkspace(SAMPLE_WS_ID);

    expect(await storage.getWorkspaceSnapshot(SAMPLE_WS_ID)).toBeNull();
    expect(await storage.getSourceDocument(SAMPLE_IDS.source)).toBeNull();
    expect(await storage.getParsedPaper(SAMPLE_IDS.source)).toBeNull();
    expect(await storage.listParsedPapers()).toEqual([]);
    expect(await storage.listReadNext()).toEqual([]);
    expect(await storage.listPaperRelations()).toEqual([]);
    expect(await storage.listDictionary({ workspaceId: SAMPLE_WS_ID })).toEqual([]);
    expect(await storage.listDictionary()).toHaveLength(3); // global entries survive
    expect((await storage.listDictionary({ kind: 'math_symbol' })).map((i) => (i.entry.kind === 'math_symbol' ? i.entry.workspaceId : null))).toEqual([other.id]);
    const att2 = (await storage.getDictionaryEntry(SAMPLE_IDS.termAttention)) as DomainTermEntry;
    expect(att2.paperRoles.map((r) => r.workspaceId)).toEqual([other.id]);
    const vocab = (await storage.getDictionaryEntry(SAMPLE_IDS.vocabIntractable)) as LanguageVocabEntry;
    expect(vocab.examples).toEqual([]);
    expect(await storage.listDictionary({ workspaceId: other.id })).toHaveLength(2); // link + symbol
    expect(await storage.getWorkspaceSnapshot(other.id)).not.toBeNull();
  });
});

describe('SqliteStorageAdapter specifics', () => {
  it('persists across reopen of the same file', async () => {
    const a = openSqlite();
    const sample = makeSampleSnapshot();
    await seed(a, sample);
    await a.saveParsedPaper(SAMPLE_IDS.source, makeSampleParsedPaper());
    a.close();
    opened.splice(opened.indexOf(a), 1);
    const b = openSqlite();
    expect((await b.getWorkspaceSnapshot(SAMPLE_WS_ID))!.boxes).toEqual(sample.boxes);
    expect((await b.getParsedPaper(SAMPLE_IDS.source))!.references).toHaveLength(2);
  });

  it('uses WAL and foreign keys', () => {
    const s = openSqlite();
    expect(s.pragma('journal_mode')).toBe('wal');
    expect(s.pragma('foreign_keys')).toBe(1);
  });

  it('a failing snapshot save leaves the previous snapshot untouched (single transaction)', async () => {
    const s = openSqlite();
    const saved = await seed(s);
    const broken = structuredClone(saved);
    broken.boxes = broken.boxes.slice(0, 2);
    broken.boxes.push(structuredClone(broken.boxes[0])); // duplicate id → constraint error mid-transaction
    await expect(s.saveWorkspaceSnapshot(broken)).rejects.toThrow();
    const read = (await s.getWorkspaceSnapshot(SAMPLE_WS_ID))!;
    expect(read.boxes).toEqual(saved.boxes);
    expect(read.workspace.updatedAt).toBe(saved.workspace.updatedAt);
  });

  it('deleteWorkspace removes every dependent row and the sources directory', async () => {
    const s = openSqlite();
    await seed(s);
    await s.saveParsedPaper(SAMPLE_IDS.source, makeSampleParsedPaper());
    const { entries, links } = makeSampleDictionary();
    for (const e of entries) await s.upsertDictionaryEntry(e);
    for (const l of links) await s.linkDictionaryEntry(l);
    await s.upsertReadNext(makeSampleReadNext());
    await s.putScholarCache('k', unverifiedPaper(SAMPLE_PAPER_META));
    const srcDir = join(dir, 'sources', SAMPLE_WS_ID, SAMPLE_IDS.source);
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(join(srcDir, 'paper.pdf'), 'x');

    await s.deleteWorkspace(SAMPLE_WS_ID);

    expect(s.countRows()).toEqual({
      workspaces: 0, tree_nodes: 0, boxes: 0, edges: 0, sources: 0,
      dictionary_entries: 3, dictionary_links: 0, read_next: 0, paper_relations: 0, scholar_cache: 1,
    });
    expect(existsSync(join(dir, 'sources', SAMPLE_WS_ID))).toBe(false);
  });

  it('createStorage returns a working SQLite adapter under dataDir', async () => {
    const s = createStorage(join(dir, 'data'));
    const ws = await s.createWorkspace({ title: 'x' });
    expect((await s.listWorkspaces())[0].id).toBe(ws.id);
    expect(existsSync(join(dir, 'data', 'maxresearch.db'))).toBe(true);
    (s as SqliteStorageAdapter).close();
  });
});

describe('a database from before the three views', () => {
  const at = '2026-12-01T00:00:00.000Z';
  const copies = () => readdirSync(dir).filter((f) => f.startsWith('maxresearch-before-views-'));

  function writeOld() {
    openSqlite().close();
    opened.length = 0;
    const db = new Database(join(dir, 'maxresearch.db'));
    db.exec('CREATE TABLE pdf_marks (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, ord INTEGER NOT NULL, data TEXT NOT NULL)');
    const base = { workspaceId: 'ws1', size: { w: 420, h: 260 }, parentGroupId: null, collapsed: false, hidden: false, zIndex: 1 };
    const put = (table: string, id: string, data: object, columns: object = {}) => {
      const row: Record<string, unknown> = { id, data: JSON.stringify({ id, ...data }), ...columns };
      db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
    };
    const fold = {
      title: 'Tiling', sourceId: null, stage: 'method', levels: { topic: '', takeaway: '一句话', key: ['要点'], brief: '' }, activeLevelOverride: null, bilingualMode: 'en_only',
      paragraphs: [], termOccurrences: [], citationMentions: [], highlights: [], annotations: [], userEdited: false, status: 'ready', interactiveSuggestion: null,
    };
    put('workspaces', 'ws1', {
      title: '旧论文', paper: SAMPLE_PAPER_META, treeRootId: null, activeViewPreset: 'review', globalFoldLevel: 'key', bilingualGlobal: false, viewport: { x: 0, y: 0, zoom: 1 }, createdAt: at, updatedAt: at,
    }, { created_at: at, updated_at: at });
    put('tree_nodes', 'n1', { workspaceId: 'ws1', parentId: null, level: 'stage', stage: 'method', title: '方法架构与推导', order: 2, linkedBoxIds: ['card'] }, { workspace_id: 'ws1', ord: 0 });
    put('boxes', 'card', { ...base, type: 'fold', treeNodeId: 'n1', position: { x: 0, y: 0 }, payload: fold }, { workspace_id: 'ws1', type: 'fold', ord: 0 });
    put('boxes', 'note', { ...base, type: 'note', treeNodeId: null, position: { x: 440, y: 0 }, payload: { markdownContent: '我的笔记', colorTheme: 'yellow', wikilinks: [], tags: [] } }, { workspace_id: 'ws1', type: 'note', ord: 1 });
    put('pdf_marks', 'mark', {
      workspaceId: 'ws1', sourceId: 'src', pageNumber: 2, kind: 'rect', rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.2 }], quotedText: '', semantic: 'critique', color: 'red', note: '这个对比基线是不是太弱？',
      wikilinks: [], linkedBoxId: 'card', linkedParagraphIndex: null, createdAt: at,
    }, { workspace_id: 'ws1', ord: 0 });
    db.pragma('user_version = 0');
    db.close();
  }

  it('is turned into the new form when it is opened, and stays as the user changes it from then on', async () => {
    writeOld();
    const store = openSqlite();
    const snap = (await store.getWorkspaceSnapshot('ws1'))!;
    expect(WorkspaceSnapshotSchema.parse(snap)).toEqual(snap);
    expect(snap.workspace).toMatchObject({ title: '旧论文', view: 'read', paper: SAMPLE_PAPER_META, updatedAt: at });
    expect(snap.boxes).toMatchObject([
      { id: 'card', treeNodeId: 'n1' }, { id: 'note', homeId: 'card' }, { id: 'mark', type: 'note', homeId: 'card', payload: { markdownContent: '这个对比基线是不是太弱？', quote: { page: 2, region: true } } },
    ]);

    await store.saveWorkspaceSnapshot({ ...snap, workspace: { ...snap.workspace, view: 'tree' } });
    store.close();
    opened.length = 0;
    const again = (await openSqlite().getWorkspaceSnapshot('ws1'))!;
    expect([again.workspace.view, again.boxes.length]).toEqual(['tree', 3]);
  });

  it('is kept as it was in one copy beside it', () => {
    writeOld();
    openSqlite().close();
    openSqlite().close();
    opened.length = 0;
    expect(copies()).toHaveLength(1);
    const copy = new Database(join(dir, copies()[0]), { readonly: true });
    expect(JSON.parse((copy.prepare("SELECT data FROM boxes WHERE id = 'note'").get() as { data: string }).data).position).toEqual({ x: 440, y: 0 });
    expect(copy.prepare('SELECT id FROM pdf_marks').all()).toEqual([{ id: 'mark' }]);
    copy.close();
  });

  it('a new one needs no copy', async () => {
    const store = openSqlite();
    await store.createWorkspace({ title: '新论文' });
    store.close();
    opened.length = 0;
    expect((await openSqlite().listWorkspaces())[0].view).toBe('read');
    expect(copies()).toEqual([]);
  });
});
