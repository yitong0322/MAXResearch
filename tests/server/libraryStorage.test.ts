// What the storage adapters keep for the document sidebar: the arrangement of folders and documents, and the mark
// that the user named a document.
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '../../src/shared/adapters';
import type { LibraryLayoutNode } from '../../src/shared/types';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { InMemoryStorageAdapter, makeSampleSnapshot } from '../helpers';

let dir: string;
let open: SqliteStorageAdapter[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxresearch-library-'));
  open = [];
});

afterEach(() => {
  for (const s of open) s.close();
  rmSync(dir, { recursive: true, force: true });
});

const dbFile = () => join(dir, 'maxresearch.db');
function sqlite(): SqliteStorageAdapter {
  const s = new SqliteStorageAdapter({ filename: dbFile(), sourcesDir: join(dir, 'sources') });
  open.push(s);
  return s;
}

const LAYOUT: LibraryLayoutNode[] = [
  { kind: 'folder', id: 'fld_1', name: 'Transformer 系列', children: [{ kind: 'document', id: 'ws_a' }, { kind: 'folder', id: 'fld_2', name: '还没读的', children: [] }] },
  { kind: 'document', id: 'ws_b' },
];

describe.each<[string, () => StorageAdapter]>([
  ['SqliteStorageAdapter', sqlite],
  ['InMemoryStorageAdapter', () => new InMemoryStorageAdapter()],
])('%s: sidebar arrangement and the name the user gave', (_name, make) => {
  it('has no arrangement until one is saved', async () => {
    expect(await make().getLibraryLayout()).toBeNull();
  });

  it('gives back the arrangement it was given', async () => {
    const storage = make();
    await storage.saveLibraryLayout(LAYOUT);
    expect(await storage.getLibraryLayout()).toEqual(LAYOUT);
    await storage.saveLibraryLayout([]);
    expect(await storage.getLibraryLayout()).toEqual([]);
  });

  it('does not let a later change of what was handed in or out reach what is stored', async () => {
    const storage = make();
    const given: LibraryLayoutNode[] = [{ kind: 'folder', id: 'fld_1', name: '课', children: [{ kind: 'document', id: 'ws_a' }] }];
    await storage.saveLibraryLayout(given);
    (given[0] as { children: LibraryLayoutNode[] }).children.push({ kind: 'document', id: 'ws_later' });
    const read = (await storage.getLibraryLayout())!;
    (read[0] as { name: string }).name = '改了';
    expect(await storage.getLibraryLayout()).toEqual([{ kind: 'folder', id: 'fld_1', name: '课', children: [{ kind: 'document', id: 'ws_a' }] }]);
  });

  it('renames a document, marks that the user named it, and leaves everything else as it was', async () => {
    const storage = make();
    const ws = await storage.createWorkspace({ title: '旧名字' });
    expect(ws.titleSetByUser).toBeUndefined();
    const sample = makeSampleSnapshot();
    const seeded = JSON.parse(JSON.stringify(sample).replaceAll(sample.workspace.id, ws.id)) as typeof sample;
    for (const src of seeded.sources) await storage.saveSourceDocument(src);
    const before = await storage.saveWorkspaceSnapshot({ ...seeded, workspace: { ...seeded.workspace, title: '旧名字' } });
    await new Promise((r) => setTimeout(r, 3));

    const renamed = await storage.updateWorkspace(ws.id, { title: '新名字', titleSetByUser: true });
    expect(renamed).toMatchObject({ id: ws.id, title: '新名字', titleSetByUser: true, createdAt: before.workspace.createdAt });
    expect(renamed.updatedAt > before.workspace.updatedAt).toBe(true);

    const after = (await storage.getWorkspaceSnapshot(ws.id))!;
    expect(after.workspace).toEqual({ ...before.workspace, title: '新名字', titleSetByUser: true, updatedAt: renamed.updatedAt });
    expect(after.boxes).toEqual(before.boxes);
    expect(after.treeNodes).toEqual(before.treeNodes);
    expect(after.edges).toEqual(before.edges);
    expect(after.sources).toEqual(before.sources);
    expect((await storage.listWorkspaces()).map((w) => [w.title, w.titleSetByUser])).toEqual([['新名字', true]]);
  });

  it('keeps the mark when the canvas is saved with it, and when only the paper is filled in afterwards', async () => {
    const storage = make();
    const ws = await storage.createWorkspace({ title: 'BERT 精读' });
    const named = await storage.updateWorkspace(ws.id, { title: 'BERT 精读', titleSetByUser: true });
    const snapshot = (await storage.getWorkspaceSnapshot(ws.id))!;
    await storage.saveWorkspaceSnapshot({ ...snapshot, workspace: { ...named, view: 'tree' } });
    expect((await storage.getWorkspaceSnapshot(ws.id))!.workspace.titleSetByUser).toBe(true);

    const withPaper = await storage.updateWorkspace(ws.id, { paper: makeSampleSnapshot().workspace.paper });
    expect(withPaper).toMatchObject({ title: 'BERT 精读', titleSetByUser: true });
  });
});

describe('SqliteStorageAdapter: files on disk', () => {
  it('keeps the arrangement across a restart', async () => {
    const first = sqlite();
    await first.saveLibraryLayout(LAYOUT);
    first.close();
    open = [];
    expect(await sqlite().getLibraryLayout()).toEqual(LAYOUT);
  });

  it('treats an arrangement it cannot read as none', async () => {
    const storage = sqlite();
    await storage.saveLibraryLayout(LAYOUT);
    const raw = new Database(dbFile());
    raw.prepare("UPDATE app_state SET value = ? WHERE key = 'library'").run('{not json');
    raw.close();
    expect(await storage.getLibraryLayout()).toBeNull();
  });

  it('treats a stored value of the wrong shape as none', async () => {
    const storage = sqlite();
    await storage.saveLibraryLayout(LAYOUT);
    const raw = new Database(dbFile());
    raw.prepare("UPDATE app_state SET value = ? WHERE key = 'library'").run('{"kind":"folder"}');
    raw.close();
    expect(await storage.getLibraryLayout()).toBeNull();
  });

  it('opens a database made before the sidebar existed, with the papers that are in it', async () => {
    // A database of the first version: everything but the table the arrangement lives in.
    const v1 = sqlite();
    const ws = await v1.createWorkspace({ title: 'Attention Is All You Need' });
    v1.close();
    open = [];
    const raw = new Database(dbFile());
    raw.exec('DROP TABLE app_state');
    expect(raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_state'").get()).toBeUndefined();
    raw.close();

    const storage = sqlite();
    expect(await storage.getLibraryLayout()).toBeNull();
    expect((await storage.listWorkspaces()).map((w) => w.title)).toEqual(['Attention Is All You Need']);
    await storage.saveLibraryLayout([{ kind: 'document', id: ws.id }]);
    expect(await storage.getLibraryLayout()).toEqual([{ kind: 'document', id: ws.id }]);
  });
});
