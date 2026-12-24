// Data safety on a timer, while the server runs: today's backup when there is none yet, and the trash cleared of what
// has waited its time. Shortly after the start (not at once: the app opens first), then every hour, so an app left
// open for days still makes one a day.
import type { StorageAdapter } from '../../shared/adapters';
import { trashServiceFor } from '../library/trash';
import type { BackupService } from './backupService';

export const FIRST_RUN_MS = 15_000;
export const EVERY_MS = 60 * 60 * 1000;

export function scheduleSafety(backups: BackupService, storage: StorageAdapter, log: (message: string, err: unknown) => void): () => void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await trashServiceFor(storage).purgeExpired().catch((err) => log('emptying the trash of old items failed', err));
      await backups.daily().catch((err) => log('the daily backup failed', err));
    } finally {
      running = false;
    }
  };
  const first = setTimeout(run, FIRST_RUN_MS);
  const every = setInterval(run, EVERY_MS);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
