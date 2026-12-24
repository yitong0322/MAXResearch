// The questions asked about a paper (问答记录) are kept with it, in a table of their own.
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import type { AskRecord } from '../../src/shared/ask';
import type { StoredTrashItem } from '../../src/shared/safety';
import type { WorkspaceSnapshot } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';

let dir: string;
let storage: SqliteStorageAdapter;
const open = () => new SqliteStorageAdapter({ filename: join(dir, 'maxresearch.db'), sourcesDir: join(dir, 'sources') });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxresearch-asked-'));
  storage = open();
});

afterEach(() => {
  storage.close();
  rmSync(dir, { recursive: true, force: true });
});

const record = (id: string, question: string): AskRecord => ({
  id,
  question,
  scope: { documentIds: ['ws'], sectionId: null },
  answer: {
    excerpts: [{ documentId: 'ws', sourceId: 'src', page: 4, cardId: 'card', text: 'Plain networks become harder to optimize.' }, { documentId: 'ws', sourceId: null, page: null, text: 'words' }],
    said: [{ text: 'Plain networks 越深越难优化。', from: [0] }],
    outside: ['Residual connection 也解决这个问题。'],
  },
  createdAt: '2026-12-20T00:00:00.000Z',
  pinnedId: 'qa 1',
});

async function paper(): Promise<WorkspaceSnapshot> {
  const ws = await storage.createWorkspace({ title: 'Highway Networks' });
  return (await storage.getWorkspaceSnapshot(ws.id))!;
}

describe('问答记录 in the database', () => {
  it('are none for a paper without them, and come back as they were saved, in their order', async () => {
    const snapshot = await paper();
    expect(snapshot.asked).toBeUndefined();
    const asked = [record('b', '为什么越深越难训练？'), record('a', '那 100 层呢？')];
    expect((await storage.saveWorkspaceSnapshot({ ...snapshot, asked })).asked).toEqual(asked);
    expect((await storage.getWorkspaceSnapshot(snapshot.workspace.id))!.asked).toEqual(asked);
  });

  it('stay when a snapshot that knows nothing of them is saved, and go when it says there are none', async () => {
    for (const store of [storage, new InMemoryStorageAdapter()]) {
      const { id } = await store.createWorkspace({ title: 'p' });
      const snapshot = (await store.getWorkspaceSnapshot(id))!;
      await store.saveWorkspaceSnapshot({ ...snapshot, asked: [record('a', 'q')] });
      const { asked: _, ...without } = (await store.getWorkspaceSnapshot(id))!;
      await store.saveWorkspaceSnapshot(without);
      expect((await store.getWorkspaceSnapshot(id))!.asked).toHaveLength(1);
      await store.saveWorkspaceSnapshot({ ...without, asked: [] });
      expect((await store.getWorkspaceSnapshot(id))!.asked ?? []).toEqual([]);
    }
  });

  it('go with their paper', async () => {
    const snapshot = await paper();
    await storage.saveWorkspaceSnapshot({ ...snapshot, asked: [record('a', 'q')] });
    await storage.deleteWorkspace(snapshot.workspace.id);
    const db = new Database(join(dir, 'maxresearch.db'), { readonly: true });
    expect((db.prepare('SELECT COUNT(*) AS n FROM asked').get() as { n: number }).n).toBe(0);
    db.close();
  });

  it('wait in the trash with their paper and come back with it, and are in a backup of the database', async () => {
    const snapshot = await paper();
    const id = snapshot.workspace.id;
    const asked = [record('a', '为什么越深越难训练？')];
    await storage.saveWorkspaceSnapshot({ ...snapshot, asked });
    const item: StoredTrashItem = { id: 'trash 1', kind: 'document', name: 'Highway Networks', deletedAt: '2026-12-20T00:00:00.000Z', place: { parentId: null, index: 0, path: [] }, node: { kind: 'document', id }, workspaceIds: [id] };
    await storage.addToTrash(item);
    await storage.removeFromTrash(item.id);
    expect((await storage.getWorkspaceSnapshot(id))!.asked).toEqual(asked);
    await storage.backupTo(join(dir, 'backup.db'));
    const copy = new Database(join(dir, 'backup.db'), { readonly: true });
    expect((copy.prepare('SELECT data FROM asked WHERE workspace_id = ?').all(id) as Array<{ data: string }>).map((r) => JSON.parse(r.data))).toEqual(asked);
    copy.close();
  });

  it('have a place in a database from before them, too; the papers in it stay in the form they have', async () => {
    const snapshot = await paper();
    storage.close();
    const db = new Database(join(dir, 'maxresearch.db'));
    const form = db.pragma('user_version', { simple: true });
    db.exec('DROP TABLE asked');
    db.close();
    storage = open();
    const asked = [record('a', 'q')];
    await storage.saveWorkspaceSnapshot({ ...snapshot, asked });
    expect((await storage.getWorkspaceSnapshot(snapshot.workspace.id))!.asked).toEqual(asked);
    expect(storage.pragma('user_version')).toBe(form);
  });

  it('are saved from the web with the rest of the paper', async () => {
    const snapshot = await paper();
    const app = buildServer({ storage, gateway: new FakeModelGateway() });
    const asked = [record('a', '为什么越深越难训练？')];
    const res = await app.inject({ method: 'PUT', url: `/api/workspaces/${snapshot.workspace.id}/snapshot`, payload: { ...snapshot, asked } });
    expect(res.statusCode).toBe(200);
    const got = await app.inject({ method: 'GET', url: `/api/workspaces/${snapshot.workspace.id}` });
    expect((got.json() as { snapshot: WorkspaceSnapshot }).snapshot.asked).toEqual(asked);
    await app.close();
  });

  it('keep which conversation each belongs to, and the name it was given, through the web and a restart', async () => {
    const snapshot = await paper();
    const app = buildServer({ storage, gateway: new FakeModelGateway() });
    const asked = [{ ...record('a', '学习率太大会怎样？'), thread: 'chat_1', threadTitle: '学习率' }, { ...record('b', '那太小呢？'), thread: 'chat_1' }, { ...record('c', '动量是什么？'), thread: 'chat_2' }];
    await app.inject({ method: 'PUT', url: `/api/workspaces/${snapshot.workspace.id}/snapshot`, payload: { ...snapshot, asked } });
    await app.close();
    storage.close();
    storage = open();
    expect((await storage.getWorkspaceSnapshot(snapshot.workspace.id))!.asked).toEqual(asked);
  });
});
