// Backups of the whole library, in the server process.
// A backup: the database copied while the app goes on (SQLite's online backup, into the data folder's own disk first),
// and the imported files, each kept once in originals/ under its content's hash, since an imported file never changes.
// The keys to the models (model-config.json) are not in it.
// It is put together in a hidden folder and renamed when whole: one that is cut short leaves nothing behind and the
// earlier ones as they were. After each, old backups are thinned out (retention.ts) and files no backup needs go.
// One thing at a time: a backup or a restore; a second while one runs is refused as BUSY.
import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BackupsResponse, RestoreBackupResponse } from '../../shared/api';
import type { BackupInfo, BackupPlace, BackupReason } from '../../shared/safety';
import { ApiError } from '../http';
import type { SqliteStorageAdapter } from '../storage/sqliteStorage';
import {
  APP_NAME,
  BACKUP_NAME,
  backupName,
  DATABASE_FILE,
  MANIFEST_FILE,
  ORIGINALS_FOLDER,
  originalFile,
  readState,
  RESTORE_FOLDER,
  SOURCES_FOLDER,
  WORK_FOLDER,
  writeState,
  type Manifest,
} from './place';
import { checkBackup, prepareRestore, swapRestored } from './restore';
import { backupsToKeep } from './retention';

export interface BackupServiceOptions {
  /** The data folder: maxresearch.db and sources/ (src/server/storage/index.ts). */
  dataDir: string;
  storage: Pick<SqliteStorageAdapter, 'backupTo' | 'replaceDatabase'>;
  /** Where backups go now (place.ts). */
  place: () => Promise<BackupPlace>;
  now?: () => Date;
}

export interface BackupService {
  list(): Promise<BackupsResponse>;
  /** Makes a backup now. BUSY while another backup or a restore runs. */
  backUp(reason: BackupReason): Promise<BackupInfo>;
  /** Makes today's backup unless there is one, or one is under way. */
  daily(): Promise<BackupInfo | null>;
  /** Backs up the state of now, then puts the backup `id` in its place. */
  restore(id: string): Promise<RestoreBackupResponse>;
  /** The first half of restore: everything made ready, nothing replaced (tests). */
  prepareRestore(id: string): Promise<void>;
  /** True while a restore runs: requests that change data are refused meanwhile (guard.ts). */
  readonly restoring: boolean;
  /** Requests that change data, under way now (counted by guard.ts). A restore waits for none: it is refused. */
  writing: number;
}

const WRITING_PREFIX = '.writing-';
const PART = '.part-';
const shortId = () => randomUUID().slice(0, 8);

interface Found {
  id: string;
  manifest: Manifest;
}

const infoOf = ({ id, manifest: m }: Found): BackupInfo => ({
  id,
  createdAt: m.createdAt,
  reason: m.reason,
  documents: m.documents,
  cards: m.cards,
  bytes: m.database.bytes + m.originals.reduce((sum, o) => sum + o.bytes, 0),
});

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 })) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** The files under `dir`, as paths below it; none starting with a dot. */
async function filesUnder(dir: string, below = ''): Promise<string[]> {
  const entries = await readdir(join(dir, below), { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  const files: string[] = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.')) continue;
    const path = below ? join(below, e.name) : e.name;
    if (e.isDirectory()) files.push(...(await filesUnder(dir, path)));
    else if (e.isFile()) files.push(path);
  }
  return files;
}

async function readManifest(root: string, id: string): Promise<Manifest> {
  if (!BACKUP_NAME.test(id)) throw new ApiError('NOT_FOUND', `No backup ${id}`);
  let text: string;
  try {
    text = await readFile(join(root, id, MANIFEST_FILE), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ApiError('NOT_FOUND', `No backup ${id}`);
    throw err;
  }
  try {
    const manifest = JSON.parse(text) as Manifest;
    if (!manifest.createdAt || !Array.isArray(manifest.originals)) throw new Error('incomplete');
    return manifest;
  } catch {
    throw new ApiError('BACKUP_DAMAGED', `The description of backup ${id} cannot be read`);
  }
}

/** The backups in `root`, and how many folders look like backups but cannot be read. */
async function readBackups(root: string): Promise<{ found: Found[]; unreadable: number }> {
  const names = await readdir(root).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  const found: Found[] = [];
  let unreadable = 0;
  for (const id of names.filter((n) => BACKUP_NAME.test(n))) {
    try {
      found.push({ id, manifest: await readManifest(root, id) });
    } catch {
      unreadable++;
    }
  }
  found.sort((a, b) => b.manifest.createdAt.localeCompare(a.manifest.createdAt));
  return { found, unreadable };
}

/** Makes the copied database one file on its own, and says what it holds. */
function seal(file: string): { form: number; documents: number; cards: number } {
  const db = new Database(file, { fileMustExist: true });
  try {
    db.pragma('journal_mode = DELETE');
    const hidden = 'SELECT workspace_id FROM trashed_workspaces';
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    return {
      form: db.pragma('user_version', { simple: true }) as number,
      documents: count(`SELECT COUNT(*) AS n FROM workspaces WHERE id NOT IN (${hidden})`),
      cards: count(`SELECT COUNT(*) AS n FROM boxes WHERE type = 'fold' AND workspace_id NOT IN (${hidden})`),
    };
  } finally {
    db.close();
  }
}

export function createBackupService(options: BackupServiceOptions): BackupService {
  const { dataDir, storage } = options;
  const now = options.now ?? (() => new Date());
  let busy = false;
  let restoring = false;
  let failed: BackupsResponse['failed'] = null;

  /** Each imported file in originals/ once; the list of them for the manifest. */
  async function keepOriginals(root: string): Promise<Manifest['originals']> {
    const sources = join(dataDir, SOURCES_FOLDER);
    const known = (await readState(dataDir)).hashes ?? {};
    const hashes: typeof known = {};
    const kept: Manifest['originals'] = [];
    for (const path of await filesUnder(sources)) {
      const file = join(sources, path);
      const { size, mtimeMs } = await stat(file);
      const before = known[path];
      const hash = before && before.size === size && before.mtimeMs === mtimeMs ? before.hash : await hashFile(file);
      hashes[path] = { size, mtimeMs, hash };
      const target = join(root, ORIGINALS_FOLDER, originalFile(hash, path));
      if ((await stat(target).catch(() => null))?.size !== size) {
        const part = `${target}${PART}${shortId()}`;
        await copyFile(file, part);
        await rename(part, target);
      }
      kept.push({ path, hash, bytes: size });
    }
    await writeState(dataDir, { ...(await readState(dataDir)), hashes });
    return kept;
  }

  /** Thins out the backups in `root`, then removes the files in originals/ that none of those left needs. */
  async function thinOut(root: string) {
    const { found, unreadable } = await readBackups(root);
    const keep = backupsToKeep(found.map(({ id, manifest }) => ({ id, createdAt: manifest.createdAt, reason: manifest.reason })), now());
    for (const { id } of found) if (!keep.has(id)) await rm(join(root, id), { recursive: true, force: true });
    if (unreadable) return; // a backup that cannot be read may need any of the files
    const needed = new Set(found.filter(({ id }) => keep.has(id)).flatMap(({ manifest }) => manifest.originals.map((o) => originalFile(o.hash, o.path))));
    for (const name of await readdir(join(root, ORIGINALS_FOLDER))) {
      if (!needed.has(name)) await rm(join(root, ORIGINALS_FOLDER, name), { force: true });
    }
  }

  async function make(reason: BackupReason, thin: boolean): Promise<BackupInfo> {
    const root = (await options.place()).dir;
    await mkdir(join(root, ORIGINALS_FOLDER), { recursive: true });
    for (const name of await readdir(root)) {
      if (name.startsWith(WRITING_PREFIX)) await rm(join(root, name), { recursive: true, force: true }); // cut short before
    }
    const work = join(dataDir, WORK_FOLDER);
    const writing = join(root, `${WRITING_PREFIX}${shortId()}`);
    await rm(work, { recursive: true, force: true });
    await mkdir(work, { recursive: true });
    try {
      const createdAt = now();
      const database = join(work, DATABASE_FILE);
      await storage.backupTo(database);
      const counts = seal(database);
      const originals = await keepOriginals(root);
      await mkdir(writing);
      await copyFile(database, join(writing, DATABASE_FILE));
      const manifest: Manifest = {
        app: APP_NAME,
        version: 1,
        createdAt: createdAt.toISOString(),
        reason,
        ...counts,
        database: { bytes: (await stat(database)).size },
        sourcesDir: join(dataDir, SOURCES_FOLDER),
        originals,
      };
      await writeFile(join(writing, MANIFEST_FILE), JSON.stringify(manifest, null, 2));
      let id = backupName(createdAt);
      for (let n = 2; await stat(join(root, id)).catch(() => null); n++) id = `${backupName(createdAt)} ${n}`;
      await rename(writing, join(root, id));
      if (thin) await thinOut(root);
      return infoOf({ id, manifest });
    } finally {
      await rm(writing, { recursive: true, force: true });
      await rm(work, { recursive: true, force: true });
    }
  }

  async function alone<T>(work: () => Promise<T>): Promise<T> {
    if (busy) throw new ApiError('BUSY', 'A backup or a restore is under way');
    busy = true;
    try {
      return await work();
    } finally {
      busy = false;
    }
  }

  async function backUp(reason: BackupReason): Promise<BackupInfo> {
    return alone(async () => {
      try {
        const info = await make(reason, true);
        failed = null;
        return info;
      } catch (err) {
        const { message, code } = err as NodeJS.ErrnoException;
        failed = { at: now().toISOString(), message, ...(typeof code === 'string' ? { code } : {}) };
        throw err;
      }
    });
  }

  async function findBackup(id: string) {
    const root = (await options.place()).dir;
    const manifest = await readManifest(root, id);
    await checkBackup(root, id, manifest);
    return { root, manifest };
  }

  const service: BackupService = {
    get restoring() {
      return restoring;
    },
    writing: 0,

    async list() {
      const place = await options.place();
      const { found } = await readBackups(place.dir);
      const originals = new Map(found.flatMap(({ manifest }) => manifest.originals.map((o) => [originalFile(o.hash, o.path), o.bytes] as const)));
      const totalBytes = found.reduce((sum, { manifest }) => sum + manifest.database.bytes, 0) + [...originals.values()].reduce((a, b) => a + b, 0);
      return { place, backups: found.map(infoOf), busy, failed, totalBytes };
    },

    backUp,

    async daily() {
      if (busy) return null;
      const today = backupName(now()).slice(0, 10);
      const { found } = await readBackups((await options.place()).dir);
      if (found.some(({ manifest }) => backupName(new Date(manifest.createdAt)).slice(0, 10) === today)) return null;
      return backUp('daily');
    },

    restore: (id) =>
      alone(async () => {
        restoring = true;
        try {
          const { root, manifest } = await findBackup(id);
          const safety = await make('before-restore', false);
          await prepareRestore(dataDir, root, id, manifest);
          storage.replaceDatabase(() => swapRestored(dataDir));
          await rm(join(dataDir, RESTORE_FOLDER), { recursive: true, force: true });
          await thinOut(root);
          return { restored: infoOf({ id, manifest }), safety };
        } finally {
          restoring = false;
        }
      }),

    prepareRestore: (id) =>
      alone(async () => {
        const { root, manifest } = await findBackup(id);
        await prepareRestore(dataDir, root, id, manifest);
      }),
  };
  return service;
}
