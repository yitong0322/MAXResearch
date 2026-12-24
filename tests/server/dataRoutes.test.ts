import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PaperImportResult } from '../../src/shared/adapters';
import { apiPaths } from '../../src/shared/api';
import { createTermEntry, createVocabEntry, unverifiedPaper } from '../../src/shared/factories';
import type { CreateWorkspaceResponse, DeleteFolderResponse, LibraryResponse, OpenPaperResponse, ParsedPaperResponse, RenameWorkspaceResponse, SourceCreatedResponse } from '../../src/shared/api';
import type { DictionaryEntry, LibraryLayoutNode, LibraryNode, ReadNextItem, RelationGraph, WorkspaceSnapshot } from '../../src/shared/types';
import { buildServer } from '../../src/server';
import { PaperParser } from '../../src/server/parser/paperParser';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { FakePaperParser, FakeScholar, makeSampleDictionary, makeSampleSnapshot, SAMPLE_PAPER_META, SAMPLE_WS_ID } from '../helpers';
import { makePdf, makePositionedPdf } from '../fixtures/parser/makePdf';

/** Fake parser that also writes a figure image and a PDF into destDir, like the real one. */
class DiskFakeParser extends FakePaperParser {
  /** Runs while the paper is being fetched (what the user does in the meantime). */
  duringImport: (() => Promise<void>) | null = null;

  override async importByIdentifier(input: string, destDir: string): Promise<PaperImportResult> {
    const result = await super.importByIdentifier(input, destDir);
    await this.duringImport?.();
    const png = join(destDir, 'figures', 'fig-1.png');
    mkdirSync(join(destDir, 'figures'), { recursive: true });
    writeFileSync(png, Buffer.from('89504e470d0a1a0a', 'hex'));
    writeFileSync(join(destDir, 'paper.pdf'), '%PDF-1.4 fake');
    result.parsed.figures[0].imagePath = png;
    return { ...result, pdfPath: join(destDir, 'paper.pdf') };
  }
}

let dir: string;
let storage: SqliteStorageAdapter;
let parser: DiskFakeParser;
let app: FastifyInstance;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'maxresearch-routes-'));
  storage = new SqliteStorageAdapter({ filename: join(dir, 'maxresearch.db'), sourcesDir: join(dir, 'sources') });
  parser = new DiskFakeParser();
  app = buildServer({ storage, parser, scholar: new FakeScholar().known(SAMPLE_PAPER_META), dataDir: dir });
  await app.ready();
});
afterEach(async () => {
  await app.close();
  storage.close();
  rmSync(dir, { recursive: true, force: true });
});

const json = <T>(res: { body: string }) => JSON.parse(res.body) as T;

async function createWs(title = 'New paper') {
  const res = await app.inject({ method: 'POST', url: apiPaths.workspaces(), payload: { title } });
  expect(res.statusCode).toBe(201);
  return json<CreateWorkspaceResponse>(res);
}

function multipart(fileName: string, content: Buffer, type = 'application/pdf') {
  const boundary = '----maxresearch-test-boundary';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: ${type}\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

describe('workspaces', () => {
  it('create, list, load, save snapshot, delete', async () => {
    const { workspace, snapshot } = await createWs('Reading FlashAttention');
    expect(snapshot.workspace.id).toBe(workspace.id);
    expect(json<{ workspaces: unknown[] }>(await app.inject({ url: apiPaths.workspaces() })).workspaces).toHaveLength(1);

    const sample = makeSampleSnapshot();
    const body: WorkspaceSnapshot = {
      ...sample,
      workspace: { ...sample.workspace, id: workspace.id },
      treeNodes: [],
      boxes: [],
      edges: [],
      sources: [],
    };
    const put = await app.inject({ method: 'PUT', url: apiPaths.snapshot(workspace.id), payload: body });
    expect(put.statusCode).toBe(200);
    expect(json<{ workspace: { title: string } }>(put).workspace.title).toBe(sample.workspace.title);

    const bad = await app.inject({ method: 'PUT', url: apiPaths.snapshot(workspace.id), payload: { workspace: {} } });
    expect(bad.statusCode).toBe(400);
    const mismatch = await app.inject({ method: 'PUT', url: apiPaths.snapshot('ws_other'), payload: body });
    expect(mismatch.statusCode).toBe(400);

    expect((await app.inject({ method: 'DELETE', url: apiPaths.workspace(workspace.id) })).statusCode).toBe(204);
    expect(json<{ workspaces: unknown[] }>(await app.inject({ url: apiPaths.workspaces() })).workspaces).toEqual([]);
    // it waits in the trash until the trash is emptied
    expect((await app.inject({ url: apiPaths.workspace(workspace.id) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: apiPaths.trash() })).statusCode).toBe(200);
    expect((await app.inject({ url: apiPaths.workspace(workspace.id) })).statusCode).toBe(404);
  });

  it('rejects an empty title', async () => {
    expect((await app.inject({ method: 'POST', url: apiPaths.workspaces(), payload: { title: '' } })).statusCode).toBe(400);
  });
});

describe('sources', () => {
  it('imports by identifier, stores files under data/sources/<ws>/<source>/ and serves them', async () => {
    const { workspace } = await createWs();
    const res = await app.inject({ method: 'POST', url: apiPaths.sourceIdentifier(workspace.id), payload: { input: 'arXiv:2205.14135' } });
    expect(res.statusCode).toBe(201);
    const created = json<SourceCreatedResponse>(res);
    expect(created).toMatchObject({ paragraphCount: 6, figureCount: 1, referenceCount: 2, pageCount: 12 });
    expect(created.source).toMatchObject({ kind: 'arxiv', arxivId: '2205.14135', workspaceId: workspace.id });
    expect(created.source.storagePath).toBe(join(dir, 'sources', workspace.id, created.source.id, 'paper.pdf'));
    expect(created.workspace.paper?.title).toBe(SAMPLE_PAPER_META.title);
    expect(created.workspace.title).toBe(SAMPLE_PAPER_META.title); // title follows the first imported paper

    const parsed = json<ParsedPaperResponse>(await app.inject({ url: apiPaths.sourceParsed(created.source.id) }));
    expect(parsed.references).toHaveLength(2);
    expect(parsed.figures[0]).toMatchObject({ id: 'fig-1', imageUrl: apiPaths.figureImage(created.source.id, 'fig-1') });
    expect(parsed.figures[0]).not.toHaveProperty('imagePath');

    const img = await app.inject({ url: apiPaths.figureImage(created.source.id, 'fig-1') });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['content-security-policy']).toContain("default-src 'none'");
    expect((await app.inject({ url: apiPaths.figureImage(created.source.id, 'fig-9') })).statusCode).toBe(404);

    const raw = await app.inject({ url: apiPaths.sourceRaw(created.source.id) });
    expect(raw.statusCode).toBe(200);
    expect(raw.headers['content-type']).toBe('application/pdf');
    expect(raw.body).toBe('%PDF-1.4 fake');

    // its files stay while it is in the trash, and go with it
    await app.inject({ method: 'DELETE', url: apiPaths.workspace(workspace.id) });
    expect(existsSync(join(dir, 'sources', workspace.id))).toBe(true);
    await app.inject({ method: 'DELETE', url: apiPaths.trash() });
    expect(existsSync(join(dir, 'sources', workspace.id))).toBe(false);
  });

  it('maps parser errors to API errors and cleans up', async () => {
    const { workspace } = await createWs();
    const invalid = await app.inject({ method: 'POST', url: apiPaths.sourceIdentifier(workspace.id), payload: { input: 'not a paper' } });
    expect(invalid.statusCode).toBe(422);
    expect(json<{ error: { code: string } }>(invalid).error.code).toBe('INVALID_IDENTIFIER');

    parser.failWith = Object.assign(new Error('no arXiv version'), { code: 'NOT_ON_ARXIV' });
    const notOnArxiv = await app.inject({ method: 'POST', url: apiPaths.sourceIdentifier(workspace.id), payload: { input: '2205.14135' } });
    expect(notOnArxiv.statusCode).toBe(422);
    expect(readdirSync(join(dir, 'sources', workspace.id))).toEqual([]);

    parser.failWith = Object.assign(new Error('down'), { code: 'FETCH_FAILED' });
    expect((await app.inject({ method: 'POST', url: apiPaths.sourceIdentifier(workspace.id), payload: { input: '2205.14135' } })).statusCode).toBe(502);
    expect((await app.inject({ method: 'POST', url: apiPaths.sourceIdentifier('ws_missing'), payload: { input: '2205.14135' } })).statusCode).toBe(404);
    expect((await app.inject({ url: apiPaths.sourceRaw('src_missing') })).statusCode).toBe(404);
    expect((await app.inject({ url: apiPaths.sourceParsed('src_missing') })).statusCode).toBe(404);
  });

  it('opens a paper in one call and records it on the read-next item', async () => {
    const { workspace } = await createWs('Origin');
    const item = json<{ item: ReadNextItem }>(
      await app.inject({
        method: 'POST',
        url: apiPaths.readNextList(workspace.id),
        payload: { kind: 'paper', label: 'FlashAttention', referenceIndex: 3, paper: unverifiedPaper(SAMPLE_PAPER_META) },
      }),
    ).item;
    const res = await app.inject({ method: 'POST', url: apiPaths.openPaper(), payload: { input: '2205.14135', fromReadNextItemId: item.id } });
    expect(res.statusCode).toBe(201);
    const opened = json<OpenPaperResponse>(res);
    expect(opened.snapshot.workspace.id).toBe(opened.workspace.id);
    expect(opened.workspace.id).not.toBe(workspace.id);
    expect((await storage.getReadNext(item.id))?.openedWorkspaceId).toBe(opened.workspace.id);

    parser.failWith = Object.assign(new Error('no'), { code: 'NOT_ON_ARXIV' });
    const before = (await storage.listWorkspaces()).length;
    expect((await app.inject({ method: 'POST', url: apiPaths.openPaper(), payload: { input: '2205.14135' } })).statusCode).toBe(422);
    expect((await storage.listWorkspaces()).length).toBe(before); // no orphan workspace
    expect((await app.inject({ method: 'POST', url: apiPaths.openPaper(), payload: { input: '2205.14135', fromReadNextItemId: 'nope' } })).statusCode).toBe(404);
  });

  describe('the name of the document a paper is imported into', () => {
    const rename = (id: string, title: string) => app.inject({ method: 'PATCH', url: apiPaths.workspace(id), payload: { title } });
    const importInto = (id: string) => app.inject({ method: 'POST', url: apiPaths.sourceIdentifier(id), payload: { input: 'arXiv:2205.14135' } });

    it('keeps the name the user gave a document when a paper is imported into it', async () => {
      const { workspace } = await createWs('未命名文档');
      const renamed = json<RenameWorkspaceResponse>(await rename(workspace.id, 'BERT 精读')).workspace;
      expect(renamed).toMatchObject({ title: 'BERT 精读', titleSetByUser: true });

      const created = json<SourceCreatedResponse>(await importInto(workspace.id));
      expect(created.workspace.title).toBe('BERT 精读');
      expect(created.workspace.paper?.title).toBe(SAMPLE_PAPER_META.title);
      expect(created.workspace.titleSetByUser).toBe(true);
      expect((await storage.getWorkspaceSnapshot(workspace.id))!.workspace.title).toBe('BERT 精读');
    });

    it('keeps a name the user gave while the paper was still being fetched', async () => {
      const { workspace } = await createWs('未命名文档');
      parser.duringImport = async () => {
        expect((await rename(workspace.id, '读到一半改的名字')).statusCode).toBe(200);
      };
      const created = json<SourceCreatedResponse>(await importInto(workspace.id));
      expect(created.workspace.title).toBe('读到一半改的名字');
      expect(created.workspace.paper?.title).toBe(SAMPLE_PAPER_META.title);
    });

    it('takes the paper title when the name was made by the app (a file name, a default name)', async () => {
      const { workspace } = await createWs('2205.14135');
      expect(json<SourceCreatedResponse>(await importInto(workspace.id)).workspace.title).toBe(SAMPLE_PAPER_META.title);
    });

    it('a name given after the import stays when a second paper is imported', async () => {
      const { workspace } = await createWs('未命名文档');
      await importInto(workspace.id);
      await rename(workspace.id, '我的综述');
      expect(json<SourceCreatedResponse>(await importInto(workspace.id)).workspace.title).toBe('我的综述');
    });
  });

  describe('where a paper opened in one call lands in the sidebar', () => {
    const shape = (nodes: (LibraryNode | LibraryLayoutNode)[]): string =>
      nodes.map((n) => (n.kind === 'folder' ? `${n.id}[${shape(n.children)}]` : n.id)).join(',');
    const library = async () => json<LibraryResponse>(await app.inject({ url: apiPaths.library() })).library;
    const arrange = (layout: LibraryLayoutNode[]) => app.inject({ method: 'PUT', url: apiPaths.library(), payload: { layout } });
    const openPaper = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: apiPaths.openPaper(), payload });

    it('at the end of the folder it was asked for, named after the paper', async () => {
      const origin = (await createWs('Origin')).workspace;
      await arrange([{ kind: 'folder', id: 'fld_t', name: 'Transformer 系列', children: [{ kind: 'document', id: origin.id }] }]);
      const res = await openPaper({ input: '2205.14135', parentFolderId: 'fld_t' });
      expect(res.statusCode).toBe(201);
      const opened = json<OpenPaperResponse>(res);
      expect(opened.workspace.title).toBe(SAMPLE_PAPER_META.title);
      expect(shape(await library())).toBe(`fld_t[${origin.id},${opened.workspace.id}]`);
    });

    it('at the end of the top level without a folder, and when the folder is not there', async () => {
      const origin = (await createWs('Origin')).workspace;
      await arrange([{ kind: 'folder', id: 'fld_t', name: 'Transformer 系列', children: [] }, { kind: 'document', id: origin.id }]);
      const plain = json<OpenPaperResponse>(await openPaper({ input: '2205.14135' })).workspace;
      const missing = json<OpenPaperResponse>(await openPaper({ input: '2205.14135', parentFolderId: 'fld_gone' })).workspace;
      expect(shape(await library())).toBe(`fld_t[],${origin.id},${plain.id},${missing.id}`);
    });

    it('leaves nothing in the list when the paper cannot be fetched', async () => {
      const origin = (await createWs('Origin')).workspace;
      await arrange([{ kind: 'folder', id: 'fld_t', name: 'Transformer 系列', children: [{ kind: 'document', id: origin.id }] }]);
      parser.failWith = Object.assign(new Error('no'), { code: 'NOT_ON_ARXIV' });
      expect((await openPaper({ input: '2205.14135', parentFolderId: 'fld_t' })).statusCode).toBe(422);
      expect(shape(await library())).toBe(`fld_t[${origin.id}]`);
      expect((await storage.listWorkspaces()).map((w) => w.id)).toEqual([origin.id]);
    });

    it('a folder emptied out of the trash takes the files of the papers in it, and leaves the others theirs', async () => {
      const inside = (await createWs('里面')).workspace;
      const outside = (await createWs('外面')).workspace;
      for (const ws of [inside, outside]) expect((await app.inject({ method: 'POST', url: apiPaths.sourceIdentifier(ws.id), payload: { input: '2205.14135' } })).statusCode).toBe(201);
      expect(existsSync(join(dir, 'sources', inside.id))).toBe(true);
      await arrange([{ kind: 'folder', id: 'fld_t', name: '要删的', children: [{ kind: 'document', id: inside.id }] }, { kind: 'document', id: outside.id }]);

      const res = await app.inject({ method: 'DELETE', url: apiPaths.libraryFolder('fld_t') });
      expect(res.statusCode).toBe(200);
      expect(json<DeleteFolderResponse>(res).deletedWorkspaceIds).toEqual([inside.id]);
      expect(existsSync(join(dir, 'sources', inside.id))).toBe(true);
      expect((await app.inject({ method: 'DELETE', url: apiPaths.trash() })).statusCode).toBe(200);
      expect(existsSync(join(dir, 'sources', inside.id))).toBe(false);
      expect(readdirSync(join(dir, 'sources', outside.id)).length).toBe(1);
      expect(shape(await library())).toBe(outside.id);
    });
  });

  describe('PDF upload with the real parser (no network)', () => {
    let realApp: FastifyInstance;
    beforeEach(async () => {
      const offline = async () => {
        throw new TypeError('offline');
      };
      realApp = buildServer({ storage, parser: new PaperParser({ fetch: offline }), dataDir: dir });
      await realApp.ready();
    });
    afterEach(() => realApp.close());

    const line = (x: number, y: number, text: string, size = 10) => ({ x, y, text, size });
    const twoColumn = () =>
      makePositionedPdf([
        [
          line(150, 740, 'Reflow Test Paper For The Upload Route', 16),
          line(72, 680, '1 Introduction', 12),
          ...['Left column body text that is long enough to', 'count as running text and keeps going here.'].map((t, i) => line(72, 664 - i * 12, t)),
          ...['Right column body text comes after the left', 'one when the reading order is reconstructed.'].map((t, i) => line(320, 664 - i * 12, t)),
          ...['More left text on another line that is long', 'enough to vote for a two column page layout.'].map((t, i) => line(72, 620 - i * 12, t)),
          ...['More right text on another line that is long', 'enough to vote for a two column page layout.'].map((t, i) => line(320, 620 - i * 12, t)),
        ],
      ]);

    it('parses an uploaded two-column PDF', async () => {
      const { workspace } = await createWs();
      const res = await realApp.inject({ method: 'POST', url: apiPaths.sourceUpload(workspace.id), ...multipart('paper.pdf', twoColumn()) });
      expect(res.statusCode).toBe(201);
      const created = json<SourceCreatedResponse>(res);
      expect(created.source).toMatchObject({ kind: 'pdf', fileName: 'paper.pdf', pageCount: 1 });
      expect(created.workspace.paper?.title).toBe('Reflow Test Paper For The Upload Route');
      const parsed = await storage.getParsedPaper(created.source.id);
      const all = parsed!.paragraphs.map((p) => p.text).join(' | ');
      const at = (s: string) => {
        expect(all).toContain(s);
        return all.indexOf(s);
      };
      // whole left column first, then the right one
      expect(at('Left column body')).toBeLessThan(at('More left text'));
      expect(at('More left text')).toBeLessThan(at('Right column body'));
      expect(at('Right column body')).toBeLessThan(at('More right text'));
      expect(existsSync(created.source.storagePath!)).toBe(true);
    });

    it('refuses scanned and non-PDF uploads', async () => {
      const { workspace } = await createWs();
      const scanned = await realApp.inject({ method: 'POST', url: apiPaths.sourceUpload(workspace.id), ...multipart('scan.pdf', makePdf([[], []])) });
      expect(scanned.statusCode).toBe(422);
      expect(json<{ error: { code: string } }>(scanned).error.code).toBe('EMPTY_OR_SCANNED_PDF');
      const text = await realApp.inject({ method: 'POST', url: apiPaths.sourceUpload(workspace.id), ...multipart('notes.txt', Buffer.from('hello'), 'text/plain') });
      expect(text.statusCode).toBe(415);
      expect(readdirSync(join(dir, 'sources', workspace.id))).toEqual([]);
    });
  });
});

describe('scholar', () => {
  it('returns verified and unverified papers, never 404', async () => {
    const ok = await app.inject({ method: 'POST', url: apiPaths.scholarLookup(), payload: { arxivId: '2205.14135' } });
    expect(json<{ paper: { verificationStatus: string } }>(ok).paper.verificationStatus).toBe('verified');
    const miss = await app.inject({ method: 'POST', url: apiPaths.scholarLookup(), payload: { title: 'Unknown paper', year: 2001 } });
    expect(miss.statusCode).toBe(200);
    expect(json<{ paper: { verificationStatus: string; meta: { title: string; year: number } } }>(miss).paper).toMatchObject({
      verificationStatus: 'unverified_context_only',
      meta: { title: 'Unknown paper', year: 2001 },
    });
    expect((await app.inject({ method: 'POST', url: apiPaths.scholarLookup(), payload: {} })).statusCode).toBe(400);
  });
});

describe('dictionary', () => {
  async function seed() {
    const sample = makeSampleSnapshot();
    await storage.saveWorkspaceSnapshot({ ...sample, sources: [] });
    const { entries, links } = makeSampleDictionary();
    for (const e of entries) await storage.upsertDictionaryEntry(e);
    for (const l of links) await storage.linkDictionaryEntry(l);
    return { entries };
  }

  it('lists per paper and globally (math symbols only on request), with filters', async () => {
    await seed();
    const paper = json<{ items: Array<{ entry: DictionaryEntry }> }>(await app.inject({ url: apiPaths.paperDictionary(SAMPLE_WS_ID) }));
    expect(paper.items.map((i) => i.entry.kind).sort()).toEqual(['domain_term', 'domain_term', 'language_vocab', 'math_symbol']);
    const global = json<{ items: Array<{ entry: DictionaryEntry }> }>(await app.inject({ url: apiPaths.globalDictionary() }));
    expect(global.items.some((i) => i.entry.kind === 'math_symbol')).toBe(false);
    expect(global.items).toHaveLength(3);
    const symbols = json<{ items: unknown[] }>(await app.inject({ url: `${apiPaths.globalDictionary()}?kind=math_symbol` }));
    expect(symbols.items).toHaveLength(1);
    const mastered = json<{ items: Array<{ entry: DictionaryEntry }> }>(await app.inject({ url: `${apiPaths.globalDictionary()}?mastery=mastered` }));
    expect(mastered.items.map((i) => i.entry.id)).toEqual([makeSampleDictionary().entries[1].id]);
    const q = json<{ items: unknown[] }>(await app.inject({ url: `${apiPaths.globalDictionary()}?q=bandwidth` }));
    expect(q.items).toHaveLength(1);
    expect((await app.inject({ url: `${apiPaths.globalDictionary()}?kind=nope` })).statusCode).toBe(400);
    expect((await app.inject({ url: apiPaths.paperDictionary('ws_missing') })).statusCode).toBe(404);
  });

  it('patches entries and maps fields when switching vocab ⇄ term', async () => {
    const vocab = await storage.upsertDictionaryEntry(createVocabEntry({ lemma: 'rollout', contextualMeaningZh: '展开', masteryStatus: 'learning' }));
    const toTerm = await app.inject({ method: 'PATCH', url: apiPaths.dictionaryEntry(vocab.id), payload: { patch: { kind: 'domain_term' } } });
    expect(toTerm.statusCode).toBe(200);
    expect(json<{ entry: DictionaryEntry }>(toTerm).entry).toMatchObject({
      id: vocab.id,
      kind: 'domain_term',
      canonicalTerm: 'rollout',
      intuitionZh: '展开',
      aliases: [],
      masteryStatus: 'learning',
    });
    expect(json<{ entry: object }>(toTerm).entry).not.toHaveProperty('lemma');
    const back = await app.inject({ method: 'PATCH', url: apiPaths.dictionaryEntry(vocab.id), payload: { patch: { kind: 'language_vocab', masteryStatus: 'mastered' } } });
    expect(json<{ entry: DictionaryEntry }>(back).entry).toMatchObject({ kind: 'language_vocab', lemma: 'rollout', contextualMeaningZh: '展开', masteryStatus: 'mastered' });

    const term = await storage.upsertDictionaryEntry(createTermEntry({ canonicalTerm: 'Rollout', intuitionZh: '另一个' }));
    const clash = await app.inject({ method: 'PATCH', url: apiPaths.dictionaryEntry(term.id), payload: { patch: { kind: 'language_vocab' } } });
    expect(clash.statusCode).toBe(400);
    const badField = await app.inject({ method: 'PATCH', url: apiPaths.dictionaryEntry(term.id), payload: { patch: { masteryStatus: 'expert' } } });
    expect(badField.statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: apiPaths.dictionaryEntry('nope'), payload: { patch: {} } })).statusCode).toBe(404);
  });

  it('unlinks from one paper, deletes globally', async () => {
    const { entries } = await seed();
    const termId = entries[0].id;
    expect((await app.inject({ method: 'DELETE', url: `${apiPaths.paperDictionary(SAMPLE_WS_ID)}?entryId=${termId}` })).statusCode).toBe(204);
    expect(await storage.getDictionaryEntry(termId)).not.toBeNull();
    const paper = json<{ items: Array<{ entry: DictionaryEntry }> }>(await app.inject({ url: apiPaths.paperDictionary(SAMPLE_WS_ID) }));
    expect(paper.items.some((i) => i.entry.id === termId)).toBe(false);
    expect((await app.inject({ method: 'DELETE', url: apiPaths.dictionaryEntry(termId) })).statusCode).toBe(204);
    expect(await storage.getDictionaryEntry(termId)).toBeNull();
  });

  it('exports Markdown and CSV', async () => {
    await seed();
    await storage.upsertDictionaryEntry(createVocabEntry({ lemma: '=cmd', contextualMeaningZh: 'a, "quoted"\nline' }));
    const md = await app.inject({ url: `${apiPaths.dictionaryExport()}?format=markdown` });
    expect(md.statusCode).toBe(200);
    expect(md.headers['content-type']).toContain('text/markdown');
    expect(md.headers['content-disposition']).toMatch(/attachment; filename="maxresearch-dictionary-\d{4}-\d{2}-\d{2}\.md"/);
    expect(md.body).toContain('### Self-Attention (self-attention)');
    // the phonetic is stored with its slashes; they are not doubled, and the mastery reads as in the app
    expect(md.body.split('\n')).toContain('### intractable /ɪnˈtræktəbl/');
    expect(md.body).toMatch(/^- 掌握：(未掌握|学习中|已掌握)$/m);
    expect(md.body).not.toMatch(/掌握：(new|learning|mastered)/);
    expect(md.body).not.toContain('序列长度'); // math symbols only with kind=math_symbol

    const csv = await app.inject({ url: `${apiPaths.dictionaryExport()}?format=csv&kind=language_vocab` });
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.body.replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0]).toBe('kind,term,meaning_zh,aliases_or_collocations,mastery,papers,examples');
    expect(csv.body).toContain(`language_vocab,'=cmd,"a, ""quoted""\nline",,new,,`);
    expect(csv.body).not.toContain('Self-Attention');
    expect((await app.inject({ url: `${apiPaths.dictionaryExport()}?format=xml` })).statusCode).toBe(400);
  });
});

describe('read-next', () => {
  it('create, list, update status, delete', async () => {
    const { workspace } = await createWs();
    const created = await app.inject({ method: 'POST', url: apiPaths.readNextList(workspace.id), payload: { kind: 'concept', label: 'Tiling' } });
    expect(created.statusCode).toBe(201);
    const item = json<{ item: ReadNextItem }>(created).item;
    expect(item).toMatchObject({ kind: 'concept', conceptText: 'Tiling', status: 'pending', paper: null });

    expect(json<{ items: unknown[] }>(await app.inject({ url: apiPaths.readNextList(workspace.id) })).items).toHaveLength(1);
    expect(json<{ items: unknown[] }>(await app.inject({ url: apiPaths.readNextAll() })).items).toHaveLength(1);

    const done = json<{ item: ReadNextItem }>(await app.inject({ method: 'PATCH', url: apiPaths.readNextItem(item.id), payload: { status: 'done' } })).item;
    expect(done.status).toBe('done');
    expect(done.doneAt).not.toBeNull();
    const reopened = json<{ item: ReadNextItem }>(await app.inject({ method: 'PATCH', url: apiPaths.readNextItem(item.id), payload: { status: 'pending', reason: 'later' } })).item;
    expect(reopened).toMatchObject({ status: 'pending', doneAt: null, reason: 'later' });

    expect((await app.inject({ method: 'PATCH', url: apiPaths.readNextItem('nope'), payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: apiPaths.readNextList(workspace.id), payload: { kind: 'x', label: '' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: apiPaths.readNextList('ws_missing'), payload: { kind: 'concept', label: 'x' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: apiPaths.readNextItem(item.id) })).statusCode).toBe(204);
    expect(json<{ items: unknown[] }>(await app.inject({ url: apiPaths.readNextAll() })).items).toHaveLength(0);
  });
});

describe('graph', () => {
  it('serves the global graph and a local neighbourhood', async () => {
    const sample = makeSampleSnapshot();
    await storage.saveWorkspaceSnapshot({ ...sample, sources: [] });
    const { entries, links } = makeSampleDictionary();
    for (const e of entries) await storage.upsertDictionaryEntry(e);
    for (const l of links) await storage.linkDictionaryEntry(l);
    await app.inject({
      method: 'POST',
      url: apiPaths.readNextList(SAMPLE_WS_ID),
      payload: { kind: 'paper', label: 'Sublinear memory', paper: unverifiedPaper({ ...SAMPLE_PAPER_META, title: 'Training deep nets with sublinear memory cost', arxivId: '1604.06174' }) },
    });

    const global = json<{ graph: RelationGraph }>(await app.inject({ url: apiPaths.globalGraph() })).graph;
    const kinds = global.nodes.map((n) => n.kind).sort();
    expect(kinds).toEqual(['domain_concept', 'domain_concept', 'ghost_paper', 'read_paper']);
    expect(global.nodes.some((n) => n.label === 'intractable')).toBe(false); // vocab never in the graph
    // the sample note links [[Self-Attention]]
    expect(global.edges.map((e) => e.kind).sort()).toEqual(['explore_queue', 'shares_concept', 'shares_concept', 'wikilink']);

    const papersOnly = json<{ graph: RelationGraph }>(await app.inject({ url: `${apiPaths.globalGraph()}?includeConcepts=false` })).graph;
    expect(papersOnly.nodes.map((n) => n.kind).sort()).toEqual(['ghost_paper', 'read_paper']);

    const local = json<{ graph: RelationGraph }>(await app.inject({ url: `${apiPaths.localGraph(SAMPLE_WS_ID)}?depth=2` })).graph;
    expect(local.nodes).toHaveLength(4);
    expect((await app.inject({ url: `${apiPaths.localGraph(SAMPLE_WS_ID)}?depth=3` })).statusCode).toBe(400);
    expect((await app.inject({ url: apiPaths.localGraph('ws_missing') })).statusCode).toBe(404);
  });
});
