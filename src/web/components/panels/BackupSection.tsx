// 备份, a section of the settings: the backups with their
// days and sizes, where they are, 立即备份, and 恢复到这一天 for a chosen one after a question. Before a restore the open
// document is saved; after it the window starts again on the restored data, with nothing of the old one saved over it.
import { useCallback, useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { BackupsResponse } from '../../../shared/api';
import { APP_TITLE, BACKUP_FOLDER, type BackupInfo } from '../../../shared/safety';
import { api } from '../../api/client';
import { useIngestActivity } from '../../store/ingestActivity';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { describeError } from '../../utils/errorText';
import { onMac } from '../../utils/platform';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Notice, PlainButton, PrimaryButton, Tag } from './controls';

const DAY_MS = 24 * 60 * 60 * 1000;
const two = (n: number) => String(n).padStart(2, '0');
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** 今天 09:30, 昨天 09:30, 12月18日周五 09:30, 2025年12月18日周四 09:30. */
export function backupTime(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`;
  const days = Math.round((midnight(now) - midnight(at)) / DAY_MS);
  if (days === 0) return `今天 ${time}`;
  if (days === 1) return `昨天 ${time}`;
  const date = new Intl.DateTimeFormat('zh-CN', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(at);
  return `${date} ${time}`;
}

/** 820 KB, 3.2 MB, 85 MB, 1.4 GB. */
export function sizeText(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (mb < 10) return `${mb.toFixed(1)} MB`;
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

/** Why a backup failed, in words, for the codes a full or locked disk gives; else the
 * system's own words, short. */
const CAUSES: Record<string, string> = {
  ENOSPC: '磁盘空间不够',
  EDQUOT: 'iCloud 或磁盘空间不够',
  EACCES: '没有权限写进备份文件夹',
  EPERM: '没有权限写进备份文件夹',
  EROFS: '备份文件夹不能写入',
  ENOENT: '找不到备份文件夹或要备份的文件',
};
const CAUSE_MAX = 60;
function causeText({ code, message }: NonNullable<BackupsResponse['failed']>): string {
  if (code && CAUSES[code]) return CAUSES[code];
  return message.length > CAUSE_MAX ? `${message.slice(0, CAUSE_MAX)}…` : message;
}

function whereText(place: BackupsResponse['place']): string {
  if (place.where === 'icloud') return `备份在 iCloud 云盘的「${BACKUP_FOLDER}」文件夹里`;
  if (place.fallback === 'no-icloud') return 'iCloud 云盘没有打开，备份存在这台 Mac 上';
  if (place.fallback === 'icloud-failed') return '存不进 iCloud 云盘，备份存在这台 Mac 上';
  return onMac() ? '备份存在这台 Mac 上' : '备份存在这台电脑上';
}

const reload = () => window.location.reload();

export interface BackupSectionProps {
  /** After a restore: the window starts again (default: reload). */
  onRestored?: () => void;
  /** How often to look again while a backup is being made. */
  pollMs?: number;
}

export function BackupSection({ onRestored = reload, pollMs = 1500 }: BackupSectionProps) {
  const [data, setData] = useState<BackupsResponse | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [doing, setDoing] = useState<'backing-up' | 'restoring' | null>(null);
  const [asking, setAsking] = useState<BackupInfo | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const taking = useIngestActivity((s) => Object.keys(s.running).length > 0);

  const read = useCallback(async () => {
    try {
      const next = await api.getBackups();
      setData(next);
      setReadError(null);
      return next;
    } catch (e) {
      setReadError(`读不到备份：${describeError(e)}`);
      return null;
    }
  }, []);

  useEffect(() => {
    void read();
  }, [read]);

  // while one is being made (the one of the day, or 立即备份 in another window), look again now and then
  useEffect(() => {
    if (!data?.busy || doing) return;
    const timer = setTimeout(() => void read(), pollMs);
    return () => clearTimeout(timer);
  }, [data, doing, pollMs, read]);

  const backUpNow = async () => {
    setDoing('backing-up');
    setActionError(null);
    let problem: string | null = null;
    try {
      await api.backUpNow();
    } catch (e) {
      problem = `没有备份：${describeError(e)}`;
    }
    const next = await read();
    // a backup that failed is told once, by what the server keeps of it; here only what kept one from starting
    setActionError(problem && !next?.failed ? problem : null);
    setDoing(null);
  };

  const restore = async (backup: BackupInfo) => {
    setDoing('restoring');
    setActionError(null);
    try {
      await useWorkspaceStore.getState().flushSave();
      await api.restoreBackup(backup.id);
    } catch (e) {
      setActionError(`没有恢复：${describeError(e)}`);
      setDoing(null);
      void read();
      return;
    }
    // the open document belongs to the data that was replaced: nothing of it may be saved as the window goes
    useWorkspaceStore.getState().reset();
    onRestored();
  };

  const busy = doing !== null || Boolean(data?.busy);
  const backups = data?.backups ?? [];
  const picked = backups.find((b) => b.id === chosen) ?? null;
  // today's backup is tried again within the hour (src/server/backup/schedule.ts) while there is none of today
  const noneToday = !backups.some((b) => midnight(new Date(b.createdAt)) === midnight(new Date()));

  return (
    <section aria-labelledby="backup-title" style={{ marginTop: 28 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <h3 id="backup-title" className="sk-text-tag" style={{ margin: 0, flex: 1, color: 'var(--sk-ink2)' }}>
          备份
        </h3>
        <PlainButton disabled={busy || !data} title="现在就备份一次（每天会自动备份一次）" onClick={() => void backUpNow()}>
          立即备份
        </PlainButton>
      </div>

      {data ? (
        <p className="sk-text-caption" title={data.place.dir} style={{ margin: '0 0 10px', color: 'var(--sk-ink2)', display: 'flex', alignItems: 'center', gap: 6 }}>
          {busy ? <LoaderCircle size={14} className="mx-spin" aria-hidden style={{ flex: 'none' }} /> : null}
          <span>
            {doing === 'restoring'
              ? '正在恢复…'
              : busy
                ? '正在备份…'
                : backups.length
                  ? `${whereText(data.place)} · 共 ${sizeText(data.totalBytes)}`
                  : whereText(data.place)}
          </span>
        </p>
      ) : null}

      {readError ? <Notice tone="error" style={{ marginBottom: 10 }}>{readError}</Notice> : null}
      {data?.failed ? (
        <Notice tone="warning" style={{ marginBottom: 10 }}>
          <span title={data.failed.message}>
            {noneToday
              ? `今天的备份没有成功（${causeText(data.failed)}），过一会儿会自动再试。`
              : `上次备份没有成功（${causeText(data.failed)}）。`}
          </span>
        </Notice>
      ) : null}
      {actionError ? <Notice tone="error" style={{ marginBottom: 10 }}>{actionError}</Notice> : null}

      {data && backups.length === 0 && !data.busy ? (
        <p className="sk-text-caption" style={{ margin: '0 0 10px', color: 'var(--sk-ink3)' }}>
          {`还没有备份。${APP_TITLE} 每天会自动备份一次。`}
        </p>
      ) : null}

      {backups.length ? (
        <div
          role="radiogroup"
          aria-label="选一份备份"
          style={{
            display: 'flex',
            flexDirection: 'column',
            maxHeight: 232,
            overflowY: 'auto',
            border: '0.5px solid var(--sk-border)',
            borderRadius: 'var(--sk-radius-input)',
            padding: 4,
            marginBottom: 12,
          }}
        >
          {backups.map((b) => {
            const on = b.id === chosen;
            return (
              <label
                key={b.id}
                className="sk-text-caption"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  minHeight: 36,
                  padding: '0 10px',
                  borderRadius: 'var(--sk-radius-list-icon)',
                  background: on ? 'var(--sk-blue-surface)' : 'transparent', // as a chosen row of the sidebar
                  cursor: busy ? 'default' : 'pointer',
                }}
              >
                <input
                  type="radio"
                  name="backup"
                  value={b.id}
                  checked={on}
                  disabled={busy}
                  onChange={() => setChosen(b.id)}
                  style={{ margin: 0, accentColor: 'var(--sk-primary-solid)' }}
                />
                <span style={{ color: 'var(--sk-ink)', whiteSpace: 'nowrap' }}>{backupTime(b.createdAt)}</span>
                {b.reason === 'before-restore' ? (
                  <Tag family="orange" title="恢复备份之前自动做的一份">
                    恢复前
                  </Tag>
                ) : null}
                <span style={{ flex: 1 }} />
                <span style={{ color: 'var(--sk-ink3)', whiteSpace: 'nowrap' }}>{`${b.documents} 份文档 · ${sizeText(b.bytes)}`}</span>
              </label>
            );
          })}
        </div>
      ) : null}

      {backups.length ? (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <PrimaryButton disabled={!picked || busy || taking} onClick={() => picked && setAsking(picked)}>
            <span title={taking ? '正在拆解论文，等拆解完成再恢复' : picked ? undefined : '先选一份备份'}>
              恢复到这一天
            </span>
          </PrimaryButton>
        </div>
      ) : null}

      {asking ? (
        <ConfirmDialog
          title={`恢复到「${backupTime(asking.createdAt)}」的备份？`}
          message="现在的文档、卡片、批注和词典会换成那时的样子。恢复前会先把现在的样子再备份一次，恢复错了可以从那份备份回去。"
          confirmLabel="恢复"
          danger
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            const backup = asking;
            setAsking(null);
            void restore(backup);
          }}
        />
      ) : null}
    </section>
  );
}
