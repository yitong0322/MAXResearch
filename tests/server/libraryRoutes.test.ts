// The document sidebar's API: the tree of folders and documents, creating a document in a folder, renaming,
// deleting a folder with what is in it (into the trash: tests/server/trashRoutes.test.ts). Contract: src/shared/api.ts.
// (A document here is one reading canvas, usually holding one paper.)
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { apiPaths } from '../../src/shared/api';
import { createWorkspace, emptySnapshot } from '../../src/shared/factories';
import type { LibraryLayoutNode, LibraryNode, Workspace } from '../../src/shared/types';
import { InMemoryStorageAdapter } from '../helpers';

const apps: FastifyInstance[] = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

const at = (id: string, title: string, updatedAt: string) => emptySnapshot({ ...createWorkspace(title, id), updatedAt });

/** A server over memory storage holding 第一讲 (a, oldest), 第二讲 (b, newest), 第三讲 (c). No parser, no model: not needed here. */
function serverWithThree() {
  const storage = new InMemoryStorageAdapter([
    at('ws_a', '第一讲', '2026-01-01T00:00:00.000Z'),
    at('ws_b', '第二讲', '2026-03-01T00:00:00.000Z'),
    at('ws_c', '第三讲', '2026-02-01T00:00:00.000Z'),
  ]);
  const app = buildServer({ storage });
  apps.push(app);
  return { app, storage };
}

const shape = (nodes: (LibraryNode | LibraryLayoutNode)[]): string =>
  nodes.map((n) => (n.kind === 'folder' ? `${n.id}[${shape(n.children)}]` : n.id)).join(',');
const doc = (id: string): LibraryLayoutNode => ({ kind: 'document', id });
const folder = (id: string, name: string, children: LibraryLayoutNode[] = []): LibraryLayoutNode => ({ kind: 'folder', id, name, children });

async function getLibrary(app: FastifyInstance): Promise<LibraryNode[]> {
  const res = await app.inject({ method: 'GET', url: apiPaths.library() });
  expect(res.statusCode).toBe(200);
  return (res.json() as { library: LibraryNode[] }).library;
}
const putLibrary = (app: FastifyInstance, layout: unknown) => app.inject({ method: 'PUT', url: apiPaths.library(), payload: { layout } });

describe('GET /api/library', () => {
  it('lists the papers that existed before the sidebar, most recently changed first', async () => {
    const { app } = serverWithThree();
    expect(await getLibrary(app)).toEqual([
      { kind: 'document', id: 'ws_b', title: '第二讲', updatedAt: '2026-03-01T00:00:00.000Z' },
      { kind: 'document', id: 'ws_c', title: '第三讲', updatedAt: '2026-02-01T00:00:00.000Z' },
      { kind: 'document', id: 'ws_a', title: '第一讲', updatedAt: '2026-01-01T00:00:00.000Z' },
    ]);
  });

  it('keeps that order from then on, whichever document is changed later', async () => {
    const { app, storage } = serverWithThree();
    await getLibrary(app);
    await storage.updateWorkspace('ws_a', { title: '第一讲（改）' }); // ws_a is now the most recently changed
    const after = await getLibrary(app);
    expect(shape(after)).toBe('ws_b,ws_c,ws_a');
    expect(after[2]).toMatchObject({ title: '第一讲（改）' });
  });

  it('is an empty list when there is nothing', async () => {
    const app = buildServer({ storage: new InMemoryStorageAdapter() });
    apps.push(app);
    expect(await getLibrary(app)).toEqual([]);
  });
});

describe('PUT /api/library', () => {
  it('saves folders, nesting and order', async () => {
    const { app } = serverWithThree();
    const layout = [folder('fld_1', '机器学习', [doc('ws_a'), folder('fld_2', '作业', [doc('ws_c')])]), doc('ws_b'), folder('fld_3', '空的')];
    const res = await putLibrary(app, layout);
    expect(res.statusCode).toBe(200);
    expect(shape((res.json() as { library: LibraryNode[] }).library)).toBe('fld_1[ws_a,fld_2[ws_c]],ws_b,fld_3[]');

    const read = await getLibrary(app);
    expect(shape(read)).toBe('fld_1[ws_a,fld_2[ws_c]],ws_b,fld_3[]');
    expect(read[0]).toMatchObject({ kind: 'folder', name: '机器学习' });
    expect(read[1]).toEqual({ kind: 'document', id: 'ws_b', title: '第二讲', updatedAt: '2026-03-01T00:00:00.000Z' });
  });

  it('never loses a document: one left out comes back at the end, unknown and repeated ones are dropped', async () => {
    const { app } = serverWithThree();
    const res = await putLibrary(app, [doc('ws_c'), doc('ws_gone'), folder('fld_1', '课', [doc('ws_a'), doc('ws_c')])]);
    expect(res.statusCode).toBe(200);
    expect(shape((res.json() as { library: LibraryNode[] }).library)).toBe('ws_c,fld_1[ws_a],ws_b');
    expect(shape(await getLibrary(app))).toBe('ws_c,fld_1[ws_a],ws_b');
  });

  // The web sends the arrangement it knows. A paper opened from a citation is created by the server while the web
  // waits for it to be fetched; an arrangement saved in that time does not mention it yet.
  it('a document the arrangement does not mention stays in the folder the server put it in', async () => {
    const { app } = serverWithThree();
    await putLibrary(app, [folder('fld_1', '课', [doc('ws_a')]), doc('ws_b'), doc('ws_c')]);
    const created = (await app.inject({ method: 'POST', url: apiPaths.workspaces(), payload: { title: '新文档', parentFolderId: 'fld_1' } })).json() as { workspace: Workspace };
    // the web, not knowing the new document yet, saves a reordering of what it has
    const res = await putLibrary(app, [doc('ws_c'), folder('fld_1', '课', [doc('ws_b'), doc('ws_a')])]);
    expect(shape((res.json() as { library: LibraryNode[] }).library)).toBe(`ws_c,fld_1[ws_b,ws_a,${created.workspace.id}]`);
    expect(shape(await getLibrary(app))).toBe(`ws_c,fld_1[ws_b,ws_a,${created.workspace.id}]`);
  });

  it('and goes to the end of the top level when the arrangement no longer has that folder', async () => {
    const { app } = serverWithThree();
    await putLibrary(app, [folder('fld_1', '课', [doc('ws_a')]), doc('ws_b'), doc('ws_c')]);
    const created = (await app.inject({ method: 'POST', url: apiPaths.workspaces(), payload: { title: '新文档', parentFolderId: 'fld_1' } })).json() as { workspace: Workspace };
    await putLibrary(app, [doc('ws_a'), doc('ws_b'), doc('ws_c')]);
    expect(shape(await getLibrary(app))).toBe(`ws_a,ws_b,ws_c,${created.workspace.id}`);
  });

  it('a document that was deleted does not come back through an arrangement saved before the web knew', async () => {
    const { app, storage } = serverWithThree();
    await putLibrary(app, [folder('fld_1', '课', [doc('ws_a'), doc('ws_b')]), doc('ws_c')]);
    await storage.deleteWorkspace('ws_b');
    await putLibrary(app, [doc('ws_c'), folder('fld_1', '课', [doc('ws_a')])]);
    expect(shape(await getLibrary(app))).toBe('ws_c,fld_1[ws_a]');
  });

  it('refuses a folder without a name, and anything that is not a layout', async () => {
    const { app } = serverWithThree();
    expect((await putLibrary(app, [folder('fld_1', '   ')])).statusCode).toBe(400);
    expect((await putLibrary(app, [{ kind: 'folder', id: 'fld_1', name: '课' }])).statusCode).toBe(400);
    expect((await putLibrary(app, 'nope')).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: apiPaths.library(), payload: {} })).statusCode).toBe(400);
    expect(shape(await getLibrary(app))).toBe('ws_b,ws_c,ws_a'); // nothing was changed
  });

  it('trims folder names', async () => {
    const { app } = serverWithThree();
    const res = await putLibrary(app, [folder('fld_1', '  课  ')]);
    expect((res.json() as { library: LibraryNode[] }).library[0]).toMatchObject({ name: '课' });
  });
});

describe('POST /api/workspaces with a folder', () => {
  const create = (app: FastifyInstance, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: apiPaths.workspaces(), payload });

  it('puts the new document at the end of that folder', async () => {
    const { app } = serverWithThree();
    await putLibrary(app, [folder('fld_1', '课', [doc('ws_a')]), doc('ws_b'), doc('ws_c')]);
    const res = await create(app, { title: '新文档', parentFolderId: 'fld_1' });
    expect(res.statusCode).toBe(201);
    const { workspace, snapshot } = res.json() as { workspace: Workspace; snapshot: { workspace: Workspace } };
    expect(workspace.title).toBe('新文档');
    expect(snapshot.workspace.id).toBe(workspace.id);
    expect(shape(await getLibrary(app))).toBe(`fld_1[ws_a,${workspace.id}],ws_b,ws_c`);
  });

  it('puts it at the end of the top level without a folder, or when the folder does not exist', async () => {
    const { app } = serverWithThree();
    await putLibrary(app, [folder('fld_1', '课', [doc('ws_a')]), doc('ws_b'), doc('ws_c')]);
    const plain = (await create(app, { title: '甲' })).json() as { workspace: Workspace };
    const nullFolder = (await create(app, { title: '乙', parentFolderId: null })).json() as { workspace: Workspace };
    const missing = (await create(app, { title: '丙', parentFolderId: 'fld_nope' })).json() as { workspace: Workspace };
    const intoDocument = (await create(app, { title: '丁', parentFolderId: 'ws_a' })).json() as { workspace: Workspace };
    expect(shape(await getLibrary(app))).toBe(
      `fld_1[ws_a],ws_b,ws_c,${plain.workspace.id},${nullFolder.workspace.id},${missing.workspace.id},${intoDocument.workspace.id}`,
    );
  });

  it('puts the first document of a library that was never arranged after the existing ones', async () => {
    const { app } = serverWithThree(); // no GET or PUT of the library before
    const created = (await create(app, { title: '新文档' })).json() as { workspace: Workspace };
    expect(shape(await getLibrary(app))).toBe(`ws_b,ws_c,ws_a,${created.workspace.id}`);
  });

  it('refuses an empty title', async () => {
    const { app } = serverWithThree();
    expect((await create(app, { title: '   ' })).statusCode).toBe(400);
    expect((await create(app, {})).statusCode).toBe(400);
  });
});

describe('PATCH /api/workspaces/:id (rename)', () => {
  const rename = (app: FastifyInstance, id: string, payload: unknown) => app.inject({ method: 'PATCH', url: apiPaths.workspace(id), payload: payload as object });

  it('renames the document, trimmed, and the list shows the new name', async () => {
    const { app } = serverWithThree();
    const res = await rename(app, 'ws_a', { title: '  线性回归  ' });
    expect(res.statusCode).toBe(200);
    const { workspace } = res.json() as { workspace: Workspace };
    expect(workspace).toMatchObject({ id: 'ws_a', title: '线性回归', titleSetByUser: true });
    expect(workspace.updatedAt > '2026-01-01T00:00:00.000Z').toBe(true);
    const library = await getLibrary(app);
    expect(library.find((n) => n.id === 'ws_a')).toMatchObject({ title: '线性回归', updatedAt: workspace.updatedAt });
  });

  it('keeps text that looks like markup as it is', async () => {
    const { app } = serverWithThree();
    const title = '<script>alert(1)</script> & "x"';
    expect(((await rename(app, 'ws_a', { title })).json() as { workspace: Workspace }).workspace.title).toBe(title);
  });

  it('refuses an empty or over-long title and leaves the old one', async () => {
    const { app } = serverWithThree();
    expect((await rename(app, 'ws_a', { title: '   ' })).statusCode).toBe(400);
    expect((await rename(app, 'ws_a', { title: 'x'.repeat(301) })).statusCode).toBe(400);
    expect((await rename(app, 'ws_a', { title: 42 })).statusCode).toBe(400);
    expect((await rename(app, 'ws_a', {})).statusCode).toBe(400);
    expect((await getLibrary(app)).find((n) => n.id === 'ws_a')).toMatchObject({ title: '第一讲' });
  });

  it('takes a name as long as a long paper title (300 characters)', async () => {
    const { app } = serverWithThree();
    const title = 'T'.repeat(300);
    expect(((await rename(app, 'ws_a', { title })).json() as { workspace: Workspace }).workspace.title).toBe(title);
  });

  it('a canvas saved afterwards with the mark keeps the name as the user\'s', async () => {
    const { app, storage } = serverWithThree();
    const { workspace } = (await rename(app, 'ws_a', { title: 'BERT 精读' })).json() as { workspace: Workspace };
    const snapshot = (await storage.getWorkspaceSnapshot('ws_a'))!;
    const put = await app.inject({ method: 'PUT', url: apiPaths.snapshot('ws_a'), payload: { ...snapshot, workspace: { ...workspace, viewport: { x: 1, y: 2, zoom: 1 } } } });
    expect(put.statusCode).toBe(200);
    expect((await storage.getWorkspaceSnapshot('ws_a'))!.workspace).toMatchObject({ title: 'BERT 精读', titleSetByUser: true });
  });

  it('answers 404 for a document that does not exist', async () => {
    const { app } = serverWithThree();
    const res = await rename(app, 'ws_nope', { title: 'x' });
    expect(res.statusCode).toBe(404);
    expect((res.json() as { error: { code: string } }).error.code).toBe('NOT_FOUND');
  });
});

describe('deleting', () => {
  it('DELETE /api/workspaces/:id takes the document out of the list', async () => {
    const { app } = serverWithThree();
    await putLibrary(app, [folder('fld_1', '课', [doc('ws_a'), doc('ws_b')]), doc('ws_c')]);
    expect((await app.inject({ method: 'DELETE', url: apiPaths.workspace('ws_a') })).statusCode).toBe(204);
    expect(shape(await getLibrary(app))).toBe('fld_1[ws_b],ws_c');
  });

  it('DELETE /api/library/folders/:id removes the folder and every document in it, at any depth', async () => {
    const { app, storage } = serverWithThree();
    await putLibrary(app, [folder('fld_1', '课', [doc('ws_a'), folder('fld_2', '作业', [doc('ws_c')])]), doc('ws_b')]);
    const res = await app.inject({ method: 'DELETE', url: apiPaths.libraryFolder('fld_1') });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { library: LibraryNode[]; deletedWorkspaceIds: string[] };
    expect(body.deletedWorkspaceIds).toEqual(['ws_a', 'ws_c']);
    expect(shape(body.library)).toBe('ws_b');
    expect(shape(await getLibrary(app))).toBe('ws_b');
    expect((await storage.listWorkspaces()).map((w) => w.id)).toEqual(['ws_b']);
  });

  it('removes an empty folder and no documents', async () => {
    const { app, storage } = serverWithThree();
    await putLibrary(app, [folder('fld_1', '空的'), doc('ws_a'), doc('ws_b'), doc('ws_c')]);
    const body = (await app.inject({ method: 'DELETE', url: apiPaths.libraryFolder('fld_1') })).json() as { library: LibraryNode[]; deletedWorkspaceIds: string[] };
    expect(body.deletedWorkspaceIds).toEqual([]);
    expect(shape(body.library)).toBe('ws_a,ws_b,ws_c');
    expect(await storage.listWorkspaces()).toHaveLength(3);
  });

  it('answers 404 for a folder that does not exist, and for a document id', async () => {
    const { app, storage } = serverWithThree();
    expect((await app.inject({ method: 'DELETE', url: apiPaths.libraryFolder('fld_nope') })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: apiPaths.libraryFolder('ws_a') })).statusCode).toBe(404);
    expect(await storage.listWorkspaces()).toHaveLength(3);
  });
});

describe('requests that overlap', () => {
  /** Storage that answers after a moment, as a disk does: gives two requests the chance to read the same arrangement. */
  class SlowStorage extends InMemoryStorageAdapter {
    override async getLibraryLayout() {
      const layout = await super.getLibraryLayout();
      await new Promise((r) => setTimeout(r, 5));
      return layout;
    }
  }

  it('two documents created at once into one folder both end up in it', async () => {
    const storage = new SlowStorage([at('ws_a', '第一讲', '2026-01-01T00:00:00.000Z')]);
    const app = buildServer({ storage });
    apps.push(app);
    await putLibrary(app, [folder('fld_1', '课'), doc('ws_a')]);
    const [one, two] = await Promise.all(
      ['甲', '乙'].map((title) => app.inject({ method: 'POST', url: apiPaths.workspaces(), payload: { title, parentFolderId: 'fld_1' } })),
    );
    const ids = [one, two].map((r) => (r.json() as { workspace: Workspace }).workspace.id);
    const library = await getLibrary(app);
    expect(shape(library)).toBe(`fld_1[${ids[0]},${ids[1]}],ws_a`);
  });
});
