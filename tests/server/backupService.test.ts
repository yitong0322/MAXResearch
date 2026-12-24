// Backups of the whole library: the database copied while the app runs, each imported file kept once for all backups,
// old backups thinned out, and a restore that swaps everything at once and can be undone.
import Database from 'better-sqlite3';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBackupService, type BackupService } from '../../src/server/backup/backupService';
import { finishInterruptedRestore } from '../../src/server/backup/restore';
import { trashServiceFor } from '../../src/server/library/trash';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { createBox } from '../../src/shared/factories';
import type { SourceDocument } from '../../src/shared/types';
import { makeSampleParsedPaper } from '../helpers';

let dir: string;
let open: SqliteStorageAdapter[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxresearch-backup-'));
  open = [];
});

afterEach(() => {
  for (const s of open) s.close();
  chmodSync(dir, 0o755);
  rmSync(dir, { recursive: true, force: true });
});

/** A data folder with its storage. */
function dataFolder(name = 'data') {
  const dataDir = join(dir, name);
  const storage = new SqliteStorageAdapter({ filename: join(dataDir, 'maxresearch.db'), sourcesDir: join(dataDir, 'sources') });
  open.push(storage);
  return { dataDir, storage };
}

/** A document with `cards` cards and one imported file of the given content. */
async function addDocument(dataDir: string, storage: SqliteStorageAdapter, title: string, file: string | Buffer, cards = 2) {
  const ws = await storage.createWorkspace({ title });
  const snapshot = (await storage.getWorkspaceSnapshot(ws.id))!;
  const sourceId = `src_${ws.id.slice(3)}`;
  const storagePath = join(dataDir, 'sources', ws.id, `${sourceId}.pdf`);
  mkdirSync(join(dataDir, 'sources', ws.id), { recursive: true });
  writeFileSync(storagePath, file);
  const source: SourceDocument = {
    id: sourceId,
    workspaceId: ws.id,
    kind: 'pdf',
    title,
    fileName: `${title}.pdf`,
    mimeType: 'application/pdf',
    url: null,
    arxivId: null,
    doi: null,
    storagePath,
    pageCount: 1,
    createdAt: ws.createdAt,
  };
  await storage.saveSourceDocument(source);
  const boxes = Array.from({ length: cards }, (_, i) => createBox({ type: 'fold', workspaceId: ws.id, payload: { title: `${title} ${i + 1}` } }));
  await storage.saveWorkspaceSnapshot({ ...snapshot, boxes, sources: [source] });
  return { ws, source };
}

function service(dataDir: string, storage: SqliteStorageAdapter, root = join(dir, 'backups'), clock?: () => Date): BackupService {
  return createBackupService({ dataDir, storage, place: async () => ({ where: 'local', dir: root }), now: clock });
}

const backupFolders = (root: string) => readdirSync(root).filter((n) => /^\d{4}-/.test(n)).sort();
/** Every file under `folder`, with its path. */
const allFiles = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(join(folder, e.name)) : [join(folder, e.name)]));
const originals = (root: string) => readdirSync(join(root, 'originals')).sort();

describe('a backup', () => {
  it('holds the database as it is, the imported files, and what it holds in numbers', async () => {
    const { dataDir, storage } = dataFolder();
    await addDocument(dataDir, storage, '第一讲', 'pdf one', 3);
    await addDocument(dataDir, storage, '第二讲', 'pdf two', 2);
    const root = join(dir, 'backups');

    const info = await service(dataDir, storage).backUp('manual');
    expect(info).toMatchObject({ reason: 'manual', documents: 2, cards: 5 });
    expect(backupFolders(root)).toEqual([info.id]);
    expect(info.id).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}$/);

    // one file, readable on its own, with everything in it
    expect(readdirSync(join(root, info.id)).sort()).toEqual(['backup.json', 'maxresearch.db']);
    const copy = new Database(join(root, info.id, 'maxresearch.db'), { readonly: true });
    expect((copy.prepare('SELECT COUNT(*) AS n FROM boxes').get() as { n: number }).n).toBe(5);
    copy.close();
    expect(readdirSync(join(root, info.id)).sort()).toEqual(['backup.json', 'maxresearch.db']);

    expect(originals(root)).toHaveLength(2);
    expect(info.bytes).toBeGreaterThan(readFileSync(join(root, info.id, 'maxresearch.db')).length);
    expect(existsSync(join(dataDir, '.backup-work'))).toBe(false);
  });

  it('keeps each imported file once, whatever the number of backups or documents holding it', async () => {
    const { dataDir, storage } = dataFolder();
    await addDocument(dataDir, storage, '第一讲', 'the same pdf');
    await addDocument(dataDir, storage, '第一讲 副本', 'the same pdf');
    const root = join(dir, 'backups');
    let t = new Date(2026, 11, 20, 9, 0, 0);
    const backups = service(dataDir, storage, root, () => t);
    await backups.backUp('manual');
    t = new Date(2026, 11, 20, 9, 0, 5);
    await backups.backUp('manual');
    expect(backupFolders(root)).toEqual(['2026-12-20 09.00.00', '2026-12-20 09.00.05']);
    expect(originals(root)).toHaveLength(1);
    const list = await backups.list();
    expect(list.totalBytes).toBeLessThan(list.backups[0].bytes + list.backups[1].bytes);
  });

  it('lists backups newest first, with where they are', async () => {
    const { dataDir, storage } = dataFolder();
    await addDocument(dataDir, storage, '第一讲', 'x');
    let t = new Date(2026, 11, 19, 9);
    const backups = service(dataDir, storage, join(dir, 'backups'), () => t);
    await backups.backUp('daily');
    t = new Date(2026, 11, 20, 9);
    await backups.backUp('manual');
    const list = await backups.list();
    expect(list.place).toEqual({ where: 'local', dir: join(dir, 'backups') });
    expect(list.backups.map((b) => [b.id, b.reason])).toEqual([
      ['2026-12-20 09.00.00', 'manual'],
      ['2026-12-19 09.00.00', 'daily'],
    ]);
    expect(list.busy).toBe(false);
    expect(list.failed).toBeNull();
  });

  it('thins out old backups after each one, and with them the files no backup needs any more', async () => {
    const { dataDir, storage } = dataFolder();
    const { ws } = await addDocument(dataDir, storage, '第一讲', 'old pdf');
    const root = join(dir, 'backups');
    let t = new Date(2026, 9, 1, 9);
    const backups = service(dataDir, storage, root, () => t);
    await backups.backUp('daily');
    await trashServiceFor(storage).deleteDocument(ws.id);
    await trashServiceFor(storage).empty();
    await addDocument(dataDir, storage, '第二讲', 'new pdf');
    for (let day = 1; day <= 40; day++) {
      t = new Date(2026, 10, day, 9); // every day of November and into December
      await backups.backUp('daily');
    }
    expect(backupFolders(root)).toEqual([
      '2026-11-22 09.00.00', // the newest of the weeks before (Sundays), 4 weeks with the one of today
      '2026-11-29 09.00.00',
      '2026-12-04 09.00.00', // the last 7 days
      '2026-12-05 09.00.00',
      '2026-12-06 09.00.00',
      '2026-12-07 09.00.00',
      '2026-12-08 09.00.00',
      '2026-12-09 09.00.00',
      '2026-12-10 09.00.00',
    ]);
    expect(originals(root)).toHaveLength(1); // 'old pdf' was only in the backup that went
  });

  it('daily(): one a day, and none when there is one already today', async () => {
    const { dataDir, storage } = dataFolder();
    await addDocument(dataDir, storage, '第一讲', 'x');
    let t = new Date(2026, 11, 20, 9);
    const backups = service(dataDir, storage, join(dir, 'backups'), () => t);
    expect(await backups.daily()).toMatchObject({ reason: 'daily' });
    t = new Date(2026, 11, 20, 23);
    expect(await backups.daily()).toBeNull();
    t = new Date(2026, 11, 21, 0, 30);
    expect(await backups.daily()).toMatchObject({ id: '2026-12-21 00.30.00' });
  });

  it('one at a time: a second while one runs is refused as busy', async () => {
    const { dataDir, storage } = dataFolder();
    await addDocument(dataDir, storage, '第一讲', Buffer.alloc(4 * 1024 * 1024, 1));
    const backups = service(dataDir, storage);
    const first = backups.backUp('manual');
    await expect(backups.backUp('manual')).rejects.toMatchObject({ code: 'BUSY' });
    expect((await backups.list()).busy).toBe(true);
    await first;
  });

  it('a backup that fails leaves no trace and the earlier ones as they were, and says so', async () => {
    const { dataDir, storage } = dataFolder();
    await addDocument(dataDir, storage, '第一讲', 'x');
    const root = join(dir, 'backups');
    let t = new Date(2026, 11, 19, 9);
    const backups = service(dataDir, storage, root, () => t);
    await backups.backUp('daily');
    const { source } = await addDocument(dataDir, storage, '第二讲', 'y');
    chmodSync(source.storagePath!, 0o000); // a new file that cannot be read
    t = new Date(2026, 11, 20, 9);
    await expect(backups.backUp('daily')).rejects.toThrow();
    chmodSync(source.storagePath!, 0o644);
    expect(backupFolders(root)).toEqual(['2026-12-19 09.00.00']);
    expect(readdirSync(root).filter((n) => n.startsWith('.writing'))).toEqual([]);
    const list = await backups.list();
    expect(list.failed).toMatchObject({ at: t.toISOString(), code: 'EACCES' }); // the web says it in words
    // the next one that works clears it
    await backups.backUp('manual');
    expect((await backups.list()).failed).toBeNull();
  });
});

describe('restoring a backup', () => {
  it('puts back the documents, cards and imported files of then, and backs up the state of now first', async () => {
    const { dataDir, storage } = dataFolder();
    const { ws: first, source: firstSource } = await addDocument(dataDir, storage, '第一讲', 'one');
    const root = join(dir, 'backups');
    let t = new Date(2026, 11, 19, 9);
    const backups = service(dataDir, storage, root, () => t);
    const then = await backups.backUp('daily');

    // later: renamed, a document deleted for good, another imported
    await storage.updateWorkspace(first.id, { title: '改过的名字' });
    const { ws: second, source: secondSource } = await addDocument(dataDir, storage, '第二讲', 'two');
    t = new Date(2026, 11, 20, 9);

    const result = await backups.restore(then.id);
    expect(result.restored.id).toBe(then.id);
    expect(result.safety).toMatchObject({ reason: 'before-restore', documents: 2 });

    expect((await storage.listWorkspaces()).map((w) => w.title)).toEqual(['第一讲']);
    expect(await storage.getWorkspaceSnapshot(second.id)).toBeNull();
    expect(readdirSync(join(dataDir, 'sources'))).toEqual([first.id]);
    expect(readFileSync(firstSource.storagePath!, 'utf8')).toBe('one');
    expect(existsSync(join(dataDir, '.restoring'))).toBe(false);

    // the storage goes on working, on the restored file
    const added = await storage.createWorkspace({ title: '之后' });
    expect((await storage.listWorkspaces()).map((w) => w.id)).toContain(added.id);

    // and the state of before can be had back
    await backups.restore(result.safety.id);
    expect((await storage.listWorkspaces()).map((w) => w.title).sort()).toEqual(['改过的名字', '第二讲'].sort());
    expect(readFileSync(secondSource.storagePath!, 'utf8')).toBe('two');
  });

  it('into another data folder: the imported files are found there', async () => {
    const a = dataFolder('a');
    const { source } = await addDocument(a.dataDir, a.storage, '第一讲', 'one');
    const root = join(dir, 'backups');
    const made = await service(a.dataDir, a.storage, root).backUp('manual');

    const b = dataFolder('b');
    await service(b.dataDir, b.storage, root).restore(made.id);
    const restored = await b.storage.getSourceDocument(source.id);
    expect(restored?.storagePath).toBe(join(b.dataDir, 'sources', source.workspaceId, `${source.id}.pdf`));
    expect(readFileSync(restored!.storagePath!, 'utf8')).toBe('one');
  });

  it('into another data folder: the figures cut from a paper are found there, and a path from elsewhere is left alone', async () => {
    const a = dataFolder('a');
    const { source } = await addDocument(a.dataDir, a.storage, '第一讲', 'one');
    const below = join('sources', source.workspaceId, 'fig1.png');
    writeFileSync(join(a.dataDir, below), 'picture');
    const figure = makeSampleParsedPaper().figures[0];
    const figures = [{ ...figure, imagePath: join(a.dataDir, below) }, { ...figure, id: 'none', imagePath: null }, { ...figure, id: 'far', imagePath: '/elsewhere/x.png' }];
    await a.storage.saveParsedPaper(source.id, { ...makeSampleParsedPaper(), figures });
    const root = join(dir, 'backups');
    const made = await service(a.dataDir, a.storage, root).backUp('manual');

    const b = dataFolder('b');
    await service(b.dataDir, b.storage, root).restore(made.id);
    const paths = (await b.storage.getParsedPaper(source.id))!.figures.map((f) => f.imagePath);
    expect(paths).toEqual([join(b.dataDir, below), null, '/elsewhere/x.png']);
    expect(readFileSync(paths[0]!, 'utf8')).toBe('picture');
  });

  it('refuses a backup that misses a file, and changes nothing', async () => {
    const { dataDir, storage } = dataFolder();
    await addDocument(dataDir, storage, '第一讲', 'one');
    const root = join(dir, 'backups');
    const backups = service(dataDir, storage, root);
    const made = await backups.backUp('manual');
    for (const f of originals(root)) rmSync(join(root, 'originals', f));
    await addDocument(dataDir, storage, '第二讲', 'two');

    await expect(backups.restore(made.id)).rejects.toMatchObject({ code: 'BACKUP_DAMAGED' });
    expect((await storage.listWorkspaces()).map((w) => w.title).sort()).toEqual(['第一讲', '第二讲']);
    expect(backupFolders(root)).toEqual([made.id]); // no backup of before: nothing was replaced
  });

  it('the keys to the models are never in a backup, and those of now stay', async () => {
    const { dataDir, storage } = dataFolder();
    await addDocument(dataDir, storage, '第一讲', 'one');
    const keys = JSON.stringify({ providers: { anthropic: { apiKey: 'sk-ant-test-123456' } } });
    writeFileSync(join(dataDir, 'model-config.json'), keys);
    const root = join(dir, 'backups');
    const backups = service(dataDir, storage, root);
    const then = await backups.backUp('manual');
    expect(allFiles(root).filter((f) => readFileSync(f).includes('sk-ant-test-123456'))).toEqual([]);
    await backups.restore(then.id);
    expect(readFileSync(join(dataDir, 'model-config.json'), 'utf8')).toBe(keys);
  });

  it('answers NOT_FOUND for a backup that does not exist', async () => {
    const { dataDir, storage } = dataFolder();
    await expect(service(dataDir, storage).restore('2020-01-01 00.00.00')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('a restore cut short', () => {
  /** Makes a backup, then a restore that stops just before (or while) the files are swapped, as when the app quits. */
  async function readyRestore() {
    const { dataDir, storage } = dataFolder();
    await addDocument(dataDir, storage, '那时', 'then');
    const backups = service(dataDir, storage);
    const made = await backups.backUp('manual');
    await addDocument(dataDir, storage, '现在', 'now');
    return { dataDir, storage, backups, made };
  }

  it('is finished at the next start once everything was ready', async () => {
    const { dataDir, storage, backups, made } = await readyRestore();
    await backups.prepareRestore(made.id); // everything ready, nothing swapped yet
    storage.close();
    open = [];

    finishInterruptedRestore(dataDir);
    const again = dataFolder();
    expect((await again.storage.listWorkspaces()).map((w) => w.title)).toEqual(['那时']);
    expect(existsSync(join(dataDir, '.restoring'))).toBe(false);
  });

  it('is dropped at the next start when it was not ready, and the data is as it was', async () => {
    const { dataDir, storage, backups, made } = await readyRestore();
    await backups.prepareRestore(made.id);
    rmSync(join(dataDir, '.restoring', 'READY'));
    storage.close();
    open = [];

    finishInterruptedRestore(dataDir);
    const again = dataFolder();
    expect((await again.storage.listWorkspaces()).map((w) => w.title).sort()).toEqual(['现在', '那时'].sort());
    expect(existsSync(join(dataDir, '.restoring'))).toBe(false);
  });
});
