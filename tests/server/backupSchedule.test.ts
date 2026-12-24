// The timer of data safety: shortly after the start, then every hour, today's backup when there is none yet and the
// trash cleared of what has waited its time, so that an app left open for days still makes one a day.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVERY_MS, FIRST_RUN_MS, scheduleSafety } from '../../src/server/backup/schedule';
import type { BackupService } from '../../src/server/backup/backupService';
import { InMemoryStorageAdapter } from '../helpers/inMemoryStorage';

function fakeBackups(daily: () => Promise<unknown> = async () => null) {
  return { daily: vi.fn(daily) } as unknown as BackupService & { daily: ReturnType<typeof vi.fn> };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('the safety timer', () => {
  it('waits a little after the start, then runs every hour, for as long as the app is open', async () => {
    const backups = fakeBackups();
    const stop = scheduleSafety(backups, new InMemoryStorageAdapter(), () => {});
    await vi.advanceTimersByTimeAsync(FIRST_RUN_MS - 1);
    expect(backups.daily).not.toHaveBeenCalled(); // the app opens first
    await vi.advanceTimersByTimeAsync(1);
    expect(backups.daily).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3 * 24 * EVERY_MS); // three days open
    expect(backups.daily.mock.calls.length).toBeGreaterThanOrEqual(72);
    stop();
    const calls = backups.daily.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2 * EVERY_MS);
    expect(backups.daily).toHaveBeenCalledTimes(calls);
  });

  it('clears the trash of what has waited 30 days', async () => {
    const storage = new InMemoryStorageAdapter();
    const old = new Date(Date.now() - 31 * 24 * EVERY_MS).toISOString();
    await storage.addToTrash({
      id: 'trash_1',
      kind: 'document',
      name: '旧笔记',
      deletedAt: old,
      place: { parentId: null, index: 0, path: [] },
      node: { kind: 'document', id: 'ws_1' },
      workspaceIds: [],
    });
    const stop = scheduleSafety(fakeBackups(), storage, () => {});
    await vi.advanceTimersByTimeAsync(FIRST_RUN_MS);
    expect(await storage.listTrash()).toEqual([]);
    stop();
  });

  it('goes on after a backup that failed, and says so', async () => {
    const log = vi.fn();
    const backups = fakeBackups(async () => {
      throw new Error('disk full');
    });
    const stop = scheduleSafety(backups, new InMemoryStorageAdapter(), log);
    await vi.advanceTimersByTimeAsync(FIRST_RUN_MS + EVERY_MS);
    expect(backups.daily).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith('the daily backup failed', expect.objectContaining({ message: 'disk full' }));
    stop();
  });

  it('does not start a second run while one is still going', async () => {
    let finish!: () => void;
    const backups = fakeBackups(() => new Promise<null>((done) => (finish = () => done(null))));
    const stop = scheduleSafety(backups, new InMemoryStorageAdapter(), () => {});
    await vi.advanceTimersByTimeAsync(FIRST_RUN_MS + 2 * EVERY_MS);
    expect(backups.daily).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    expect(backups.daily).toHaveBeenCalledTimes(2);
    stop();
  });
});
