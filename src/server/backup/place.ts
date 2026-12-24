// Where backups go, and every name and path of the backups in one place.
//   <iCloud Drive>/MaxResearch-备份/<this Mac>/   the desktop app, when iCloud Drive is there
//   <data folder>/MaxResearch-备份/               otherwise: a folder on this Mac, and the settings say so
//   $MAXRESEARCH_BACKUP_DIR                       when set: used as it is (tests, trials, a copy of the app started with
//                                            --user-data-dir: desktop/main.ts sets it then)
//   $MAXRESEARCH_ICLOUD_DIR                       when set: stands in for iCloud Drive, so that nothing but the app itself
//                                            ever writes into the real one
// Inside a backup folder: originals/<sha256><ext> (each imported file once for all backups) and one folder per backup,
// named by its local time (2026-12-20 09.30.15), holding maxresearch.db and backup.json. The keys to the models
// (model-config.json) are never in a backup.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { extname, join } from 'node:path';
import { BACKUP_FOLDER, type BackupPlace, type BackupReason } from '../../shared/safety';

export { APP_NAME, BACKUP_FOLDER } from '../../shared/safety';
export const ICLOUD_DRIVE = join(homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
export const BACKUP_DIR_ENV = 'MAXRESEARCH_BACKUP_DIR';
export const ICLOUD_DIR_ENV = 'MAXRESEARCH_ICLOUD_DIR';

/** In the data folder: the database and the imported files (src/server/storage/index.ts). */
export const DATABASE_FILE = 'maxresearch.db';
export const SOURCES_FOLDER = 'sources';
/** In the data folder: this installation's backup state (its id, its folder in iCloud Drive, file hashes). */
export const STATE_FILE = 'backups.json';
/** In the data folder: where a backup is put together and a restore made ready (both on the data folder's disk). */
export const WORK_FOLDER = '.backup-work';
export const RESTORE_FOLDER = '.restoring';

/** In a backup folder. */
export const ORIGINALS_FOLDER = 'originals';
export const MANIFEST_FILE = 'backup.json';
/** A backup's own folder: its local time, and a number when two fall in the same second. */
export const BACKUP_NAME = /^\d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}( \d+)?$/;

const two = (n: number) => String(n).padStart(2, '0');
export const backupName = (t: Date): string =>
  `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())} ${two(t.getHours())}.${two(t.getMinutes())}.${two(t.getSeconds())}`;

/** An imported file in originals/: its content's hash and its kind (the same file imported twice is kept once). */
export const originalFile = (hash: string, path: string): string => `${hash}${extname(path).toLowerCase()}`;

/** backup.json: what a backup holds. */
export interface Manifest {
  app: string;
  version: 1;
  createdAt: string;
  reason: BackupReason;
  /** The database's form (FORM in src/server/storage/sqliteStorage.ts). */
  form: number;
  documents: number;
  cards: number;
  database: { bytes: number };
  /** Where the imported files were: their paths in the database are moved to the data folder they are restored into. */
  sourcesDir: string;
  /** The imported files, by their path in sources/. */
  originals: { path: string; hash: string; bytes: number }[];
}
/** In this Mac's folder in iCloud Drive: whose folder it is, so two Macs of the same name never share one. */
export const OWNER_FILE = '.owner';

export interface PlaceOptions {
  dataDir: string;
  /** The desktop app: back up to iCloud Drive when it is there. Elsewhere only $MAXRESEARCH_ICLOUD_DIR stands for it. */
  icloud: boolean;
  env?: NodeJS.ProcessEnv;
  /** This Mac's name (default: its computer name). */
  macName?: () => string;
}

export interface BackupState {
  id: string;
  /** This Mac's folder in <iCloud Drive>/MaxResearch-备份, chosen once. */
  folder?: string;
  /** Hashes of imported files, by path in sources/: an imported file never changes, so it is read once. */
  hashes?: Record<string, { size: number; mtimeMs: number; hash: string }>;
}

export async function readState(dataDir: string): Promise<BackupState> {
  try {
    const state = JSON.parse(await readFile(join(dataDir, STATE_FILE), 'utf8')) as BackupState;
    if (typeof state.id === 'string') return state;
  } catch {
    // none yet, or unreadable: start again (only the hashes and the folder's name are lost)
  }
  return { id: randomUUID() };
}

export async function writeState(dataDir: string, state: BackupState): Promise<void> {
  const file = join(dataDir, STATE_FILE);
  await writeFile(`${file}.part`, JSON.stringify(state));
  await rename(`${file}.part`, file);
}

function computerName(): string {
  try {
    const name = execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000 }).trim();
    if (name) return name;
  } catch {
    // not a Mac, or no name: the host name does
  }
  return hostname().replace(/\.local$/, '') || 'Mac';
}

const isDirectory = async (path: string) => (await stat(path).catch(() => null))?.isDirectory() ?? false;

/** This Mac's folder in `parent`, made and marked as this installation's the first time. */
async function macFolder(parent: string, options: PlaceOptions): Promise<string> {
  const state = await readState(options.dataDir);
  if (state.folder) return join(parent, state.folder);
  const base = (options.macName ?? computerName)().replace(/[/:]/g, '-').trim() || 'Mac';
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    const owner = await readFile(join(parent, name, OWNER_FILE), 'utf8').catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (owner !== null && owner.trim() !== state.id) continue; // another Mac's
    await mkdir(join(parent, name), { recursive: true });
    if (owner === null) await writeFile(join(parent, name, OWNER_FILE), state.id);
    await writeState(options.dataDir, { ...(await readState(options.dataDir)), id: state.id, folder: name });
    return join(parent, name);
  }
}

/** Where backups go now. Asked again before each backup: iCloud Drive may have been turned on or off. */
export async function resolveBackupPlace(options: PlaceOptions): Promise<BackupPlace> {
  const env = options.env ?? process.env;
  const fixed = env[BACKUP_DIR_ENV];
  if (fixed) return { where: 'local', dir: fixed };
  const local: BackupPlace = { where: 'local', dir: join(options.dataDir, BACKUP_FOLDER) };
  const drive = env[ICLOUD_DIR_ENV] || (options.icloud ? ICLOUD_DRIVE : null);
  if (!drive) return local;
  if (drive === ICLOUD_DRIVE && env.VITEST) throw new Error('Tests never use the real iCloud Drive: set MAXRESEARCH_ICLOUD_DIR');
  if (!(await isDirectory(drive))) return { ...local, fallback: 'no-icloud' };
  try {
    return { where: 'icloud', dir: await macFolder(join(drive, BACKUP_FOLDER), options) };
  } catch {
    return { ...local, fallback: 'icloud-failed' };
  }
}
