// What the storage adapters keep for the trash: items that hide their documents from the list without touching them.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '../../src/shared/adapters';
import { createBox, createSymbolEntry } from '../../src/shared/factories';
import type { StoredTrashItem } from '../../src/shared/safety';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import type { DomainTermEntry, LanguageVocabEntry } from '../../src/shared/types';
import { InMemoryStorageAdapter, makeSampleDictionary, makeSampleReadNext, makeSampleSnapshot, SAMPLE_IDS, SAMPLE_WS_ID } from '../helpers';

let dir: string;
let open: SqliteStorageAdapter[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxresearch-trash-store-'));
  open = [];
});

afterEach(() => {
  for (const s of open) s.close();
  rmSync(dir, { recursive: true, force: true });
});

function sqlite(): SqliteStorageAdapter {
  const s = new SqliteStorageAdapter({ filename: join(dir, 'maxresearch.db'), sourcesDir: join(dir, 'sources') });
  open.push(s);
  return s;
}

const item = (id: string, workspaceIds: string[], deletedAt = '2026-12-01T10:00:00.000Z'): StoredTrashItem => ({
  id,
  kind: workspaceIds.length === 1 ? 'document' : 'folder',
  name: id,
  deletedAt,
  place: { parentId: null, index: 0, path: [] },
  node: workspaceIds.length === 1 ? { kind: 'document', id: workspaceIds[0] } : { kind: 'folder', id: `fld_${id}`, name: id, children: workspaceIds.map((w) => ({ kind: 'document' as const, id: w })) },
  workspaceIds,
});

describe.each<[string, () => StorageAdapter]>([
  ['SqliteStorageAdapter', sqlite],
  ['InMemoryStorageAdapter', () => new InMemoryStorageAdapter()],
])('%s: the trash', (_name, make) => {
  it('is empty at first', async () => {
    expect(await make().listTrash()).toEqual([]);
  });

  it('leaves what is in it out of the list of documents, and keeps every part of them', async () => {
    const storage = make();
    const a = await storage.createWorkspace({ title: '甲' });
    const b = await storage.createWorkspace({ title: '乙' });
    const snapshot = (await storage.getWorkspaceSnapshot(a.id))!;
    const card = createBox({ type: 'fold', id: 'box_1', workspaceId: a.id, payload: { title: '卡片' } });
    await storage.saveWorkspaceSnapshot({ ...snapshot, boxes: [card] });

    await storage.addToTrash(item('trash_1', [a.id]));
    expect((await storage.listWorkspaces()).map((w) => w.id)).toEqual([b.id]);
    expect((await storage.listTrash()).map((t) => t.id)).toEqual(['trash_1']);
    // still all there: an import or a save that arrives late lands in it, and it comes back whole
    expect((await storage.getWorkspaceSnapshot(a.id))?.boxes.map((x) => x.id)).toEqual(['box_1']);
  });

  it('gives back what it was given, newest first', async () => {
    const storage = make();
    const a = await storage.createWorkspace({ title: '甲' });
    const b = await storage.createWorkspace({ title: '乙' });
    const c = await storage.createWorkspace({ title: '丙' });
    const older = item('trash_old', [a.id], '2026-12-01T10:00:00.000Z');
    const newer = item('trash_new', [b.id, c.id], '2026-12-02T10:00:00.000Z');
    await storage.addToTrash(older);
    await storage.addToTrash(newer);
    expect(await storage.listTrash()).toEqual([newer, older]);
  });

  it('takes an item out and its documents back into the list', async () => {
    const storage = make();
    const a = await storage.createWorkspace({ title: '甲' });
    const b = await storage.createWorkspace({ title: '乙' });
    await storage.addToTrash(item('trash_1', [a.id, b.id]));
    expect(await storage.listWorkspaces()).toEqual([]);

    expect(await storage.removeFromTrash('trash_1')).toEqual(item('trash_1', [a.id, b.id]));
    expect((await storage.listWorkspaces()).map((w) => w.id).sort()).toEqual([a.id, b.id].sort());
    expect(await storage.listTrash()).toEqual([]);
    expect(await storage.removeFromTrash('trash_1')).toBeNull();
  });

  it('says whether a document is in the trash', async () => {
    const storage = make();
    const a = await storage.createWorkspace({ title: '甲' });
    expect(await storage.isInTrash(a.id)).toBe(false);
    await storage.addToTrash(item('trash_1', [a.id]));
    expect(await storage.isInTrash(a.id)).toBe(true);
    await storage.removeFromTrash('trash_1');
    expect(await storage.isInTrash(a.id)).toBe(false);
    expect(await storage.isInTrash('ws_nope')).toBe(false);
  });

  it('leaves a paper in it out of the dictionary and the reading queue of all papers; its own are kept, and come back', async () => {
    const storage = make();
    await storage.saveWorkspaceSnapshot(makeSampleSnapshot());
    const other = await storage.createWorkspace({ title: 'Other' });
    const { entries, links } = makeSampleDictionary();
    for (const e of entries) await storage.upsertDictionaryEntry(e);
    for (const l of links) await storage.linkDictionaryEntry(l);
    const term = (await storage.getDictionaryEntry(SAMPLE_IDS.termAttention)) as DomainTermEntry;
    await storage.upsertDictionaryEntry({ ...term, paperRoles: [...term.paperRoles, { workspaceId: other.id, paperTitle: 'Other', roleZh: '基础' }] });
    await storage.upsertDictionaryEntry(createSymbolEntry({ workspaceId: other.id, latexSymbol: 'd', meaningZh: '维度' }));
    await storage.upsertReadNext(makeSampleReadNext());
    await storage.upsertReadNext({ ...makeSampleReadNext(), id: 'rn_other', workspaceId: other.id });

    const across = async () => {
      const entry = async (id: string) => (await storage.listDictionary()).find((i) => i.entry.id === id)!.entry;
      return {
        entries: (await storage.listDictionary()).length,
        roles: ((await entry(SAMPLE_IDS.termAttention)) as DomainTermEntry).paperRoles.map((r) => r.workspaceId),
        examples: ((await entry(SAMPLE_IDS.vocabIntractable)) as LanguageVocabEntry).examples.map((x) => x.workspaceId),
        symbols: (await storage.listDictionary({ kind: 'math_symbol' })).map((i) => (i.entry.kind === 'math_symbol' ? i.entry.workspaceId : null)),
        queue: (await storage.listReadNext()).map((i) => i.workspaceId).sort(),
      };
    };
    const before = await across();
    expect(before.roles).toEqual([SAMPLE_WS_ID, other.id]);
    expect(before.examples).toEqual([SAMPLE_WS_ID]);

    await storage.addToTrash(item('trash_1', [SAMPLE_WS_ID]));
    expect(await across()).toEqual({ entries: before.entries, roles: [other.id], examples: [], symbols: [other.id], queue: [other.id] });
    // nothing of it is removed: what is stored still names it, and so do its own lists
    expect(((await storage.getDictionaryEntry(SAMPLE_IDS.termAttention)) as DomainTermEntry).paperRoles).toHaveLength(2);
    expect(await storage.listReadNext(SAMPLE_WS_ID)).toHaveLength(1);
    expect((await storage.listDictionary({ workspaceId: SAMPLE_WS_ID })).length).toBeGreaterThan(0);

    await storage.removeFromTrash('trash_1');
    expect(await across()).toEqual(before);
  });

  it('deleting a document for good takes it out of the item that held it', async () => {
    const storage = make();
    const a = await storage.createWorkspace({ title: '甲' });
    await storage.addToTrash(item('trash_1', [a.id]));
    await storage.deleteWorkspace(a.id);
    expect(await storage.getWorkspaceSnapshot(a.id)).toBeNull();
    expect(await storage.listWorkspaces()).toEqual([]);
    // the item itself is the trash's to remove: it says what was deleted until then
    expect((await storage.listTrash()).map((t) => t.id)).toEqual(['trash_1']);
  });
});

describe('SqliteStorageAdapter: the trash on disk', () => {
  it('keeps the imported files of what is in the trash, and the trash itself across a restart', async () => {
    const storage = sqlite();
    const a = await storage.createWorkspace({ title: '甲' });
    mkdirSync(join(dir, 'sources', a.id), { recursive: true });
    writeFileSync(join(dir, 'sources', a.id, 'src_1.pdf'), 'pdf');
    await storage.addToTrash(item('trash_1', [a.id]));
    storage.close();
    open = [];

    const again = sqlite();
    expect((await again.listTrash()).map((t) => t.id)).toEqual(['trash_1']);
    expect(await again.listWorkspaces()).toEqual([]);
    expect(existsSync(join(dir, 'sources', a.id, 'src_1.pdf'))).toBe(true);
  });
});
