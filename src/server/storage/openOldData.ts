// Run before the database is opened. A folder from before the rename has maxpaper.db: it becomes maxresearch.db
// (with its -wal and -shm), where it is. A folder copied from MaxPaper (copyOldDataFolder) has its papers' paths
// pointed into it, once.
import Database from 'better-sqlite3';
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DATABASE_FILE } from '../backup/place';
import { movePaths } from './movedPaths';
import { MOVED_FROM_FILE, OLD_DATABASE_FILE } from './oldFolder';

export function openOldData(dataDir: string): void {
  if (!existsSync(join(dataDir, DATABASE_FILE)) && existsSync(join(dataDir, OLD_DATABASE_FILE))) {
    for (const end of ['-wal', '-shm', '']) {
      const old = join(dataDir, OLD_DATABASE_FILE + end);
      if (existsSync(old)) renameSync(old, join(dataDir, DATABASE_FILE + end));
    }
  }
  const marker = join(dataDir, MOVED_FROM_FILE);
  if (!existsSync(marker) || !existsSync(join(dataDir, DATABASE_FILE))) return;
  const { from } = JSON.parse(readFileSync(marker, 'utf8')) as { from: string };
  const db = new Database(join(dataDir, DATABASE_FILE), { fileMustExist: true });
  try {
    movePaths(db, join(from, 'sources'), join(dataDir, 'sources'));
  } finally {
    db.close();
  }
  rmSync(marker);
}
