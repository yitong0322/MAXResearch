// The app was called MaxPaper until 2026-12-20. Its data folder (~/Library/Application Support/MaxPaper) is copied
// once into the MaxResearch one, the first time MaxResearch opens; the old folder stays as it was, a backup of
// itself. Only files are copied here (desktop/main.ts calls this before the window exists, without the database
// driver); the server then gives the database its new name and points the papers' paths into the copy
// (openOldData, called by createStorage).
import { cpSync, existsSync, mkdirSync, readlinkSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { DATABASE_FILE } from '../backup/place';

export const OLD_APP_NAME = 'MaxPaper';
export const OLD_DATABASE_FILE = 'maxpaper.db';
/** Left in a copied folder until the server has pointed the paths into it: { "from": "<the old folder>" }. */
export const MOVED_FROM_FILE = 'moved-from.json';

/** Not copied: the old app's lock, its logs, a backup or restore it left half done, its local backups. */
const LEFT_BEHIND = /^(Singleton.*|logs|\.backup-work|\.restoring|MaxPaper-备份|maxpaper\.db-shm)$/;

/**
 * Copies `oldDir` into `newDir` when the old folder has a database and the new one has none yet. Returns whether it
 * copied. The copy is made beside `newDir` first, so a copy cut short leaves nothing half done in `newDir`.
 */
export function copyOldDataFolder(oldDir: string, newDir: string): boolean {
  if (!existsSync(join(oldDir, OLD_DATABASE_FILE))) return false;
  if (existsSync(join(newDir, DATABASE_FILE)) || existsSync(join(newDir, OLD_DATABASE_FILE))) return false;
  const copying = join(dirname(newDir), `.${basename(newDir)}-copying`);
  rmSync(copying, { recursive: true, force: true });
  cpSync(oldDir, copying, {
    recursive: true,
    filter: (src) => {
      const rel = relative(oldDir, src);
      return rel === '' || !LEFT_BEHIND.test(rel.split(sep)[0]);
    },
  });
  writeFileSync(join(copying, MOVED_FROM_FILE), JSON.stringify({ from: oldDir }));
  if (!existsSync(newDir)) {
    mkdirSync(dirname(newDir), { recursive: true });
    renameSync(copying, newDir);
  } else {
    cpSync(copying, newDir, { recursive: true, force: false });
    rmSync(copying, { recursive: true, force: true });
  }
  return true;
}

/** Whether the old app is open now (its single-instance lock points at a process that is running on this Mac). */
export function oldAppRunning(oldDir: string): boolean {
  let lock: string;
  try {
    lock = readlinkSync(join(oldDir, 'SingletonLock'));
  } catch {
    return false;
  }
  const at = lock.lastIndexOf('-');
  const pid = Number(lock.slice(at + 1));
  if (lock.slice(0, at) !== hostname() || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}
