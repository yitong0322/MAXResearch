// Data safety: what is deleted waits in the trash for
// TRASH_DAYS days before it goes for good, and a backup of everything is made once a day.
import type { LibraryLayoutNode } from './types';

/** How long a deleted document or folder waits in the trash. */
export const TRASH_DAYS = 30;

export { APP_NAME, APP_TITLE, BACKUP_FOLDER } from './backupFolder';
const DAY_MS = 24 * 60 * 60 * 1000;

/** When something deleted at `deletedAt` leaves the trash by itself. */
export const purgeTime = (deletedAt: string): string => new Date(Date.parse(deletedAt) + TRASH_DAYS * DAY_MS).toISOString();

/** What the trash holds, as the sidebar shows it. */
export interface TrashItem {
  id: string;
  kind: 'document' | 'folder';
  /** The document's or folder's own id, which it has again when restored. */
  nodeId: string;
  name: string;
  /** The folders it was in, outermost first; empty: the top level. */
  from: string[];
  /** Documents that come back with it (a folder: all of them, at any depth). */
  documents: number;
  deletedAt: string;
  /** When it leaves the trash by itself. */
  purgeAt: string;
}

/** A trash item as the storage keeps it. */
export interface StoredTrashItem {
  id: string;
  kind: 'document' | 'folder';
  name: string;
  deletedAt: string;
  /** Where it was: its folder (null: the top level), its place among that folder's entries, the names of the folders. */
  place: { parentId: string | null; index: number; path: string[] };
  /** What it puts back into the arrangement: the document, or the folder with everything that was in it. */
  node: LibraryLayoutNode;
  /** The documents it holds. While it is in the trash they are left out of the list of documents. */
  workspaceIds: string[];
}

/** Why a backup was made: the one of the day, 立即备份, or the state just before a restore. */
export type BackupReason = 'daily' | 'manual' | 'before-restore';

export interface BackupInfo {
  /** Its folder's name, e.g. 2026-12-20 09.30.15. */
  id: string;
  createdAt: string;
  reason: BackupReason;
  documents: number;
  cards: number;
  /** All it holds: the database and the originals it needs (the originals are kept once for all backups). */
  bytes: number;
}

export interface BackupPlace {
  /** icloud: the 「MaxResearch-备份」 folder in iCloud Drive; local: a folder on this Mac. */
  where: 'icloud' | 'local';
  /** The folder itself, for the hover hint. */
  dir: string;
  /** Why the backups are on this Mac when iCloud Drive was wanted: it is not there, or it could not be written. */
  fallback?: 'no-icloud' | 'icloud-failed';
}
