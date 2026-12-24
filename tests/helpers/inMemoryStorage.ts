// In-memory StorageAdapter for tests. Same contract as the SQLite adapter (src/shared/adapters.ts), no persistence.
import type { StorageAdapter } from '../../src/shared/adapters';
import { withoutPapers } from '../../src/shared/dictionary';
import { createWorkspace, emptySnapshot, nowIso } from '../../src/shared/factories';
import { addLinks } from '../../src/shared/framework';
import type { StoredTrashItem } from '../../src/shared/safety';
import { dictionaryKey } from '../../src/shared/text';
import type {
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
} from '../../src/shared/types';

const clone = <T>(v: T): T => structuredClone(v);
const laterThan = (iso: string): string => new Date(Math.max(Date.now(), Date.parse(iso) + 1)).toISOString();
const notFound = (what: string) => Object.assign(new Error(`${what} not found`), { code: 'NOT_FOUND' });

function entryKey(e: DictionaryEntry): string | null {
  if (e.kind === 'language_vocab') return `language_vocab:${dictionaryKey(e.lemma)}`;
  if (e.kind === 'domain_term') return `domain_term:${dictionaryKey(e.canonicalTerm)}`;
  return null;
}

function entryText(e: DictionaryEntry): string {
  if (e.kind === 'language_vocab') return [e.lemma, e.contextualMeaningZh, ...e.collocations].join(' ');
  if (e.kind === 'domain_term') return [e.canonicalTerm, ...e.aliases, e.intuitionZh].join(' ');
  return [e.latexSymbol, e.meaningZh, e.dimensionsOrType ?? ''].join(' ');
}

export class InMemoryStorageAdapter implements StorageAdapter {
  private snapshots = new Map<string, WorkspaceSnapshot>();
  private layout: LibraryLayoutNode[] | null = null;
  private parsed = new Map<string, ParsedPaper>();
  private entries = new Map<string, DictionaryEntry>();
  private links = new Map<string, PaperDictionaryLink>(); // `${workspaceId}|${entryId}`
  private readNext = new Map<string, ReadNextItem>();
  private relations = new Map<string, PaperRelation[]>();
  private scholar = new Map<string, VerifiedPaper>();
  private trash: StoredTrashItem[] = [];
  /** Workspaces held by an item of the trash. */
  private trashed = new Set<string>();

  constructor(initial: WorkspaceSnapshot[] = []) {
    for (const s of initial) this.snapshots.set(s.workspace.id, clone(s));
  }

  // Workspaces -----------------------------------------------------------------

  async createWorkspace(input: { title: string; paper?: PaperMeta | null }): Promise<Workspace> {
    const ws = createWorkspace(input.title, undefined, input.paper ?? null);
    this.snapshots.set(ws.id, emptySnapshot(ws));
    return clone(ws);
  }

  async listWorkspaces(): Promise<Workspace[]> {
    return [...this.snapshots.values()]
      .filter((s) => !this.trashed.has(s.workspace.id))
      .map((s) => clone(s.workspace))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async listTrash(): Promise<StoredTrashItem[]> {
    return clone([...this.trash].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)));
  }

  async addToTrash(item: StoredTrashItem): Promise<void> {
    this.trash.unshift(clone(item));
    for (const id of item.workspaceIds) if (this.snapshots.has(id)) this.trashed.add(id);
  }

  async removeFromTrash(id: string): Promise<StoredTrashItem | null> {
    const item = this.trash.find((t) => t.id === id);
    if (!item) return null;
    this.trash = this.trash.filter((t) => t !== item);
    for (const w of item.workspaceIds) this.trashed.delete(w);
    return clone(item);
  }

  async isInTrash(workspaceId: string): Promise<boolean> {
    return this.trashed.has(workspaceId);
  }

  async getWorkspaceSnapshot(workspaceId: string): Promise<WorkspaceSnapshot | null> {
    const s = this.snapshots.get(workspaceId);
    return s ? clone(s) : null;
  }

  async saveWorkspaceSnapshot(snapshot: WorkspaceSnapshot): Promise<WorkspaceSnapshot> {
    const existing = this.snapshots.get(snapshot.workspace.id);
    const next = clone(snapshot);
    next.workspace.updatedAt = nowIso();
    if (existing) next.workspace.createdAt = existing.workspace.createdAt;
    // sources are owned by saveSourceDocument; keep the stored ones
    next.sources = existing ? existing.sources : next.sources;
    // 问答记录 stay when the snapshot does not say what they are
    if (!next.asked && existing?.asked) next.asked = existing.asked;
    this.snapshots.set(next.workspace.id, next);
    return clone(next);
  }

  async addBox(box: CanvasBox): Promise<void> {
    const s = this.snapshots.get(box.workspaceId);
    if (!s) throw notFound(`workspace ${box.workspaceId}`);
    s.boxes.push(clone(box));
    s.workspace.updatedAt = laterThan(s.workspace.updatedAt);
  }

  async updateBox(workspaceId: string, boxId: string, change: (box: CanvasBox) => CanvasBox): Promise<CanvasBox | null> {
    const s = this.snapshots.get(workspaceId);
    const i = s?.boxes.findIndex((b) => b.id === boxId) ?? -1;
    if (!s || i < 0) return null;
    s.boxes[i] = clone(change(clone(s.boxes[i])));
    s.workspace.updatedAt = laterThan(s.workspace.updatedAt);
    return clone(s.boxes[i]);
  }

  async addLinks(workspaceId: string, links: CanvasEdge[]): Promise<CanvasEdge[]> {
    const s = this.snapshots.get(workspaceId);
    if (!s) return [];
    const added = addLinks(s, clone(links)).edges.slice(s.edges.length);
    if (added.length) this.snapshots.set(workspaceId, { ...s, edges: [...s.edges, ...added], workspace: { ...s.workspace, updatedAt: laterThan(s.workspace.updatedAt) } });
    return clone(added);
  }

  async updateWorkspace(workspaceId: string, patch: Partial<Pick<Workspace, 'title' | 'paper' | 'titleSetByUser'>>): Promise<Workspace> {
    const s = this.snapshots.get(workspaceId);
    if (!s) throw notFound(`workspace ${workspaceId}`);
    s.workspace = { ...s.workspace, ...clone(patch), updatedAt: nowIso() };
    return clone(s.workspace);
  }

  async getLibraryLayout(): Promise<LibraryLayoutNode[] | null> {
    return this.layout ? clone(this.layout) : null;
  }

  async saveLibraryLayout(layout: LibraryLayoutNode[]): Promise<void> {
    this.layout = clone(layout);
  }

  async deleteWorkspace(workspaceId: string): Promise<void> {
    const s = this.snapshots.get(workspaceId);
    if (s) for (const src of s.sources) this.parsed.delete(src.id);
    this.snapshots.delete(workspaceId);
    for (const [k, l] of this.links) if (l.workspaceId === workspaceId) this.links.delete(k);
    for (const [id, e] of this.entries) {
      if (e.kind === 'math_symbol' && e.workspaceId === workspaceId) this.entries.delete(id);
      else if (e.kind === 'domain_term') e.paperRoles = e.paperRoles.filter((r) => r.workspaceId !== workspaceId);
      else if (e.kind === 'language_vocab') e.examples = e.examples.filter((x) => x.workspaceId !== workspaceId);
    }
    for (const [id, item] of this.readNext) if (item.workspaceId === workspaceId) this.readNext.delete(id);
    this.relations.delete(workspaceId);
    this.trashed.delete(workspaceId);
  }

  // Sources --------------------------------------------------------------------

  async saveSourceDocument(doc: SourceDocument): Promise<SourceDocument> {
    const s = this.snapshots.get(doc.workspaceId);
    if (!s) throw notFound(`workspace ${doc.workspaceId}`);
    s.sources = s.sources.filter((d) => d.id !== doc.id).concat(clone(doc));
    return clone(doc);
  }

  async getSourceDocument(sourceId: string): Promise<SourceDocument | null> {
    for (const s of this.snapshots.values()) {
      const d = s.sources.find((x) => x.id === sourceId);
      if (d) return clone(d);
    }
    return null;
  }

  async saveParsedPaper(sourceId: string, parsed: ParsedPaper): Promise<void> {
    if (!(await this.getSourceDocument(sourceId))) throw notFound(`source ${sourceId}`);
    this.parsed.set(sourceId, clone(parsed));
  }

  async getParsedPaper(sourceId: string): Promise<ParsedPaper | null> {
    const p = this.parsed.get(sourceId);
    return p ? clone(p) : null;
  }

  async listParsedPapers(): Promise<Array<{ workspaceId: string; sourceId: string; parsed: ParsedPaper }>> {
    const out: Array<{ workspaceId: string; sourceId: string; parsed: ParsedPaper }> = [];
    for (const s of this.snapshots.values()) {
      for (const src of s.sources) {
        const p = this.parsed.get(src.id);
        if (p) out.push({ workspaceId: s.workspace.id, sourceId: src.id, parsed: clone(p) });
      }
    }
    return out;
  }

  // Dictionary -------------------------------------------------------------------

  async listDictionary(filter: DictionaryFilter = {}): Promise<PaperDictionaryItem[]> {
    const q = filter.query?.toLowerCase();
    const out: PaperDictionaryItem[] = [];
    for (const e of this.entries.values()) {
      if (filter.kind && e.kind !== filter.kind) continue;
      if (filter.mastery && (e.kind === 'math_symbol' || e.masteryStatus !== filter.mastery)) continue;
      if (q && !entryText(e).toLowerCase().includes(q)) continue;
      let link: PaperDictionaryLink | null = null;
      if (filter.workspaceId) {
        if (e.kind === 'math_symbol') {
          if (e.workspaceId !== filter.workspaceId) continue;
        } else {
          link = this.links.get(`${filter.workspaceId}|${e.id}`) ?? null;
          if (!link) continue;
        }
      } else if (e.kind === 'math_symbol' && filter.kind !== 'math_symbol') {
        continue; // global lists show symbols only when asked for explicitly
      } else if (e.kind === 'math_symbol' && this.trashed.has(e.workspaceId)) {
        continue;
      }
      out.push({ entry: filter.workspaceId ? clone(e) : withoutPapers(clone(e), this.trashed), link: link ? clone(link) : null });
    }
    return out.sort((a, b) => a.entry.createdAt.localeCompare(b.entry.createdAt));
  }

  async getDictionaryEntry(entryId: string): Promise<DictionaryEntry | null> {
    const e = this.entries.get(entryId);
    return e ? clone(e) : null;
  }

  async findDictionaryEntryByKey(kind: 'language_vocab' | 'domain_term', key: string): Promise<DictionaryEntry | null> {
    const wanted = `${kind}:${dictionaryKey(key)}`;
    for (const e of this.entries.values()) if (entryKey(e) === wanted) return clone(e);
    return null;
  }

  async upsertDictionaryEntry(entry: DictionaryEntry): Promise<DictionaryEntry> {
    const key = entryKey(entry);
    if (key) {
      for (const e of this.entries.values()) {
        if (e.id !== entry.id && entryKey(e) === key) {
          throw Object.assign(new Error(`duplicate dictionary key ${key}`), { code: 'BAD_REQUEST' });
        }
      }
    }
    const stored = { ...clone(entry), updatedAt: nowIso() } as DictionaryEntry;
    this.entries.set(entry.id, stored);
    return clone(stored);
  }

  async deleteDictionaryEntry(entryId: string): Promise<void> {
    this.entries.delete(entryId);
    for (const [k, l] of this.links) if (l.entryId === entryId) this.links.delete(k);
  }

  async linkDictionaryEntry(link: PaperDictionaryLink): Promise<void> {
    if (!this.entries.has(link.entryId)) throw notFound(`dictionary entry ${link.entryId}`);
    this.links.set(`${link.workspaceId}|${link.entryId}`, clone(link));
  }

  async unlinkDictionaryEntry(workspaceId: string, entryId: string): Promise<void> {
    this.links.delete(`${workspaceId}|${entryId}`);
  }

  // Read-next ----------------------------------------------------------------------

  async listReadNext(workspaceId?: string): Promise<ReadNextItem[]> {
    return [...this.readNext.values()]
      .filter((i) => (workspaceId ? i.workspaceId === workspaceId : !this.trashed.has(i.workspaceId)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(clone);
  }

  async getReadNext(itemId: string): Promise<ReadNextItem | null> {
    const i = this.readNext.get(itemId);
    return i ? clone(i) : null;
  }

  async upsertReadNext(item: ReadNextItem): Promise<ReadNextItem> {
    this.readNext.set(item.id, clone(item));
    return clone(item);
  }

  async deleteReadNext(itemId: string): Promise<void> {
    this.readNext.delete(itemId);
  }

  // Paper relations -------------------------------------------------------------------

  async setPaperRelations(workspaceId: string, relations: PaperRelation[]): Promise<void> {
    this.relations.set(workspaceId, clone(relations));
  }

  async listPaperRelations(): Promise<PaperRelation[]> {
    return [...this.relations.values()].flat().map(clone);
  }

  // Scholar cache -----------------------------------------------------------------------

  async getScholarCache(key: string): Promise<VerifiedPaper | null> {
    const v = this.scholar.get(key);
    return v ? clone(v) : null;
  }

  async putScholarCache(key: string, value: VerifiedPaper): Promise<void> {
    this.scholar.set(key, clone(value));
  }
}
