// The backups' API, and the guard that keeps the data still while a backup is restored. Contract: src/shared/api.ts.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createBackupService, type BackupService } from '../../src/server/backup/backupService';
import { buildServer } from '../../src/server/index';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { apiPaths, type BackupsResponse, type CreateBackupResponse, type RestoreBackupResponse } from '../../src/shared/api';
import { InMemoryStorageAdapter } from '../helpers';

const apps: FastifyInstance[] = [];
const dirs: string[] = [];
const stores: SqliteStorageAdapter[] = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A server on a data folder of its own, with backups in a scratch folder. `slowSave`: saves take that long. */
function server(slowSave = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'maxresearch-backup-routes-'));
  dirs.push(dir);
  const dataDir = join(dir, 'data');
  class Storage extends SqliteStorageAdapter {
    override async saveWorkspaceSnapshot(...args: Parameters<SqliteStorageAdapter['saveWorkspaceSnapshot']>) {
      await new Promise((r) => setTimeout(r, slowSave));
      return super.saveWorkspaceSnapshot(...args);
    }
  }
  const storage = new Storage({ filename: join(dataDir, 'maxresearch.db'), sourcesDir: join(dataDir, 'sources') });
  stores.push(storage);
  const backups = createBackupService({ dataDir, storage, place: async () => ({ where: 'local', dir: join(dir, 'backups') }) });
  const app = buildServer({ storage, dataDir, backups });
  apps.push(app);
  return { app, storage, backups, dir };
}

describe('the backups API', () => {
  it('makes a backup now, lists it, and restores it', async () => {
    const { app, storage } = server();
    const ws = await storage.createWorkspace({ title: '第一讲' });

    const made = await app.inject({ method: 'POST', url: apiPaths.backups() });
    expect(made.statusCode).toBe(201);
    const { backup } = made.json() as CreateBackupResponse;
    expect(backup).toMatchObject({ reason: 'manual', documents: 1 });

    const list = (await app.inject({ method: 'GET', url: apiPaths.backups() })).json() as BackupsResponse;
    expect(list.backups.map((b) => b.id)).toEqual([backup.id]);
    expect(list.place.where).toBe('local');
    expect(list.busy).toBe(false);

    await storage.updateWorkspace(ws.id, { title: '后来' });
    const restored = await app.inject({ method: 'POST', url: apiPaths.backupRestore(backup.id) });
    expect(restored.statusCode).toBe(200);
    expect((restored.json() as RestoreBackupResponse).safety.reason).toBe('before-restore');
    expect((await app.inject({ method: 'GET', url: apiPaths.workspaces() })).json()).toMatchObject({ workspaces: [{ title: '第一讲' }] });
  });

  it('answers 404 for a backup that does not exist', async () => {
    const { app } = server();
    const res = await app.inject({ method: 'POST', url: apiPaths.backupRestore('2020-01-01 00.00.00') });
    expect(res.statusCode).toBe(404);
  });

  it('refuses to restore while something that changes the data is under way', async () => {
    const { app, storage } = server(150);
    const ws = await storage.createWorkspace({ title: '第一讲' });
    const { backup } = (await app.inject({ method: 'POST', url: apiPaths.backups() })).json() as CreateBackupResponse;
    const snapshot = (await storage.getWorkspaceSnapshot(ws.id))!;
    const saving = app.inject({ method: 'PUT', url: apiPaths.snapshot(ws.id), payload: snapshot });
    await new Promise((r) => setTimeout(r, 30));
    const res = await app.inject({ method: 'POST', url: apiPaths.backupRestore(backup.id) });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'BUSY' } });
    expect((await saving).statusCode).toBe(200);
    // and once it is done, it can
    expect((await app.inject({ method: 'POST', url: apiPaths.backupRestore(backup.id) })).statusCode).toBe(200);
  });

  it('answers 501 where backups are not set up', async () => {
    const app = buildServer({ storage: new InMemoryStorageAdapter() });
    apps.push(app);
    expect((await app.inject({ method: 'GET', url: apiPaths.backups() })).statusCode).toBe(501);
  });
});

describe('while a backup is restored', () => {
  it('changes are refused with 503 RESTORING; reading goes on', async () => {
    const storage = new InMemoryStorageAdapter();
    const ws = await storage.createWorkspace({ title: '第一讲' });
    const restoring = { restoring: true, writing: 0 } as unknown as BackupService;
    const app = buildServer({ storage, backups: restoring });
    apps.push(app);
    const put = await app.inject({ method: 'PATCH', url: apiPaths.workspace(ws.id), payload: { title: '新' } });
    expect(put.statusCode).toBe(503);
    expect(put.json()).toMatchObject({ error: { code: 'RESTORING' } });
    expect((await app.inject({ method: 'GET', url: apiPaths.workspaces() })).statusCode).toBe(200);
    expect((await storage.listWorkspaces())[0].title).toBe('第一讲');
  });

  it('counts the requests that change data while they run, and forgets them when they are answered', async () => {
    const storage = new InMemoryStorageAdapter();
    const ws = await storage.createWorkspace({ title: '第一讲' });
    const backups = { restoring: false, writing: 0 } as unknown as BackupService;
    const app = buildServer({ storage, backups });
    apps.push(app);
    await app.inject({ method: 'PATCH', url: apiPaths.workspace(ws.id), payload: { title: '新' } });
    await app.inject({ method: 'PATCH', url: apiPaths.workspace('ws_nope'), payload: { title: '新' } }); // 404
    await app.inject({ method: 'GET', url: apiPaths.workspaces() });
    expect(backups.writing).toBe(0);
  });
});
