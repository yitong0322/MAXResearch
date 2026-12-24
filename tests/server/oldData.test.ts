// The app was called MaxPaper. The first time MaxResearch opens it copies the MaxPaper data folder, leaves the old
// one as it is, and finds the papers' files in the copy. A data folder from before the rename (the browser
// version's data/) is opened as it is.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyOldDataFolder, MOVED_FROM_FILE, oldAppRunning } from '../../src/server/storage/oldFolder';
import { createStorage, SqliteStorageAdapter } from '../../src/server/storage';
import { DATABASE_FILE } from '../../src/server/backup/place';
import type { SourceDocument } from '../../src/shared/types';
import { makeSampleParsedPaper } from '../helpers';

let dir: string;
const open: SqliteStorageAdapter[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxresearch-old-'));
});
afterEach(() => {
  for (const s of open.splice(0)) s.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The MaxPaper folder as the old app left it: maxpaper.db, one paper with its PDF and a figure, its other files. */
async function oldFolder() {
  const oldDir = join(dir, 'MaxPaper');
  const storage = new SqliteStorageAdapter({ filename: join(oldDir, 'maxpaper.db'), sourcesDir: join(oldDir, 'sources') });
  const ws = await storage.createWorkspace({ title: 'Highway Networks' });
  const snapshot = (await storage.getWorkspaceSnapshot(ws.id))!;
  mkdirSync(join(oldDir, 'sources', ws.id), { recursive: true });
  const storagePath = join(oldDir, 'sources', ws.id, 'src_1.pdf');
  writeFileSync(storagePath, 'the paper');
  writeFileSync(join(oldDir, 'sources', ws.id, 'fig1.png'), 'picture');
  const source: SourceDocument = {
    id: 'src_1', workspaceId: ws.id, kind: 'pdf', title: 'Highway Networks', fileName: 'highway.pdf', mimeType: 'application/pdf',
    url: null, arxivId: null, doi: null, storagePath, pageCount: 1, createdAt: ws.createdAt,
  };
  await storage.saveSourceDocument(source);
  await storage.saveWorkspaceSnapshot({ ...snapshot, sources: [source] });
  const figure = makeSampleParsedPaper().figures[0];
  const figures = [{ ...figure, imagePath: join(oldDir, 'sources', ws.id, 'fig1.png') }, { ...figure, id: 'far', imagePath: '/elsewhere/x.png' }];
  await storage.saveParsedPaper(source.id, { ...makeSampleParsedPaper(), figures });
  storage.close();
  writeFileSync(join(oldDir, 'window-state.json'), '{"width":1200}');
  writeFileSync(join(oldDir, 'model-config.json'), '{}', { mode: 0o600 });
  mkdirSync(join(oldDir, 'browser', 'Local Storage'), { recursive: true });
  writeFileSync(join(oldDir, 'browser', 'Local Storage', 'leveldb'), 'prefs');
  mkdirSync(join(oldDir, 'logs'));
  writeFileSync(join(oldDir, 'logs', 'main.log'), 'old log');
  symlinkSync(`${hostname()}-99999999`, join(oldDir, 'SingletonLock'));
  return { oldDir, ws, source };
}

describe('the first start of MaxResearch', () => {
  it('copies the MaxPaper folder, leaves the old one as it was, and the papers open with their files in the copy', async () => {
    const { oldDir, ws, source } = await oldFolder();
    const newDir = join(dir, 'MaxResearch');

    expect(copyOldDataFolder(oldDir, newDir)).toBe(true);
    expect(readFileSync(join(newDir, 'window-state.json'), 'utf8')).toBe('{"width":1200}');
    expect(readFileSync(join(newDir, 'browser', 'Local Storage', 'leveldb'), 'utf8')).toBe('prefs');
    expect(statSync(join(newDir, 'model-config.json')).mode & 0o777).toBe(0o600);
    expect(existsSync(join(newDir, 'logs'))).toBe(false);
    expect(existsSync(join(newDir, 'SingletonLock'))).toBe(false);

    const storage = createStorage(newDir);
    open.push(storage);
    expect((await storage.listWorkspaces()).map((w) => w.title)).toEqual(['Highway Networks']);
    const copied = (await storage.getWorkspaceSnapshot(ws.id))!.sources[0];
    expect(copied.storagePath).toBe(join(newDir, 'sources', ws.id, 'src_1.pdf'));
    expect(readFileSync(copied.storagePath!, 'utf8')).toBe('the paper');
    const paths = (await storage.getParsedPaper(source.id))!.figures.map((f) => f.imagePath);
    expect(paths).toEqual([join(newDir, 'sources', ws.id, 'fig1.png'), '/elsewhere/x.png']);
    expect(existsSync(join(newDir, DATABASE_FILE))).toBe(true);
    expect(existsSync(join(newDir, 'maxpaper.db'))).toBe(false);
    expect(existsSync(join(newDir, MOVED_FROM_FILE))).toBe(false);

    // the old folder is untouched: MaxPaper still opens it as it was
    expect(existsSync(join(oldDir, 'maxpaper.db'))).toBe(true);
    expect(existsSync(join(oldDir, DATABASE_FILE))).toBe(false);
    const old = new SqliteStorageAdapter({ filename: join(oldDir, 'maxpaper.db'), sourcesDir: join(oldDir, 'sources') });
    open.push(old);
    expect((await old.getWorkspaceSnapshot(ws.id))!.sources[0].storagePath).toBe(join(oldDir, 'sources', ws.id, 'src_1.pdf'));
  });

  it('copies only once: a MaxResearch folder with its own data is never overwritten', async () => {
    const { oldDir } = await oldFolder();
    const newDir = join(dir, 'MaxResearch');
    const fresh = createStorage(newDir);
    await fresh.createWorkspace({ title: '新的' });
    fresh.close();

    expect(copyOldDataFolder(oldDir, newDir)).toBe(false);
    const storage = createStorage(newDir);
    open.push(storage);
    expect((await storage.listWorkspaces()).map((w) => w.title)).toEqual(['新的']);
    expect(existsSync(join(newDir, 'window-state.json'))).toBe(false);
  });

  it('starts empty when there was no MaxPaper', () => {
    expect(copyOldDataFolder(join(dir, 'MaxPaper'), join(dir, 'MaxResearch'))).toBe(false);
    expect(existsSync(join(dir, 'MaxResearch'))).toBe(false);
  });
});

describe('a data folder from before the rename', () => {
  it('is opened where it is: its maxpaper.db becomes the database, and the paths stay', async () => {
    const { oldDir, ws } = await oldFolder();
    const storage = createStorage(oldDir);
    open.push(storage);
    expect(existsSync(join(oldDir, DATABASE_FILE))).toBe(true);
    expect(lstatSync(join(oldDir, 'maxpaper.db'), { throwIfNoEntry: false })).toBeUndefined();
    expect((await storage.getWorkspaceSnapshot(ws.id))!.sources[0].storagePath).toBe(join(oldDir, 'sources', ws.id, 'src_1.pdf'));
  });
});

describe('MaxPaper still open', () => {
  it('is told by its lock, and a lock left by a MaxPaper that is gone does not count', () => {
    const oldDir = join(dir, 'MaxPaper');
    mkdirSync(oldDir);
    expect(oldAppRunning(oldDir)).toBe(false);
    symlinkSync(`${hostname()}-99999999`, join(oldDir, 'SingletonLock'));
    expect(oldAppRunning(oldDir)).toBe(false);
    rmSync(join(oldDir, 'SingletonLock'));
    symlinkSync(`${hostname()}-${process.pid}`, join(oldDir, 'SingletonLock'));
    expect(oldAppRunning(oldDir)).toBe(true);
  });
});
