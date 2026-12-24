// A data folder that has moved (restored from a backup into another folder, or copied from MaxResearch to MaxResearch)
// still holds the paths of where it was: the original of each paper (storagePath) and the pictures of its figures
// (imagePath of the parsed paper). They are pointed at the same files below the new sources folder; a path from
// anywhere else is left alone.
import type Database from 'better-sqlite3';
import { join, sep } from 'node:path';

export function movePaths(db: Database.Database, from: string, sourcesDir: string): void {
  if (from === sourcesDir) return;
  const moved = <T>(path: T): T | string => (typeof path === 'string' && path.startsWith(from + sep) ? join(sourcesDir, path.slice(from.length + 1)) : path);
  const ids = db.prepare('SELECT id FROM sources').all() as { id: string }[];
  const read = db.prepare('SELECT data, parsed FROM sources WHERE id = ?');
  const update = db.prepare('UPDATE sources SET data = ?, parsed = ? WHERE id = ?');
  db.transaction(() => {
    for (const { id } of ids) {
      const row = read.get(id) as { data: string; parsed: string | null };
      const doc = JSON.parse(row.data) as { storagePath?: unknown };
      const parsed = row.parsed === null ? null : (JSON.parse(row.parsed) as { figures?: { imagePath?: unknown }[] });
      doc.storagePath = moved(doc.storagePath);
      for (const figure of parsed?.figures ?? []) figure.imagePath = moved(figure.imagePath);
      update.run(JSON.stringify(doc), parsed && JSON.stringify(parsed), id);
    }
  })();
}
