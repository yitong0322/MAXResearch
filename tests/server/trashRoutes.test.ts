// The trash: deleted documents and folders wait there 30 days, come back to where they were with one click, and go
// for good when emptied or when their time is up. Contract: src/shared/api.ts.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../../src/server/index';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { apiPaths } from '../../src/shared/api';
import { createWorkspace, emptySnapshot } from '../../src/shared/factories';
import type { TrashItem } from '../../src/shared/safety';
import type { LibraryLayoutNode, LibraryNode } from '../../src/shared/types';
import { InMemoryStorageAdapter } from '../helpers';

const apps: FastifyInstance[] = [];
const dirs: string[] = [];
const stores: SqliteStorageAdapter[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const app of apps.splice(0)) await app.close();
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const at = (id: string, title: string) => emptySnapshot({ ...createWorkspace(title, id), updatedAt: '2026-01-01T00:00:00.000Z' });
const doc = (id: string): LibraryLayoutNode => ({ kind: 'document', id });
const folder = (id: string, name: string, children: LibraryLayoutNode[] = []): LibraryLayoutNode => ({ kind: 'folder', id, name, children });
const shape = (nodes: (LibraryNode | LibraryLayoutNode)[]): string =>
  nodes.map((n) => (n.kind === 'folder' ? `${n.id}[${shape(n.children)}]` : n.id)).join(',');

/** A server over memory storage with 第一讲 … 第四讲 arranged as given. */
async function server(layout: LibraryLayoutNode[]) {
  const storage = new InMemoryStorageAdapter([at('ws_a', '第一讲'), at('ws_b', '第二讲'), at('ws_c', '第三讲'), at('ws_d', '第四讲')]);
  const app = buildServer({ storage });
  apps.push(app);
  expect((await app.inject({ method: 'PUT', url: apiPaths.library(), payload: { layout } })).statusCode).toBe(200);
  return { app, storage };
}

async function library(app: FastifyInstance): Promise<string> {
  return shape(((await app.inject({ method: 'GET', url: apiPaths.library() })).json() as { library: LibraryNode[] }).library);
}
async function trash(app: FastifyInstance): Promise<TrashItem[]> {
  const res = await app.inject({ method: 'GET', url: apiPaths.trash() });
  expect(res.statusCode).toBe(200);
  return (res.json() as { items: TrashItem[] }).items;
}
const deleteDocument = (app: FastifyInstance, id: string) => app.inject({ method: 'DELETE', url: apiPaths.workspace(id) });
const deleteFolder = (app: FastifyInstance, id: string) => app.inject({ method: 'DELETE', url: apiPaths.libraryFolder(id) });
const restore = (app: FastifyInstance, id: string) => app.inject({ method: 'POST', url: apiPaths.trashRestore(id) });

const LAYOUT = [folder('fld_1', '机器学习', [doc('ws_a'), folder('fld_2', '作业', [doc('ws_b')]), doc('ws_c')]), doc('ws_d')];

describe('deleting puts things in the trash', () => {
  it('a document: out of the sidebar, into the trash with the folders it was in', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T09:00:00.000Z'));
    const { app } = await server(LAYOUT);
    expect((await deleteDocument(app, 'ws_b')).statusCode).toBe(204);
    expect(await library(app)).toBe('fld_1[ws_a,fld_2[],ws_c],ws_d');
    const [item, ...rest] = await trash(app);
    expect(rest).toEqual([]);
    expect(item).toEqual({
      id: expect.any(String),
      kind: 'document',
      nodeId: 'ws_b',
      name: '第二讲',
      from: ['机器学习', '作业'],
      documents: 1,
      deletedAt: '2026-12-20T09:00:00.000Z',
      purgeAt: '2027-01-19T09:00:00.000Z',
    });
  });

  it('a folder: one item that holds everything in it, at any depth', async () => {
    const { app, storage } = await server(LAYOUT);
    const res = await deleteFolder(app, 'fld_1');
    expect(res.statusCode).toBe(200);
    const body = res.json() as { library: LibraryNode[]; deletedWorkspaceIds: string[] };
    expect(body.deletedWorkspaceIds).toEqual(['ws_a', 'ws_b', 'ws_c']);
    expect(shape(body.library)).toBe('ws_d');
    expect(await library(app)).toBe('ws_d');
    expect((await storage.listWorkspaces()).map((w) => w.id)).toEqual(['ws_d']);
    expect((await trash(app)).map(({ kind, name, from, documents }) => ({ kind, name, from, documents }))).toEqual([
      { kind: 'folder', name: '机器学习', from: [], documents: 3 },
    ]);
  });

  it('an empty folder too, without documents', async () => {
    const { app } = await server([folder('fld_e', '空的'), doc('ws_a'), doc('ws_b'), doc('ws_c'), doc('ws_d')]);
    expect((await deleteFolder(app, 'fld_e')).statusCode).toBe(200);
    expect((await trash(app)).map(({ kind, name, documents }) => ({ kind, name, documents }))).toEqual([{ kind: 'folder', name: '空的', documents: 0 }]);
  });

  it('newest first; a document that does not exist leaves the trash as it was', async () => {
    const { app } = await server(LAYOUT);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T09:00:00.000Z'));
    await deleteDocument(app, 'ws_a');
    vi.setSystemTime(new Date('2026-12-20T10:00:00.000Z'));
    await deleteDocument(app, 'ws_d');
    expect((await deleteDocument(app, 'ws_nope')).statusCode).toBe(204);
    expect((await deleteDocument(app, 'ws_a')).statusCode).toBe(204); // already in the trash
    expect((await trash(app)).map((t) => t.name)).toEqual(['第四讲', '第一讲']);
  });

  it('a save that arrives after the delete still lands, so the document comes back with it', async () => {
    const { app, storage } = await server(LAYOUT);
    const late = (await storage.getWorkspaceSnapshot('ws_a'))!;
    await deleteDocument(app, 'ws_a');
    const put = await app.inject({
      method: 'PUT',
      url: apiPaths.snapshot('ws_a'),
      payload: { ...late, workspace: { ...late.workspace, view: 'tree' } },
    });
    expect(put.statusCode).toBe(200);
    expect(await library(app)).not.toContain('ws_a');
    await restore(app, (await trash(app))[0].id);
    expect((await storage.getWorkspaceSnapshot('ws_a'))?.workspace.view).toBe('tree');
  });
});

describe('POST /api/library/trash/:id/restore', () => {
  it('puts a document back in its folder, at its place', async () => {
    const { app } = await server(LAYOUT);
    await deleteDocument(app, 'ws_c');
    await deleteDocument(app, 'ws_a');
    const items = await trash(app);
    const res = await restore(app, items.find((t) => t.name === '第一讲')!.id);
    expect(res.statusCode).toBe(200);
    const body = res.json() as { library: LibraryNode[]; items: TrashItem[] };
    expect(shape(body.library)).toBe('fld_1[ws_a,fld_2[ws_b]],ws_d');
    expect(body.items.map((t) => t.name)).toEqual(['第三讲']);
    await restore(app, body.items[0].id);
    expect(await library(app)).toBe('fld_1[ws_a,fld_2[ws_b],ws_c],ws_d');
    expect(await trash(app)).toEqual([]);
  });

  it('to the end of the top level when its folder is gone', async () => {
    const { app } = await server(LAYOUT);
    await deleteDocument(app, 'ws_b');
    const [item] = await trash(app);
    await app.inject({ method: 'PUT', url: apiPaths.library(), payload: { layout: [folder('fld_1', '机器学习', [doc('ws_a'), doc('ws_c')]), doc('ws_d')] } });
    expect(shape(((await restore(app, item.id)).json() as { library: LibraryNode[] }).library)).toBe('fld_1[ws_a,ws_c],ws_d,ws_b');
  });

  it('a folder comes back whole, where it was, with what is in it', async () => {
    const { app, storage } = await server(LAYOUT);
    await deleteFolder(app, 'fld_1');
    expect(await library(app)).toBe('ws_d');
    await restore(app, (await trash(app))[0].id);
    expect(await library(app)).toBe('fld_1[ws_a,fld_2[ws_b],ws_c],ws_d');
    expect((await storage.listWorkspaces()).map((w) => w.id).sort()).toEqual(['ws_a', 'ws_b', 'ws_c', 'ws_d']);
  });

  it('answers 404 for something that is not in the trash', async () => {
    const { app } = await server(LAYOUT);
    const res = await restore(app, 'trash_nope');
    expect(res.statusCode).toBe(404);
    expect(await library(app)).toBe(shape(LAYOUT));
  });
});

describe('going for good', () => {
  it('DELETE /api/library/trash empties it: the documents are gone for good', async () => {
    const { app, storage } = await server(LAYOUT);
    await deleteFolder(app, 'fld_1');
    await deleteDocument(app, 'ws_d');
    const res = await app.inject({ method: 'DELETE', url: apiPaths.trash() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ items: [] });
    for (const id of ['ws_a', 'ws_b', 'ws_c', 'ws_d']) expect(await storage.getWorkspaceSnapshot(id)).toBeNull();
    expect(await library(app)).toBe('');
  });

  it('after 30 days what was deleted goes by itself; what is younger stays', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T09:00:00.000Z'));
    const { app, storage } = await server(LAYOUT);
    await deleteDocument(app, 'ws_a');
    vi.setSystemTime(new Date('2026-11-20T09:00:00.000Z'));
    await deleteDocument(app, 'ws_d');
    vi.setSystemTime(new Date('2026-12-01T09:00:01.000Z'));
    expect((await trash(app)).map((t) => t.name)).toEqual(['第四讲']);
    expect(await storage.getWorkspaceSnapshot('ws_a')).toBeNull();
    expect(await storage.getWorkspaceSnapshot('ws_d')).not.toBeNull();
  });
});

describe('on disk', () => {
  function sqliteServer() {
    const dir = mkdtempSync(join(tmpdir(), 'maxresearch-trash-'));
    dirs.push(dir);
    const sourcesDir = join(dir, 'sources');
    const storage = new SqliteStorageAdapter({ filename: join(dir, 'maxresearch.db'), sourcesDir });
    stores.push(storage);
    const app = buildServer({ storage });
    apps.push(app);
    return { app, storage, sourcesDir };
  }

  it('what is in the trash keeps its imported files until the trash is emptied', async () => {
    const { app, storage, sourcesDir } = sqliteServer();
    const inside = await storage.createWorkspace({ title: '里面' });
    const outside = await storage.createWorkspace({ title: '外面' });
    for (const ws of [inside, outside]) {
      mkdirSync(join(sourcesDir, ws.id), { recursive: true });
      writeFileSync(join(sourcesDir, ws.id, 'a.pdf'), 'x');
    }
    await app.inject({ method: 'PUT', url: apiPaths.library(), payload: { layout: [folder('fld_1', '课', [doc(inside.id)]), doc(outside.id)] } });

    const res = await deleteFolder(app, 'fld_1');
    expect((res.json() as { deletedWorkspaceIds: string[] }).deletedWorkspaceIds).toEqual([inside.id]);
    expect(existsSync(join(sourcesDir, inside.id, 'a.pdf'))).toBe(true);
    expect((await storage.listWorkspaces()).map((w) => w.id)).toEqual([outside.id]);

    await app.inject({ method: 'DELETE', url: apiPaths.trash() });
    expect(existsSync(join(sourcesDir, inside.id))).toBe(false);
    expect(existsSync(join(sourcesDir, outside.id, 'a.pdf'))).toBe(true);
    expect((await storage.listWorkspaces()).map((w) => w.id)).toEqual([outside.id]);
  });
});
