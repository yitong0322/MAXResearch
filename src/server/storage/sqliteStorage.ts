// Local StorageAdapter (route A): one SQLite file (WAL, foreign keys with ON DELETE CASCADE).
// Rows keep a few indexed columns; the full object is stored as JSON. When its form changes, FORM goes up and the
// papers of an older database are turned into the new form as it is opened (see upgrade).
// Source originals live on disk under <sourcesDir>/<workspaceId>/.
// Behaviour mirrors tests/helpers/inMemoryStorage.ts (the reference implementation of the contract).
// app_state holds single values that belong to the whole library (key 'library': the sidebar's arrangement).
// asked holds the questions asked about a paper with 问 AI (snapshot.asked); a table added later, so an older database
// gets it when it is opened, and the form of the papers stays the same.
// trash holds what was deleted (src/server/library/trash.ts); trashed_workspaces keeps its papers out of the lists that
// reach across papers. Added later in the same way.
import Database from 'better-sqlite3';
import { mkdirSync, rmSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import type { StorageAdapter } from '../../shared/adapters';
import type { AskRecord } from '../../shared/ask';
import { withoutPapers } from '../../shared/dictionary';
import { createWorkspace, nowIso } from '../../shared/factories';
import { addLinks } from '../../shared/framework';
import type { StoredTrashItem } from '../../shared/safety';
import { LibraryLayoutSchema } from '../../shared/schemas';
import { dictionaryKey } from '../../shared/text';
import { upgradeSnapshot, type OldPdfMark, type OldSnapshot } from '../../shared/upgrade';
import type {
  ArgumentTreeNode,
  CanvasBox,
  CanvasEdge,
  DictionaryEntry,
  DictionaryFilter,
  LibraryLayoutNode,
  PaperDictionaryItem,
  PaperDictionaryLink,
  PaperMeta,
  PaperRelation,
  ParsedPaper,
  ReadNextItem,
  SourceDocument,
  VerifiedPaper,
  Workspace,
  WorkspaceSnapshot,
} from '../../shared/types';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tree_nodes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS boxes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  ord INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS edges (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  data TEXT NOT NULL,
  parsed TEXT
);
CREATE TABLE IF NOT EXISTS dictionary_entries (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  merge_key TEXT,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
  search_text TEXT NOT NULL,
  mastery TEXT,
  created_at TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_dict_key ON dictionary_entries(kind, merge_key) WHERE merge_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS dictionary_links (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES dictionary_entries(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entry_id)
);
CREATE TABLE IF NOT EXISTS read_next (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS paper_relations (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scholar_cache (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS asked (
  id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id)
);
CREATE TABLE IF NOT EXISTS app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trash (
  id TEXT PRIMARY KEY,
  deleted_at TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trashed_workspaces (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  trash_id TEXT NOT NULL REFERENCES trash(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_trashed_by_item ON trashed_workspaces(trash_id);
CREATE INDEX IF NOT EXISTS idx_tree_ws ON tree_nodes(workspace_id, ord);
CREATE INDEX IF NOT EXISTS idx_boxes_ws ON boxes(workspace_id, ord);
CREATE INDEX IF NOT EXISTS idx_edges_ws ON edges(workspace_id, ord);
CREATE INDEX IF NOT EXISTS idx_sources_ws ON sources(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_read_next_ws ON read_next(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_relations_ws ON paper_relations(workspace_id, ord);
CREATE INDEX IF NOT EXISTS idx_asked_ws ON asked(workspace_id, ord);
`;

/** The form the papers are stored in, kept in the database's user_version. 1: the three views (December 2026). */
export const FORM = 1;

export interface SqliteStorageOptions {
  /** SQLite file path, or ':memory:'. */
  filename: string;
  /** Directory holding uploaded originals per workspace; removed on deleteWorkspace. */
  sourcesDir?: string;
}

type Row = { data: string };

const NOT_TRASHED = 'NOT IN (SELECT workspace_id FROM trashed_workspaces)';

const notFound = (what: string) => Object.assign(new Error(`${what} not found`), { code: 'NOT_FOUND' });

function entryMergeKey(e: DictionaryEntry): string | null {
  if (e.kind === 'language_vocab') return dictionaryKey(e.lemma);
  if (e.kind === 'domain_term') return dictionaryKey(e.canonicalTerm);
  return null;
}

function entrySearchText(e: DictionaryEntry): string {
  if (e.kind === 'language_vocab') return [e.lemma, e.contextualMeaningZh, ...e.collocations].join(' ').toLowerCase();
  if (e.kind === 'domain_term') return [e.canonicalTerm, ...e.aliases, e.intuitionZh].join(' ').toLowerCase();
  return [e.latexSymbol, e.meaningZh, e.dimensionsOrType ?? ''].join(' ').toLowerCase();
}

export class SqliteStorageAdapter implements StorageAdapter {
  private db!: Database.Database;
  private filename: string;
  private sourcesDir?: string;

  constructor(options: SqliteStorageOptions) {
    if (options.filename !== ':memory:') mkdirSync(dirname(options.filename), { recursive: true });
    this.filename = options.filename;
    this.sourcesDir = options.sourcesDir;
    this.open();
  }

  private open() {
    this.db = new Database(this.filename);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('synchronous = NORMAL');
    this.db.exec(SCHEMA);
    this.upgrade(this.filename);
  }

  /** Copies the database to `file` while it is in use (SQLite's online backup, a few pages at a time). */
  async backupTo(file: string): Promise<void> {
    await this.db.backup(file);
  }

  /**
   * Closes the database, lets `swap` put another file in its place (all at once: nothing runs in between), and opens
   * it again; opens the one that is there when `swap` fails. A backup being restored (src/server/backup/restore.ts).
   */
  replaceDatabase(swap: () => void): void {
    this.db.close();
    try {
      swap();
    } finally {
      this.open();
    }
  }

  /** Turns papers of an older form into today's, all of them or none. The database as it was stays in a copy beside it. */
  private upgrade(filename: string) {
    if ((this.pragma('user_version') as number) >= FORM) return;
    const ids = (this.db.prepare('SELECT id FROM workspaces').all() as { id: string }[]).map((row) => row.id);
    if (ids.length && filename !== ':memory:') {
      const time = nowIso().slice(0, 19).replace(/[-:]/g, '');
      this.db.prepare('VACUUM INTO ?').run(join(dirname(filename), `${basename(filename, extname(filename))}-before-views-${time}.db`));
    }
    const hasMarks = this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pdf_marks'").get() !== undefined;
    const marksOf = (id: string) => (hasMarks ? (this.db.prepare('SELECT data FROM pdf_marks WHERE workspace_id = ? ORDER BY ord').all(id) as Row[]).map((r) => JSON.parse(r.data) as OldPdfMark) : []);
    this.db.transaction(() => {
      for (const id of ids) this.writeSnapshot(upgradeSnapshot({ ...(this.readSnapshot(id) as unknown as OldSnapshot), pdfMarks: marksOf(id) }));
      this.db.exec('DROP TABLE IF EXISTS pdf_marks');
      this.db.pragma(`user_version = ${FORM}`);
    })();
  }

  close() {
    this.db.close();
  }

  /** Read one PRAGMA value (diagnostics and tests). */
  pragma(name: string): unknown {
    return this.db.pragma(name, { simple: true });
  }

  /** Row counts per table (diagnostics and tests). */
  countRows(): Record<string, number> {
    const tables = [
      'workspaces', 'tree_nodes', 'boxes', 'edges', 'sources', 'dictionary_entries',
      'dictionary_links', 'read_next', 'paper_relations', 'scholar_cache',
    ];
    const out: Record<string, number> = {};
    for (const t of tables) out[t] = (this.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    return out;
  }

  // Workspaces -------------------------------------------------------------------

  async createWorkspace(input: { title: string; paper?: PaperMeta | null }): Promise<Workspace> {
    const ws = createWorkspace(input.title, undefined, input.paper ?? null);
    this.writeWorkspace(ws);
    return ws;
  }

  async listWorkspaces(): Promise<Workspace[]> {
    const rows = this.db.prepare(`SELECT data FROM workspaces WHERE id ${NOT_TRASHED} ORDER BY updated_at DESC`).all() as Row[];
    return rows.map((r) => JSON.parse(r.data) as Workspace);
  }

  async listTrash(): Promise<StoredTrashItem[]> {
    const rows = this.db.prepare('SELECT data FROM trash ORDER BY deleted_at DESC, rowid DESC').all() as Row[];
    return rows.map((r) => JSON.parse(r.data) as StoredTrashItem);
  }

  async addToTrash(item: StoredTrashItem): Promise<void> {
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO trash (id, deleted_at, data) VALUES (?, ?, ?)').run(item.id, item.deletedAt, JSON.stringify(item));
      const hide = this.db.prepare('INSERT OR REPLACE INTO trashed_workspaces (workspace_id, trash_id) SELECT id, ? FROM workspaces WHERE id = ?');
      for (const id of item.workspaceIds) hide.run(item.id, id);
    })();
  }

  async removeFromTrash(id: string): Promise<StoredTrashItem | null> {
    return this.db.transaction(() => {
      const row = this.db.prepare('SELECT data FROM trash WHERE id = ?').get(id) as Row | undefined;
      if (!row) return null;
      this.db.prepare('DELETE FROM trash WHERE id = ?').run(id); // its papers come back with it (ON DELETE CASCADE)
      return JSON.parse(row.data) as StoredTrashItem;
    })();
  }

  async isInTrash(workspaceId: string): Promise<boolean> {
    return this.db.prepare('SELECT 1 FROM trashed_workspaces WHERE workspace_id = ?').get(workspaceId) !== undefined;
  }

  async getWorkspaceSnapshot(workspaceId: string): Promise<WorkspaceSnapshot | null> {
    return this.readSnapshot(workspaceId);
  }

  private readSnapshot(workspaceId: string): WorkspaceSnapshot | null {
    const ws = this.readWorkspace(workspaceId);
    if (!ws) return null;
    const all = <T>(sql: string) => (this.db.prepare(sql).all(workspaceId) as Row[]).map((r) => JSON.parse(r.data) as T);
    const asked = all<AskRecord>('SELECT data FROM asked WHERE workspace_id = ? ORDER BY ord');
    return {
      workspace: ws,
      treeNodes: all<ArgumentTreeNode>('SELECT data FROM tree_nodes WHERE workspace_id = ? ORDER BY ord'),
      boxes: all<CanvasBox>('SELECT data FROM boxes WHERE workspace_id = ? ORDER BY ord'),
      edges: all<CanvasEdge>('SELECT data FROM edges WHERE workspace_id = ? ORDER BY ord'),
      sources: all<SourceDocument>('SELECT data FROM sources WHERE workspace_id = ? ORDER BY created_at, rowid'),
      ...(asked.length ? { asked } : {}),
    };
  }

  /** Atomically replaces tree nodes, boxes and edges; sources are managed by saveSourceDocument. */
  async saveWorkspaceSnapshot(snapshot: WorkspaceSnapshot): Promise<WorkspaceSnapshot> {
    const id = snapshot.workspace.id;
    const exists = this.db.prepare('SELECT created_at FROM workspaces WHERE id = ?').get(id) as { created_at: string } | undefined;
    const workspace: Workspace = {
      ...snapshot.workspace,
      createdAt: exists?.created_at ?? snapshot.workspace.createdAt,
      updatedAt: nextTimestamp(snapshot.workspace.updatedAt),
    };
    this.db.transaction(() => this.writeSnapshot({ ...snapshot, workspace }))();
    return this.readSnapshot(id)!;
  }

  /** Inside a transaction: the paper's row, and its tree nodes, boxes and edges instead of those it had; its 问答记录
   * too, where the snapshot says what they are (one made without them leaves them as they are). */
  private writeSnapshot({ workspace, treeNodes, boxes, edges, asked }: WorkspaceSnapshot) {
    const id = workspace.id;
    this.writeWorkspace(workspace);
    for (const t of ['tree_nodes', 'boxes', 'edges']) this.db.prepare(`DELETE FROM ${t} WHERE workspace_id = ?`).run(id);
    const insNode = this.db.prepare('INSERT INTO tree_nodes (id, workspace_id, ord, data) VALUES (?, ?, ?, ?)');
    treeNodes.forEach((n, i) => insNode.run(n.id, id, i, JSON.stringify({ ...n, workspaceId: id })));
    const insBox = this.db.prepare('INSERT INTO boxes (id, workspace_id, type, ord, data) VALUES (?, ?, ?, ?, ?)');
    boxes.forEach((b, i) => insBox.run(b.id, id, b.type, i, JSON.stringify({ ...b, workspaceId: id })));
    const insEdge = this.db.prepare('INSERT INTO edges (id, workspace_id, ord, data) VALUES (?, ?, ?, ?)');
    edges.forEach((e, i) => insEdge.run(e.id, id, i, JSON.stringify({ ...e, workspaceId: id })));
    if (!asked) return;
    this.db.prepare('DELETE FROM asked WHERE workspace_id = ?').run(id);
    const insAsked = this.db.prepare('INSERT INTO asked (id, workspace_id, ord, data) VALUES (?, ?, ?, ?)');
    asked.forEach((a, i) => insAsked.run(a.id, id, i, JSON.stringify(a)));
  }

  async addBox(box: CanvasBox): Promise<void> {
    this.db.transaction(() => {
      const ws = this.readWorkspace(box.workspaceId);
      if (!ws) throw notFound(`Workspace ${box.workspaceId}`);
      const { last } = this.db.prepare('SELECT COALESCE(MAX(ord), -1) AS last FROM boxes WHERE workspace_id = ?').get(box.workspaceId) as { last: number };
      this.db.prepare('INSERT INTO boxes (id, workspace_id, type, ord, data) VALUES (?, ?, ?, ?, ?)').run(box.id, box.workspaceId, box.type, last + 1, JSON.stringify(box));
      this.writeWorkspace({ ...ws, updatedAt: nextTimestamp(ws.updatedAt) });
    })();
  }

  async updateBox(workspaceId: string, boxId: string, change: (box: CanvasBox) => CanvasBox): Promise<CanvasBox | null> {
    return this.db.transaction(() => {
      const ws = this.readWorkspace(workspaceId);
      const row = this.db.prepare('SELECT data FROM boxes WHERE id = ? AND workspace_id = ?').get(boxId, workspaceId) as { data: string } | undefined;
      if (!ws || !row) return null;
      const box = change(JSON.parse(row.data) as CanvasBox);
      this.db.prepare('UPDATE boxes SET data = ? WHERE id = ?').run(JSON.stringify(box), boxId);
      this.writeWorkspace({ ...ws, updatedAt: nextTimestamp(ws.updatedAt) });
      return box;
    })();
  }

  async addLinks(workspaceId: string, links: CanvasEdge[]): Promise<CanvasEdge[]> {
    return this.db.transaction(() => {
      const snapshot = this.readSnapshot(workspaceId);
      if (!snapshot) return [];
      const added = addLinks(snapshot, links).edges.slice(snapshot.edges.length);
      const insert = this.db.prepare('INSERT INTO edges (id, workspace_id, ord, data) VALUES (?, ?, ?, ?)');
      added.forEach((e, i) => insert.run(e.id, workspaceId, snapshot.edges.length + i, JSON.stringify(e)));
      if (added.length) this.writeWorkspace({ ...snapshot.workspace, updatedAt: nextTimestamp(snapshot.workspace.updatedAt) });
      return added;
    })();
  }

  async updateWorkspace(workspaceId: string, patch: Partial<Pick<Workspace, 'title' | 'paper' | 'titleSetByUser'>>): Promise<Workspace> {
    const ws = this.readWorkspace(workspaceId);
    if (!ws) throw notFound(`Workspace ${workspaceId}`);
    const next: Workspace = { ...ws, ...patch, updatedAt: nextTimestamp(ws.updatedAt) };
    this.writeWorkspace(next);
    return next;
  }

  async getLibraryLayout(): Promise<LibraryLayoutNode[] | null> {
    const row = this.db.prepare("SELECT value FROM app_state WHERE key = 'library'").get() as { value: string } | undefined;
    if (!row) return null;
    try {
      const parsed = LibraryLayoutSchema.safeParse(JSON.parse(row.value));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async saveLibraryLayout(layout: LibraryLayoutNode[]): Promise<void> {
    this.db
      .prepare("INSERT INTO app_state (key, value) VALUES ('library', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(layout));
  }

  async deleteWorkspace(workspaceId: string): Promise<void> {
    const tx = this.db.transaction(() => {
      // global entries survive: strip this paper's roles / examples
      const rows = this.db
        .prepare("SELECT id, data FROM dictionary_entries WHERE kind IN ('language_vocab', 'domain_term')")
        .all() as Array<{ id: string; data: string }>;
      const upd = this.db.prepare('UPDATE dictionary_entries SET data = ? WHERE id = ?');
      for (const r of rows) {
        const e = JSON.parse(r.data) as DictionaryEntry;
        if (e.kind === 'domain_term' && e.paperRoles.some((p) => p.workspaceId === workspaceId)) {
          upd.run(JSON.stringify({ ...e, paperRoles: e.paperRoles.filter((p) => p.workspaceId !== workspaceId) }), r.id);
        } else if (e.kind === 'language_vocab' && e.examples.some((x) => x.workspaceId === workspaceId)) {
          upd.run(JSON.stringify({ ...e, examples: e.examples.filter((x) => x.workspaceId !== workspaceId) }), r.id);
        }
      }
      // cascades: tree, boxes, edges, sources (+parsed), links, symbols, read-next, relations
      this.db.prepare('DELETE FROM workspaces WHERE id = ?').run(workspaceId);
    });
    tx();
    if (this.sourcesDir && /^[A-Za-z0-9_-]+$/.test(workspaceId)) {
      rmSync(join(this.sourcesDir, workspaceId), { recursive: true, force: true });
    }
  }

  // Sources ----------------------------------------------------------------------

  async saveSourceDocument(doc: SourceDocument): Promise<SourceDocument> {
    if (!this.readWorkspace(doc.workspaceId)) throw notFound(`Workspace ${doc.workspaceId}`);
    this.db
      .prepare(
        `INSERT INTO sources (id, workspace_id, created_at, data) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
      )
      .run(doc.id, doc.workspaceId, doc.createdAt, JSON.stringify(doc));
    return doc;
  }

  async getSourceDocument(sourceId: string): Promise<SourceDocument | null> {
    const row = this.db.prepare('SELECT data FROM sources WHERE id = ?').get(sourceId) as Row | undefined;
    return row ? (JSON.parse(row.data) as SourceDocument) : null;
  }

  async saveParsedPaper(sourceId: string, parsed: ParsedPaper): Promise<void> {
    const r = this.db.prepare('UPDATE sources SET parsed = ? WHERE id = ?').run(JSON.stringify(parsed), sourceId);
    if (r.changes === 0) throw notFound(`Source ${sourceId}`);
  }

  async getParsedPaper(sourceId: string): Promise<ParsedPaper | null> {
    const row = this.db.prepare('SELECT parsed FROM sources WHERE id = ?').get(sourceId) as { parsed: string | null } | undefined;
    return row?.parsed ? (JSON.parse(row.parsed) as ParsedPaper) : null;
  }

  async listParsedPapers(): Promise<Array<{ workspaceId: string; sourceId: string; parsed: ParsedPaper }>> {
    const rows = this.db
      .prepare('SELECT id, workspace_id, parsed FROM sources WHERE parsed IS NOT NULL ORDER BY created_at, rowid')
      .all() as Array<{ id: string; workspace_id: string; parsed: string }>;
    return rows.map((r) => ({ workspaceId: r.workspace_id, sourceId: r.id, parsed: JSON.parse(r.parsed) as ParsedPaper }));
  }

  // Dictionary -------------------------------------------------------------------

  async listDictionary(filter: DictionaryFilter = {}): Promise<PaperDictionaryItem[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.kind) {
      where.push('e.kind = ?');
      params.push(filter.kind);
    }
    if (filter.mastery) {
      where.push('e.mastery = ?');
      params.push(filter.mastery);
    }
    if (filter.query) {
      where.push("e.search_text LIKE ? ESCAPE '\\'");
      params.push(`%${filter.query.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    }
    let sql: string;
    if (filter.workspaceId) {
      where.push("((e.kind = 'math_symbol' AND e.workspace_id = ?) OR (e.kind != 'math_symbol' AND l.entry_id IS NOT NULL))");
      params.unshift(filter.workspaceId);
      params.push(filter.workspaceId);
      sql = `SELECT e.data AS data, l.data AS link FROM dictionary_entries e
             LEFT JOIN dictionary_links l ON l.entry_id = e.id AND l.workspace_id = ?`;
    } else {
      if (filter.kind !== 'math_symbol') where.push("e.kind != 'math_symbol'");
      where.push(`(e.workspace_id IS NULL OR e.workspace_id ${NOT_TRASHED})`);
      sql = 'SELECT e.data AS data, NULL AS link FROM dictionary_entries e';
    }
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    sql += ' ORDER BY e.created_at, e.rowid';
    const rows = this.db.prepare(sql).all(...params) as Array<{ data: string; link: string | null }>;
    const hidden = new Set(
      filter.workspaceId ? [] : (this.db.prepare('SELECT workspace_id AS id FROM trashed_workspaces').all() as { id: string }[]).map((r) => r.id),
    );
    return rows.map((r) => ({
      entry: withoutPapers(JSON.parse(r.data) as DictionaryEntry, hidden),
      link: r.link ? (JSON.parse(r.link) as PaperDictionaryLink) : null,
    }));
  }

  async getDictionaryEntry(entryId: string): Promise<DictionaryEntry | null> {
    const row = this.db.prepare('SELECT data FROM dictionary_entries WHERE id = ?').get(entryId) as Row | undefined;
    return row ? (JSON.parse(row.data) as DictionaryEntry) : null;
  }

  async findDictionaryEntryByKey(kind: 'language_vocab' | 'domain_term', key: string): Promise<DictionaryEntry | null> {
    const row = this.db
      .prepare('SELECT data FROM dictionary_entries WHERE kind = ? AND merge_key = ?')
      .get(kind, dictionaryKey(key)) as Row | undefined;
    return row ? (JSON.parse(row.data) as DictionaryEntry) : null;
  }

  async upsertDictionaryEntry(entry: DictionaryEntry): Promise<DictionaryEntry> {
    const stored = { ...entry, updatedAt: nowIso() } as DictionaryEntry;
    const key = entryMergeKey(stored);
    const clash = key
      ? (this.db.prepare('SELECT id FROM dictionary_entries WHERE kind = ? AND merge_key = ? AND id != ?').get(stored.kind, key, stored.id) as
          | { id: string }
          | undefined)
      : undefined;
    if (clash) throw Object.assign(new Error(`duplicate dictionary key ${stored.kind}:${key}`), { code: 'BAD_REQUEST' });
    if (stored.kind === 'math_symbol' && !this.readWorkspace(stored.workspaceId)) throw notFound(`Workspace ${stored.workspaceId}`);
    this.db
      .prepare(
        `INSERT INTO dictionary_entries (id, kind, merge_key, workspace_id, search_text, mastery, created_at, data)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, merge_key = excluded.merge_key,
           workspace_id = excluded.workspace_id, search_text = excluded.search_text, mastery = excluded.mastery,
           data = excluded.data`,
      )
      .run(
        stored.id,
        stored.kind,
        key,
        stored.kind === 'math_symbol' ? stored.workspaceId : null,
        entrySearchText(stored),
        stored.kind === 'math_symbol' ? null : stored.masteryStatus,
        stored.createdAt,
        JSON.stringify(stored),
      );
    return stored;
  }

  async deleteDictionaryEntry(entryId: string): Promise<void> {
    this.db.prepare('DELETE FROM dictionary_entries WHERE id = ?').run(entryId);
  }

  async linkDictionaryEntry(link: PaperDictionaryLink): Promise<void> {
    if (!(await this.getDictionaryEntry(link.entryId))) throw notFound(`Dictionary entry ${link.entryId}`);
    if (!this.readWorkspace(link.workspaceId)) throw notFound(`Workspace ${link.workspaceId}`);
    this.db
      .prepare(
        `INSERT INTO dictionary_links (workspace_id, entry_id, data) VALUES (?, ?, ?)
         ON CONFLICT(workspace_id, entry_id) DO UPDATE SET data = excluded.data`,
      )
      .run(link.workspaceId, link.entryId, JSON.stringify(link));
  }

  async unlinkDictionaryEntry(workspaceId: string, entryId: string): Promise<void> {
    this.db.prepare('DELETE FROM dictionary_links WHERE workspace_id = ? AND entry_id = ?').run(workspaceId, entryId);
  }

  // Read-next --------------------------------------------------------------------

  async listReadNext(workspaceId?: string): Promise<ReadNextItem[]> {
    const rows = workspaceId
      ? (this.db.prepare('SELECT data FROM read_next WHERE workspace_id = ? ORDER BY created_at DESC, rowid DESC').all(workspaceId) as Row[])
      : (this.db.prepare(`SELECT data FROM read_next WHERE workspace_id ${NOT_TRASHED} ORDER BY created_at DESC, rowid DESC`).all() as Row[]);
    return rows.map((r) => JSON.parse(r.data) as ReadNextItem);
  }

  async getReadNext(itemId: string): Promise<ReadNextItem | null> {
    const row = this.db.prepare('SELECT data FROM read_next WHERE id = ?').get(itemId) as Row | undefined;
    return row ? (JSON.parse(row.data) as ReadNextItem) : null;
  }

  async upsertReadNext(item: ReadNextItem): Promise<ReadNextItem> {
    if (!this.readWorkspace(item.workspaceId)) throw notFound(`Workspace ${item.workspaceId}`);
    this.db
      .prepare(
        `INSERT INTO read_next (id, workspace_id, created_at, data) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
      )
      .run(item.id, item.workspaceId, item.createdAt, JSON.stringify(item));
    return item;
  }

  async deleteReadNext(itemId: string): Promise<void> {
    this.db.prepare('DELETE FROM read_next WHERE id = ?').run(itemId);
  }

  // Paper relations ----------------------------------------------------------------

  async setPaperRelations(workspaceId: string, relations: PaperRelation[]): Promise<void> {
    if (!this.readWorkspace(workspaceId)) throw notFound(`Workspace ${workspaceId}`);
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM paper_relations WHERE workspace_id = ?').run(workspaceId);
      const ins = this.db.prepare('INSERT INTO paper_relations (workspace_id, ord, data) VALUES (?, ?, ?)');
      relations.forEach((r, i) => ins.run(workspaceId, i, JSON.stringify({ ...r, workspaceId })));
    });
    tx();
  }

  async listPaperRelations(): Promise<PaperRelation[]> {
    const rows = this.db.prepare('SELECT data FROM paper_relations ORDER BY workspace_id, ord').all() as Row[];
    return rows.map((r) => JSON.parse(r.data) as PaperRelation);
  }

  // Scholar cache --------------------------------------------------------------------

  async getScholarCache(key: string): Promise<VerifiedPaper | null> {
    const row = this.db.prepare('SELECT data FROM scholar_cache WHERE key = ?').get(key) as Row | undefined;
    return row ? (JSON.parse(row.data) as VerifiedPaper) : null;
  }

  async putScholarCache(key: string, value: VerifiedPaper): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO scholar_cache (key, data, fetched_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at`,
      )
      .run(key, JSON.stringify(value), value.fetchedAt);
  }

  // internals ---------------------------------------------------------------------------

  private readWorkspace(id: string): Workspace | null {
    const row = this.db.prepare('SELECT data FROM workspaces WHERE id = ?').get(id) as Row | undefined;
    return row ? (JSON.parse(row.data) as Workspace) : null;
  }

  private writeWorkspace(ws: Workspace) {
    this.db
      .prepare(
        `INSERT INTO workspaces (id, data, created_at, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      )
      .run(ws.id, JSON.stringify(ws), ws.createdAt, ws.updatedAt);
  }
}

/** A fresh ISO timestamp that is strictly later than `previous` (same-millisecond saves still advance). */
function nextTimestamp(previous: string): string {
  const now = nowIso();
  if (now > previous) return now;
  return new Date(Date.parse(previous) + 1).toISOString();
}

/** Ids are used as directory names; refuse anything that could escape the sources dir. */
export function safeSegment(id: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw Object.assign(new Error(`Invalid id: ${id}`), { code: 'BAD_REQUEST' });
  return id;
}
