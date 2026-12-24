// 备份 in the settings: the backups with their dates and sizes, where they are, 立即备份, and 恢复到这一天 after a
// question. Only the HTTP client is replaced.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../src/web/api/client', () => ({
  ApiClientError: class extends Error {
    constructor(readonly status: number, readonly code: string, message: string) {
      super(message);
    }
  },
  api: {
    getBackups: vi.fn(),
    backUpNow: vi.fn(),
    restoreBackup: vi.fn(),
  },
}));

import { api, ApiClientError } from '../../src/web/api/client';
import { BackupSection } from '../../src/web/components/panels/BackupSection';
import { useIngestActivity } from '../../src/web/store/ingestActivity';
import { useWorkspaceStore } from '../../src/web/store/workspaceStore';
import type { BackupsResponse } from '../../src/shared/api';
import { APP_TITLE, type BackupInfo } from '../../src/shared/safety';

/** A backup made at a local time `YYYY-MM-DD HH:MM`. */
function backup(local: string, extra: Partial<BackupInfo> = {}): BackupInfo {
  const [day, time] = local.split(' ');
  const [y, m, d] = day.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  const id = `${day} ${time.replace(':', '.')}.00`;
  return { id, createdAt: new Date(y, m - 1, d, h, min).toISOString(), reason: 'daily', documents: 12, cards: 340, bytes: 85 * 1024 * 1024, ...extra };
}

const ICLOUD = { where: 'icloud' as const, dir: '/Users/x/Library/Mobile Documents/com~apple~CloudDocs/MaxResearch-备份/Mac' };
function answer(backups: BackupInfo[], more: Partial<BackupsResponse> = {}): BackupsResponse {
  return { place: ICLOUD, backups, busy: false, failed: null, totalBytes: 120 * 1024 * 1024, ...more };
}

const section = () => screen.getByRole('region', { name: '备份' });
const choices = () => within(section()).getAllByRole('radio');
const restoreButton = () => within(section()).getByRole('button', { name: '恢复到这一天' });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 20, 12, 0));
  useWorkspaceStore.getState().reset();
});
afterEach(() => {
  vi.useRealTimers();
  useIngestActivity.setState({ running: {} });
});

describe('the list', () => {
  it('shows the backups, newest first, with their days, what they hold and their sizes, and where they are', async () => {
    vi.mocked(api.getBackups).mockResolvedValue(
      answer([backup('2026-12-20 09:30'), backup('2026-12-19 10:02', { bytes: 3.2 * 1024 * 1024 }), backup('2026-12-15 08:00', { reason: 'before-restore', documents: 11 })]),
    );
    render(<BackupSection />);
    await waitFor(() => expect(choices()).toHaveLength(3));
    const rows = choices().map((r) => r.closest('label')!.textContent);
    expect(rows[0]).toContain('今天 09:30');
    expect(rows[0]).toContain('12 份文档');
    expect(rows[0]).toContain('85 MB');
    expect(rows[1]).toContain('昨天 10:02');
    expect(rows[1]).toContain('3.2 MB');
    expect(rows[2]).toContain('12月15日');
    expect(rows[2]).toContain('恢复前');
    expect(section()).toHaveTextContent('iCloud 云盘');
    expect(section()).toHaveTextContent('120 MB');
  });

  it('says when the backups are on this Mac because iCloud Drive is not there', async () => {
    vi.mocked(api.getBackups).mockResolvedValue(answer([backup('2026-12-20 09:30')], { place: { where: 'local', dir: '/data/MaxResearch-备份', fallback: 'no-icloud' } }));
    render(<BackupSection />);
    expect(await within(section()).findByText(/iCloud 云盘没有打开/)).toBeInTheDocument();
    expect(section()).toHaveTextContent('这台 Mac');
  });

  it('has a word for when there is none yet', async () => {
    vi.mocked(api.getBackups).mockResolvedValue(answer([], { totalBytes: 0 }));
    render(<BackupSection />);
    expect(await within(section()).findByText(/还没有备份/)).toHaveTextContent(`${APP_TITLE} 每天会自动备份一次`);
    expect(within(section()).queryByRole('button', { name: '恢复到这一天' })).not.toBeInTheDocument();
  });

  it('says when today’s backup failed, why in plain words, and that it will be tried again', async () => {
    const message = "ENOSPC: no space left on device, copyfile '/Users/x/Library/Application Support/MaxResearch/sources/ws_1/src_1.pdf'";
    vi.mocked(api.getBackups).mockResolvedValue(answer([backup('2026-12-19 10:02')], { failed: { at: new Date(2026, 11, 20, 9).toISOString(), message, code: 'ENOSPC' } }));
    render(<BackupSection />);
    const notice = await within(section()).findByText(/今天的备份没有成功/);
    expect(notice).toHaveTextContent('磁盘空间不够');
    expect(notice).toHaveTextContent('再试');
    expect(notice).not.toHaveTextContent('ENOSPC');
    expect(notice.closest('[title]')).toHaveAttribute('title', message);
  });

  it('promises no new try when there is a backup of today already', async () => {
    vi.mocked(api.getBackups).mockResolvedValue(
      answer([backup('2026-12-20 09:30')], { failed: { at: new Date(2026, 11, 20, 11).toISOString(), message: 'EACCES: permission denied', code: 'EACCES' } }),
    );
    render(<BackupSection />);
    const notice = await within(section()).findByText(/上次备份没有成功/);
    expect(notice).toHaveTextContent('没有权限');
    expect(notice).not.toHaveTextContent('再试');
  });

  it('says so when it cannot read them', async () => {
    vi.mocked(api.getBackups).mockRejectedValue(new Error('offline'));
    render(<BackupSection />);
    expect(await within(section()).findByText(/读不到备份/)).toBeInTheDocument();
  });
});

describe('立即备份', () => {
  it('says once, not twice, when it fails', async () => {
    const failed = { at: new Date(2026, 11, 20, 12).toISOString(), message: 'EACCES: permission denied, mkdir', code: 'EACCES' };
    vi.mocked(api.getBackups).mockResolvedValueOnce(answer([backup('2026-12-19 10:02')])).mockResolvedValue(answer([backup('2026-12-19 10:02')], { failed }));
    vi.mocked(api.backUpNow).mockRejectedValue(new ApiClientError(500, 'INTERNAL', failed.message));
    const user = userEvent.setup();
    render(<BackupSection />);
    await waitFor(() => expect(choices()).toHaveLength(1));
    await user.click(within(section()).getByRole('button', { name: '立即备份' }));
    expect(await within(section()).findByText(/备份没有成功/)).toBeInTheDocument();
    expect(within(section()).queryAllByText(/没有权限/)).toHaveLength(1);
  });

  it('says why when it cannot start', async () => {
    vi.mocked(api.getBackups).mockResolvedValue(answer([backup('2026-12-19 10:02')]));
    vi.mocked(api.backUpNow).mockRejectedValue(new ApiClientError(409, 'BUSY', 'A backup or a restore is under way'));
    const user = userEvent.setup();
    render(<BackupSection />);
    await waitFor(() => expect(choices()).toHaveLength(1));
    await user.click(within(section()).getByRole('button', { name: '立即备份' }));
    expect(await within(section()).findByText(/没有备份：正在备份或恢复/)).toBeInTheDocument();
  });

  it('makes one now and shows it first', async () => {
    const made = backup('2026-12-20 12:00', { reason: 'manual' });
    vi.mocked(api.getBackups).mockResolvedValueOnce(answer([backup('2026-12-20 09:30')])).mockResolvedValue(answer([made, backup('2026-12-20 09:30')]));
    vi.mocked(api.backUpNow).mockResolvedValue({ backup: made });
    const user = userEvent.setup();
    render(<BackupSection />);
    await waitFor(() => expect(choices()).toHaveLength(1));
    await user.click(within(section()).getByRole('button', { name: '立即备份' }));
    expect(api.backUpNow).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(choices()).toHaveLength(2));
    expect(choices()[0].closest('label')).toHaveTextContent('今天 12:00');
  });

  it('waits while one is being made, and shows it', async () => {
    vi.mocked(api.getBackups).mockResolvedValueOnce(answer([], { busy: true })).mockResolvedValue(answer([backup('2026-12-20 12:00')]));
    render(<BackupSection pollMs={20} />);
    expect(await within(section()).findByText(/正在备份/)).toBeInTheDocument();
    expect(within(section()).getByRole('button', { name: '立即备份' })).toBeDisabled();
    await waitFor(() => expect(choices()).toHaveLength(1));
    expect(within(section()).getByRole('button', { name: '立即备份' })).toBeEnabled();
  });
});

describe('恢复到这一天', () => {
  async function ready() {
    vi.mocked(api.getBackups).mockResolvedValue(answer([backup('2026-12-20 09:30'), backup('2026-12-19 10:02')]));
    const onRestored = vi.fn();
    const user = userEvent.setup();
    render(<BackupSection onRestored={onRestored} />);
    await waitFor(() => expect(choices()).toHaveLength(2));
    return { user, onRestored };
  }

  it('is for a backup one has chosen, and asks first; no means nothing happens', async () => {
    const { user, onRestored } = await ready();
    expect(restoreButton()).toBeDisabled();
    await user.click(choices()[1]);
    expect(restoreButton()).toBeEnabled();
    await user.click(restoreButton());
    const question = screen.getByRole('alertdialog');
    expect(question).toHaveTextContent('昨天 10:02');
    expect(question).toHaveTextContent('再备份一次');
    await user.click(within(question).getByRole('button', { name: '取消' }));
    expect(api.restoreBackup).not.toHaveBeenCalled();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('saves what is open first, restores, and then the window starts again on the restored data', async () => {
    const { user, onRestored } = await ready();
    const flush = vi.spyOn(useWorkspaceStore.getState(), 'flushSave').mockResolvedValue();
    const reset = vi.spyOn(useWorkspaceStore.getState(), 'reset');
    vi.mocked(api.restoreBackup).mockResolvedValue({ restored: backup('2026-12-19 10:02'), safety: backup('2026-12-20 12:00', { reason: 'before-restore' }) });
    await user.click(choices()[1]);
    await user.click(restoreButton());
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '恢复' }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(api.restoreBackup).toHaveBeenCalledWith('2026-12-19 10.02.00');
    expect(flush.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.restoreBackup).mock.invocationCallOrder[0]);
    // nothing of the old document is saved over the restored one as the window goes
    expect(reset).toHaveBeenCalled();
    expect(reset.mock.invocationCallOrder[0]).toBeLessThan(onRestored.mock.invocationCallOrder[0]);
  });

  it('says what went wrong, and the window stays as it is', async () => {
    const { user, onRestored } = await ready();
    vi.mocked(api.restoreBackup).mockRejectedValue(new ApiClientError(409, 'BUSY', 'Something that changes the data is under way'));
    await user.click(choices()[0]);
    await user.click(restoreButton());
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '恢复' }));
    expect(await within(section()).findByText(/没有恢复/)).toBeInTheDocument();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('waits while a paper is being taken apart in this window', async () => {
    const { user } = await ready();
    let over = () => {};
    act(() => void (over = useIngestActivity.getState().begin('ws_1')));
    await user.click(choices()[0]);
    expect(restoreButton()).toBeDisabled();
    expect(within(restoreButton()).getByTitle(/等拆解完成/)).toBeInTheDocument();
    act(() => over());
    expect(restoreButton()).toBeEnabled();
  });
});
