// Dictionary and read-next state of the open paper (not part of the canvas snapshot, never undoable).
// FoldBoxes read mastery from here to decide whether a term's first occurrence shows its micro note;
// the dictionary drawer, global dictionary view, micro card "+ 读后拓展" and read-next panel write through here.
//
// Every write goes to the server first and updates the store from the server's answer, so the store never shows
// something the server did not accept. Tests mock ../api/client.
import { create } from 'zustand';
import { api } from '../api/client';
import type { ReadNextCreateRequest, ReadNextUpdateRequest } from '../../shared/api';
import type { DictionaryEntry, MasteryStatus, PaperDictionaryItem, ReadNextItem } from '../../shared/types';

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface KnowledgeState {
  workspaceId: string | null;
  /** This paper's dictionary (vocab + terms linked to it, and its math symbols). */
  paperItems: PaperDictionaryItem[];
  /** Read-next items queued from this paper, newest first. */
  readNext: ReadNextItem[];
  status: LoadStatus;
  error: string | null;

  /** Load dictionary + read-next of a workspace (call when a workspace is opened). */
  loadForWorkspace(workspaceId: string): Promise<void>;
  reset(): void;
  /**
   * Merge items produced by the server (ingest `dictionary_ready`, `assist/collect`). With `forWorkspaceId`, the
   * document they were made for: left out when another document's dictionary is loaded by now.
   */
  mergeItems(items: PaperDictionaryItem[], forWorkspaceId?: string): void;
  /** PATCH the entry and store the server's version. */
  updateEntry(entryId: string, patch: Partial<DictionaryEntry>): Promise<DictionaryEntry>;
  setMastery(entryId: string, mastery: MasteryStatus): Promise<DictionaryEntry>;
  /** Remove from this paper only (global entry survives). */
  unlinkEntry(entryId: string): Promise<void>;
  addReadNext(body: ReadNextCreateRequest): Promise<ReadNextItem>;
  updateReadNext(itemId: string, body: ReadNextUpdateRequest): Promise<ReadNextItem>;
  removeReadNext(itemId: string): Promise<void>;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useKnowledgeStore = create<KnowledgeState>()((set, get) => {
  const replaceEntry = (entry: DictionaryEntry) =>
    set((st) => ({ paperItems: st.paperItems.map((it) => (it.entry.id === entry.id ? { ...it, entry } : it)) }));

  return {
    workspaceId: null,
    paperItems: [],
    readNext: [],
    status: 'idle',
    error: null,

    async loadForWorkspace(workspaceId) {
      set({ workspaceId, status: 'loading', error: null, paperItems: [], readNext: [] });
      try {
        const [dict, rn] = await Promise.all([api.getPaperDictionary(workspaceId), api.listReadNext(workspaceId)]);
        if (get().workspaceId !== workspaceId) return; // switched meanwhile
        set({ paperItems: dict.items, readNext: rn.items, status: 'ready' });
      } catch (e) {
        if (get().workspaceId === workspaceId) set({ status: 'error', error: errorText(e) });
      }
    },

    reset() {
      set({ workspaceId: null, paperItems: [], readNext: [], status: 'idle', error: null });
    },

    mergeItems(items, forWorkspaceId) {
      if (forWorkspaceId !== undefined && get().workspaceId !== forWorkspaceId) return;
      set((st) => {
        const byId = new Map(st.paperItems.map((it) => [it.entry.id, it]));
        for (const it of items) byId.set(it.entry.id, it);
        return { paperItems: [...byId.values()] };
      });
    },

    async updateEntry(entryId, patch) {
      const { entry } = await api.updateDictionaryEntry(entryId, { patch });
      replaceEntry(entry);
      return entry;
    },

    setMastery(entryId, mastery) {
      return get().updateEntry(entryId, { masteryStatus: mastery } as Partial<DictionaryEntry>);
    },

    async unlinkEntry(entryId) {
      const ws = get().workspaceId;
      if (!ws) return;
      await api.unlinkDictionaryEntry(ws, entryId);
      set((st) => ({ paperItems: st.paperItems.filter((it) => it.entry.id !== entryId) }));
    },

    async addReadNext(body) {
      const ws = get().workspaceId;
      if (!ws) throw new Error('No workspace loaded');
      const { item } = await api.addReadNext(ws, body);
      // listed only while the document it was queued from is still the one on screen
      if (get().workspaceId === ws) set((st) => ({ readNext: [item, ...st.readNext.filter((i) => i.id !== item.id)] }));
      return item;
    },

    async updateReadNext(itemId, body) {
      const { item } = await api.updateReadNext(itemId, body);
      set((st) => ({ readNext: st.readNext.map((i) => (i.id === item.id ? item : i)) }));
      return item;
    },

    async removeReadNext(itemId) {
      await api.deleteReadNext(itemId);
      set((st) => ({ readNext: st.readNext.filter((i) => i.id !== itemId) }));
    },
  };
});

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

/** Mastery of a vocab / term entry of this paper; undefined when unknown (treated as not mastered). */
export function masteryOf(state: Pick<KnowledgeState, 'paperItems'>, entryId: string): MasteryStatus | undefined {
  const e = state.paperItems.find((it) => it.entry.id === entryId)?.entry;
  return e && e.kind !== 'math_symbol' ? e.masteryStatus : undefined;
}

export function findEntry(state: Pick<KnowledgeState, 'paperItems'>, entryId: string): DictionaryEntry | undefined {
  return state.paperItems.find((it) => it.entry.id === entryId)?.entry;
}

/** Read-next counts shown in the bottom bar: "待读引用论文" and "待深挖概念". */
export function readNextCounts(state: Pick<KnowledgeState, 'readNext'>): { papers: number; concepts: number } {
  const pending = state.readNext.filter((i) => i.status === 'pending');
  return {
    papers: pending.filter((i) => i.kind === 'paper').length,
    concepts: pending.filter((i) => i.kind === 'concept').length,
  };
}
