// Storage factory used by src/server/main.ts (route A: local SQLite under dataDir). Owned by W1.
import { join } from 'node:path';
import { DATABASE_FILE } from '../backup/place';
import { openOldData } from './openOldData';
import { SqliteStorageAdapter } from './sqliteStorage';

export { SqliteStorageAdapter, safeSegment } from './sqliteStorage';

/** <dataDir>/maxresearch.db, originals under <dataDir>/sources (see ServerDeps.dataDir). A folder from MaxResearch is taken over first. */
export function createStorage(dataDir: string): SqliteStorageAdapter {
  openOldData(dataDir);
  return new SqliteStorageAdapter({ filename: join(dataDir, DATABASE_FILE), sourcesDir: join(dataDir, 'sources') });
}
