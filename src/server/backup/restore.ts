// Restoring a backup without ever leaving the data half replaced. Everything is first made ready beside the data, on
// its own disk (<data>/.restoring: the database, checked and pointed at this data folder, and the imported files),
// and marked READY. Then, with the database closed, the files are moved, which takes no time; the app goes on on the
// restored ones. When the app stops before READY, the next start drops what was made ready and the data is as it was;
// when it stops after READY, the next start finishes the moves (finishInterruptedRestore).
import Database from 'better-sqlite3';
import { constants, existsSync, mkdirSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { ApiError } from '../http';
import { FORM } from '../storage/sqliteStorage';
import { movePaths } from '../storage/movedPaths';
import { DATABASE_FILE, ORIGINALS_FOLDER, originalFile, RESTORE_FOLDER, SOURCES_FOLDER, type Manifest } from './place';

const READY = 'READY';
const REPLACED = 'replaced';
/** What a restore puts in place, in this order; the database goes with its two companion files. */
const MOVED = [DATABASE_FILE, SOURCES_FOLDER];
const DATABASE_NAMES = [`${DATABASE_FILE}-wal`, `${DATABASE_FILE}-shm`, DATABASE_FILE];

const damaged = (message: string) => new ApiError('BACKUP_DAMAGED', message);

/** A path from a manifest, refused when it would lead out of the folder it belongs in. */
function inside(path: string): string {
  const clean = normalize(path);
  if (!clean || isAbsolute(clean) || clean === '..' || clean.startsWith(`..${sep}`) || clean.startsWith('.')) {
    throw damaged(`A file of this backup has a path that is not allowed: ${path}`);
  }
  return clean;
}

/** Every file the backup needs is there, at its size. */
export async function checkBackup(root: string, id: string, manifest: Manifest): Promise<void> {
  if (!(await stat(join(root, id, DATABASE_FILE)).catch(() => null))?.isFile()) throw damaged(`Backup ${id} has no database`);
  for (const o of manifest.originals) {
    inside(o.path);
    const there = await stat(join(root, ORIGINALS_FOLDER, originalFile(o.hash, o.path))).catch(() => null);
    if (!there || there.size !== o.bytes) throw damaged(`Backup ${id} is missing the imported file ${o.path}`);
  }
}

/**
 * The copied database reads whole, is of a form this app knows, and finds its imported files in `sourcesDir`: the
 * original of each paper (storagePath) and the pictures of its figures (imagePath of the parsed paper).
 */
function checkDatabase(file: string, from: string, sourcesDir: string) {
  let db: Database.Database;
  try {
    db = new Database(file, { fileMustExist: true });
  } catch {
    throw damaged('The database of this backup cannot be opened');
  }
  try {
    if (db.pragma('quick_check', { simple: true }) !== 'ok') throw damaged('The database of this backup is damaged');
    if ((db.pragma('user_version', { simple: true }) as number) > FORM) throw damaged('This backup was made by a newer version of the app');
    movePaths(db, from, sourcesDir);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw damaged(`The database of this backup cannot be read: ${(err as Error).message}`);
  } finally {
    db.close();
  }
}

/** Makes everything ready in <data>/.restoring and marks it READY. Nothing of the data is touched. */
export async function prepareRestore(dataDir: string, root: string, id: string, manifest: Manifest): Promise<void> {
  const ready = join(dataDir, RESTORE_FOLDER);
  await rm(ready, { recursive: true, force: true });
  try {
    await mkdir(join(ready, SOURCES_FOLDER), { recursive: true });
    await copyFile(join(root, id, DATABASE_FILE), join(ready, DATABASE_FILE));
    checkDatabase(join(ready, DATABASE_FILE), manifest.sourcesDir, join(dataDir, SOURCES_FOLDER));
    for (const o of manifest.originals) {
      const target = join(ready, SOURCES_FOLDER, inside(o.path));
      await mkdir(dirname(target), { recursive: true });
      // a clone where the disk can (APFS): no time, no room
      await copyFile(join(root, ORIGINALS_FOLDER, originalFile(o.hash, o.path)), target, constants.COPYFILE_FICLONE);
      if ((await stat(target)).size !== o.bytes) throw damaged(`The imported file ${o.path} of this backup is not whole`);
    }
    await writeFile(join(ready, `${READY}.part`), id);
    await rename(join(ready, `${READY}.part`), join(ready, READY));
  } catch (err) {
    await rm(ready, { recursive: true, force: true });
    throw err;
  }
}

/**
 * Moves what is ready in place of the data, with the database closed (SqliteStorageAdapter.replaceDatabase). What it
 * replaces stays in <data>/.restoring/replaced until the folder is removed. Fails without changing anything when the
 * moves cannot begin; puts back what was there when one fails half way.
 */
export function swapRestored(dataDir: string): void {
  const ready = join(dataDir, RESTORE_FOLDER);
  if (!existsSync(join(ready, READY))) throw new Error('Nothing is ready to be restored');
  finishMoves(dataDir);
}

function finishMoves(dataDir: string) {
  const ready = join(dataDir, RESTORE_FOLDER);
  const replaced = join(ready, REPLACED);
  mkdirSync(replaced, { recursive: true });
  const movedAway: string[] = [];
  const movedIn: string[] = [];
  try {
    for (const name of MOVED) {
      if (!existsSync(join(ready, name))) continue; // moved in already (a restore cut short and finished now)
      const goes = name === DATABASE_FILE ? DATABASE_NAMES : [name];
      for (const old of goes) {
        if (!existsSync(join(dataDir, old)) || existsSync(join(replaced, old))) continue;
        renameSync(join(dataDir, old), join(replaced, old));
        movedAway.push(old);
      }
      renameSync(join(ready, name), join(dataDir, name));
      movedIn.push(name);
    }
  } catch (err) {
    for (const name of movedIn.reverse()) renameSync(join(dataDir, name), join(ready, name));
    for (const name of movedAway.reverse()) renameSync(join(replaced, name), join(dataDir, name));
    throw err;
  }
  unlinkSync(join(ready, READY));
}

/** At the start, before the database is opened: finishes a restore that was READY, drops one that was not. */
export function finishInterruptedRestore(dataDir: string): void {
  const ready = join(dataDir, RESTORE_FOLDER);
  if (!existsSync(ready)) return;
  if (existsSync(join(ready, READY))) finishMoves(dataDir);
  rmSync(ready, { recursive: true, force: true });
}
