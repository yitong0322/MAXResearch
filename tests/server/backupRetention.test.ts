// Which backups stay: the last 7 days one a day, the last 4 weeks one a week, all of today's, and the one made before a
// restore for a week. Days and weeks (Monday to Sunday) are this Mac's.
import { describe, expect, it } from 'vitest';
import { backupsToKeep } from '../../src/server/backup/retention';
import type { BackupReason } from '../../src/shared/safety';

/** A backup made at a local time `YYYY-MM-DD HH:MM`. */
const made = (local: string, reason: BackupReason = 'daily') => {
  const [day, time] = local.split(' ');
  const [y, m, d] = day.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return { id: local, createdAt: new Date(y, m - 1, d, h, min).toISOString(), reason };
};
const keep = (backups: ReturnType<typeof made>[], now: string) => [...backupsToKeep(backups, new Date(made(now).createdAt))].sort();

describe('backupsToKeep', () => {
  it('keeps one a day, the newest of the day, for the last 7 days', () => {
    // Sunday 20 December; one backup every day for two weeks, two on some days
    const backups = [];
    for (let d = 7; d <= 20; d++) backups.push(made(`2026-12-${String(d).padStart(2, '0')} 09:00`));
    backups.push(made('2026-12-18 21:00'), made('2026-12-16 08:00'));
    expect(keep(backups, '2026-12-20 23:00')).toEqual([
      '2026-12-13 09:00', // the newest of the week before: one a week
      '2026-12-14 09:00',
      '2026-12-15 09:00',
      '2026-12-16 09:00',
      '2026-12-17 09:00',
      '2026-12-18 21:00',
      '2026-12-19 09:00',
      '2026-12-20 09:00',
    ]);
  });

  it('keeps one a week, the newest of the week, for the last 4 weeks; older ones go', () => {
    const backups = [];
    for (let t = new Date(2026, 10, 1, 10); t <= new Date(2026, 11, 20, 10); t.setDate(t.getDate() + 1)) {
      backups.push(made(`2026-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')} 10:00`));
    }
    expect(keep(backups, '2026-12-20 12:00')).toEqual([
      '2026-11-29 10:00', // Sundays: the newest of their weeks
      '2026-12-06 10:00',
      '2026-12-13 10:00',
      '2026-12-14 10:00',
      '2026-12-15 10:00',
      '2026-12-16 10:00',
      '2026-12-17 10:00',
      '2026-12-18 10:00',
      '2026-12-19 10:00',
      '2026-12-20 10:00',
    ]);
  });

  it('counts the days and weeks that have backups, so a long pause keeps what there was', () => {
    const backups = [made('2026-06-01 10:00'), made('2026-06-02 10:00'), made('2026-06-03 10:00')];
    expect(keep(backups, '2026-12-20 12:00')).toEqual(['2026-06-01 10:00', '2026-06-02 10:00', '2026-06-03 10:00']);
    // and one made today keeps them too, as the latest days and weeks with backups
    expect(keep([...backups, made('2026-12-20 11:00')], '2026-12-20 12:00')).toHaveLength(4);
  });

  it('keeps all of today', () => {
    const backups = [made('2026-12-20 09:00'), made('2026-12-20 10:00', 'manual'), made('2026-12-20 11:00', 'manual')];
    expect(keep(backups, '2026-12-20 12:00')).toEqual(['2026-12-20 09:00', '2026-12-20 10:00', '2026-12-20 11:00']);
  });

  it('keeps the state from before a restore for a week, even when it is not the newest of its day', () => {
    const backups = [made('2026-12-15 10:00', 'before-restore'), made('2026-12-15 18:00'), made('2026-12-08 10:00', 'before-restore'), made('2026-12-08 18:00')];
    expect(keep(backups, '2026-12-20 12:00')).toEqual(['2026-12-08 18:00', '2026-12-15 10:00', '2026-12-15 18:00']);
  });

  it('never drops the newest backup', () => {
    expect(keep([made('2026-12-21 10:00')], '2026-12-20 12:00')).toEqual(['2026-12-21 10:00']); // a clock set back
  });
});
