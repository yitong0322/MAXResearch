// Which backups stay: the newest of each of the last 7 days
// that have backups, the newest of each of the last 4 weeks (Monday to Sunday) that have backups, everything made today,
// and the state from just before a restore for a week. Counting days that have backups, not days of the calendar,
// keeps a long pause (a summer without the app) from emptying the folder. Days and weeks are this Mac's.
import type { BackupReason } from '../../shared/safety';

export const KEEP_DAYS = 7;
export const KEEP_WEEKS = 4;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

interface Dated {
  id: string;
  createdAt: string;
  reason: BackupReason;
}

const dayOf = (t: Date) => `${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()}`;
/** The Monday that begins the week of `t`. */
function weekOf(t: Date): string {
  const monday = new Date(t.getFullYear(), t.getMonth(), t.getDate() - ((t.getDay() + 6) % 7));
  return dayOf(monday);
}

/** The newest backup of each of the first `count` periods (newest first) that have one. */
function newestPer(sorted: Dated[], period: (t: Date) => string, count: number): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const b of sorted) {
    const p = period(new Date(b.createdAt));
    if (seen.has(p)) continue;
    if (seen.size === count) break;
    seen.add(p);
    kept.push(b.id);
  }
  return kept;
}

export function backupsToKeep(backups: Dated[], now: Date): Set<string> {
  const sorted = [...backups].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const today = dayOf(now);
  return new Set([
    ...newestPer(sorted, dayOf, KEEP_DAYS),
    ...newestPer(sorted, weekOf, KEEP_WEEKS),
    ...sorted.filter((b) => dayOf(new Date(b.createdAt)) === today).map((b) => b.id),
    ...sorted.filter((b) => b.reason === 'before-restore' && now.getTime() - Date.parse(b.createdAt) < WEEK_MS).map((b) => b.id),
  ]);
}
