// Where backups go: iCloud Drive (this Mac's own folder in 「MaxResearch-备份」) for the desktop app when it is there, a
// folder on this Mac otherwise. Tests stand a scratch folder in for iCloud Drive and never touch the real one.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ICLOUD_DRIVE, resolveBackupPlace } from '../../src/server/backup/place';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxresearch-place-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const icloud = () => {
  const drive = join(dir, 'iCloud Drive');
  mkdirSync(drive, { recursive: true });
  return drive;
};

describe('resolveBackupPlace', () => {
  it('uses MAXRESEARCH_BACKUP_DIR as it is when it is set', async () => {
    const place = await resolveBackupPlace({ dataDir: join(dir, 'data'), icloud: true, env: { MAXRESEARCH_BACKUP_DIR: join(dir, 'fixed') } });
    expect(place).toEqual({ where: 'local', dir: join(dir, 'fixed') });
  });

  it('goes to a folder in the data folder when iCloud Drive is not wanted', async () => {
    const place = await resolveBackupPlace({ dataDir: join(dir, 'data'), icloud: false, env: {} });
    expect(place).toEqual({ where: 'local', dir: join(dir, 'data', 'MaxResearch-备份') });
  });

  it("goes to this Mac's folder in 「MaxResearch-备份」 in iCloud Drive, kept from then on", async () => {
    const drive = icloud();
    const dataDir = join(dir, 'data');
    mkdirSync(dataDir);
    const place = await resolveBackupPlace({ dataDir, icloud: true, env: { MAXRESEARCH_ICLOUD_DIR: drive }, macName: () => 'Max 的 MacBook' });
    expect(place).toEqual({ where: 'icloud', dir: join(drive, 'MaxResearch-备份', 'Max 的 MacBook') });
    expect(existsSync(join(place.dir, '.owner'))).toBe(true);
    // renamed Mac: the same folder
    const again = await resolveBackupPlace({ dataDir, icloud: true, env: { MAXRESEARCH_ICLOUD_DIR: drive }, macName: () => '新名字' });
    expect(again.dir).toBe(place.dir);
  });

  it('gives two Macs of the same name a folder each', async () => {
    const drive = icloud();
    const env = { MAXRESEARCH_ICLOUD_DIR: drive };
    for (const d of ['one', 'two']) mkdirSync(join(dir, d));
    const one = await resolveBackupPlace({ dataDir: join(dir, 'one'), icloud: true, env, macName: () => 'MacBook Air' });
    const two = await resolveBackupPlace({ dataDir: join(dir, 'two'), icloud: true, env, macName: () => 'MacBook Air' });
    expect([one.dir, two.dir]).toEqual([join(drive, 'MaxResearch-备份', 'MacBook Air'), join(drive, 'MaxResearch-备份', 'MacBook Air 2')]);
    expect(readFileSync(join(one.dir, '.owner'), 'utf8')).not.toBe(readFileSync(join(two.dir, '.owner'), 'utf8'));
  });

  it('falls back to a folder on this Mac when iCloud Drive is not there, and says so', async () => {
    const place = await resolveBackupPlace({ dataDir: join(dir, 'data'), icloud: true, env: { MAXRESEARCH_ICLOUD_DIR: join(dir, 'no such drive') } });
    expect(place).toEqual({ where: 'local', dir: join(dir, 'data', 'MaxResearch-备份'), fallback: 'no-icloud' });
  });

  it('never uses the real iCloud Drive in a test', async () => {
    await expect(resolveBackupPlace({ dataDir: join(dir, 'data'), icloud: true, env: { VITEST: 'true' } })).rejects.toThrow(/iCloud/);
    expect(ICLOUD_DRIVE).toMatch(/Library\/Mobile Documents\/com~apple~CloudDocs$/);
  });
});
