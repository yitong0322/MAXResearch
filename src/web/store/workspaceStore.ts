// The open document: the loaded WorkspaceSnapshot, undo and redo, saving a moment after a change, and what the canvas,
// the panels and the cards have to know of each other (the view, the filter, what is picked, where to go, the one
// InfoTip, the drawers). Dictionary and read-next records live in ./knowledgeStore: they are not part of the snapshot.
//
// Rules for callers
// - Every change of the content is one undo step unless called with { history: false }. Which view is open, how much
//   text it shows and where its window stands are saved with the document but are nothing to undo.
// - What comes from the server goes through ./fromServer. It is nothing to undo either, and is still there when something
//   from before it is undone.
// - How the boxes of 嵌套框 stand is kept with the document as they are drawn (keepArrangement), which is no step of its
//   own; a step back brings back how they stood before it.
// - Before calling qa/interactive endpoints, await flushSave() so the server reads the latest canvas.
import { create } from 'zustand';
import { removeBoxes } from '../../shared/framework';
import { stagesOf, type FilterKind } from '../../shared/outline';
import type {
  ArgumentTreeNode,
  Arrangement,
  BoxOfType,
  BoxPayloadMap,
  BoxType,
  CanvasBox,
  CanvasEdge,
  DictionaryKind,
  PaperView,
  Quote,
  TextLevel,
  Viewport,
  ViewState,
  WorkspaceSnapshot,
} from '../../shared/types';
import { api } from '../api/client';
import { useSidebarUi } from './sidebarUi';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** The undoable part of the document. */
interface HistoryEntry {
  treeNodes: ArgumentTreeNode[];
  boxes: CanvasBox[];
  edges: CanvasEdge[];
  bilingualGlobal: boolean;
  arranged: Arrangement | null;
}

/** A place in the paper the view that is open goes to. */
export type Place =
  /** A card, a figure or a block. */
  | { kind: 'box'; id: string }
  | { kind: 'section'; id: string }
  | { kind: 'page'; sourceId: string; page: number }
  /** Words of the paper, which light up there. */
  | { kind: 'words'; quote: Quote };

/** `nonce` changes with every request, so that asking for the same place again goes there again. */
export type GoTo = Place & { nonce: number };

/**
 * InfoTip rule: at most one light popover on the whole canvas. Opening one (micro explanation, term micro note,
 * dictionary peek, sentence assist) replaces the previous one. `anchor` is a viewport rect (getBoundingClientRect).
 */
export type InfoTip =
  | { kind: 'citation'; id: string; anchor: AnchorRect; boxId: string; referenceIndexes: number[]; contextText: string }
  | { kind: 'concept'; id: string; anchor: AnchorRect; boxId: string | null; pageNumber: number | null; text: string; contextText: string }
  | { kind: 'term'; id: string; anchor: AnchorRect; boxId: string; entryId: string }
  | { kind: 'sentence'; id: string; anchor: AnchorRect; boxId: string; paragraphIndex: number; sentenceIndex: number };

export interface AnchorRect { x: number; y: number; w: number; h: number }

/** `on`: the card or figure where it was pressed; `isNew`: nothing was said about it yet. */
export interface PickedLink { id: string; on: string | null; isNew: boolean }

export interface DictionaryDrawerState {
  scope: 'paper' | 'global';
  tab: DictionaryKind;
  /** Scroll to / expand this entry. */
  entryId: string | null;
}

export interface UiState {
  /** Right-hand original PDF drawer. */
  pdfPreview: { sourceId: string; page: number } | null;
  goTo: GoTo | null;
  selectedBoxIds: string[];
  /** The link that is picked; then no box is. */
  link: PickedLink | null;
  /** The card or block that is open large, over the canvas; what leads to another place closes it. */
  openBoxId: string | null;
  /** The filter: the kinds of marks and meanings turned off, and 'unmarked' for the cards with none; nothing hidden when it is empty. */
  hidden: FilterKind[];
  /** Only this section of the argument and what is in it; null for the whole paper. */
  branchId: string | null;
  /** In each view, the sections and cards shown in full where the rest is folded to less text. */
  opened: Record<PaperView, string[]>;
  /** Whether the argument is shown in its sidebar beside the tree view as well; null: as beside the other views (see argumentSidebar). */
  sidebarInTree: boolean | null;
  infoTip: InfoTip | null;
  dictionaryDrawer: DictionaryDrawerState | null;
  readNextOpen: boolean;
  graphView: 'local' | 'global' | null;
}

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export interface ActionOptions {
  history?: boolean;
}

export interface WorkspaceState {
  snapshot: WorkspaceSnapshot | null;
  past: HistoryEntry[];
  future: HistoryEntry[];
  saveStatus: SaveStatus;
  saveError: string | null;
  ui: UiState;

  loadSnapshot(snapshot: WorkspaceSnapshot): void;
  reset(): void;

  /** Any change of the content, as one undo step; none when `fn` gives back what it got. */
  change(fn: (snapshot: WorkspaceSnapshot) => WorkspaceSnapshot, options?: ActionOptions): void;
  addBox(box: CanvasBox, options?: ActionOptions & { edges?: CanvasEdge[] }): void;
  updateBoxPayload<T extends BoxType>(
    boxId: string,
    patch: Partial<BoxPayloadMap[T]> | ((payload: BoxPayloadMap[T]) => BoxPayloadMap[T]),
    options?: ActionOptions,
  ): void;
  /** With a card goes the section that is nothing but it. What stood with a card or a figure stays. */
  removeBoxes(boxIds: string[], options?: ActionOptions): void;
  addEdge(edge: CanvasEdge, options?: ActionOptions): void;
  updateEdge(edgeId: string, patch: Partial<Omit<CanvasEdge, 'id' | 'workspaceId'>>, options?: ActionOptions): void;
  removeEdges(edgeIds: string[], options?: ActionOptions): void;
  /** Bilingual compare for the whole paper. Cards in 'en_only' still follow it (see getEffectiveBilingual). */
  setBilingualGlobal(on: boolean, options?: ActionOptions): void;

  setView(view: PaperView): void;
  /** How much text the open view shows. */
  setLevel(level: TextLevel): void;
  saveViewport(view: PaperView, viewport: Viewport): void;
  /** How the boxes of 嵌套框 stand now. Not undoable. */
  keepArrangement(arranged: Arrangement): void;

  /**
   * The user names the document (sidebar). From then on a paper's title does not replace the name. Not undoable;
   * triggers a save. `byUser: false` puts back a name the user did not give (a rename the server refused).
   */
  setWorkspaceTitle(title: string, byUser?: boolean): void;

  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;

  flushSave(): Promise<void>;

  openPdfPreview(sourceId: string, page: number): void;
  closePdfPreview(): void;
  goTo(place: Place): void;
  focusBox(boxId: string): void;
  setSelectedBoxIds(ids: string[]): void;
  setLink(link: PickedLink | null): void;
  openBox(boxId: string | null): void;
  setHidden(hidden: FilterKind[]): void;
  setBranch(treeNodeId: string | null): void;
  toggleOpened(id: string): void;
  setSidebarInTree(open: boolean): void;
  /** Opens this popover and closes any other one (single-InfoTip rule). */
  openInfoTip(tip: InfoTip): void;
  /** Closes the popover; with an id, only if that popover is the open one. */
  closeInfoTip(id?: string): void;
  openDictionaryDrawer(state: DictionaryDrawerState): void;
  closeDictionaryDrawer(): void;
  setReadNextOpen(open: boolean): void;
  setGraphView(view: 'local' | 'global' | null): void;
}

// ---------------------------------------------------------------------------
// Autosave configuration (injectable for tests)
// ---------------------------------------------------------------------------

export interface StoreConfig {
  saveDebounceMs: number;
  save: (snapshot: WorkspaceSnapshot) => Promise<unknown>;
  historyLimit: number;
}

const storeConfig: StoreConfig = {
  saveDebounceMs: 800,
  save: (snapshot) => api.saveSnapshot(snapshot),
  historyLimit: 100,
};

export function configureWorkspaceStore(patch: Partial<StoreConfig>) {
  Object.assign(storeConfig, patch);
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight: Promise<void> | null = null;

const initialUi = (): UiState => ({
  pdfPreview: null,
  goTo: null,
  selectedBoxIds: [],
  link: null,
  openBoxId: null,
  hidden: [],
  branchId: null,
  opened: { read: [], nested: [], tree: [] },
  sidebarInTree: false,
  infoTip: null,
  dictionaryDrawer: null,
  readNextOpen: false,
  graphView: null,
});

const arrangedIn = (s: WorkspaceSnapshot): Arrangement | null => s.workspace.views.nested.arranged ?? null;
/** With the boxes of 嵌套框 standing so; null: as they come out anew. */
export function arrangedSo(s: WorkspaceSnapshot, arranged: Arrangement | null): WorkspaceSnapshot {
  if (arrangedIn(s) === arranged) return s;
  const { views } = s.workspace;
  return { ...s, workspace: { ...s.workspace, views: { ...views, nested: { ...views.nested, arranged } } } };
}
const entryOf = (s: WorkspaceSnapshot): HistoryEntry => ({ treeNodes: s.treeNodes, boxes: s.boxes, edges: s.edges, bilingualGlobal: s.workspace.bilingualGlobal, arranged: arrangedIn(s) });
const restore = (s: WorkspaceSnapshot, { bilingualGlobal, arranged, ...content }: HistoryEntry): WorkspaceSnapshot =>
  arrangedSo({ ...s, ...content, workspace: { ...s.workspace, bilingualGlobal } }, arranged);

/** What is picked, open or looked at alone is let go once it is not there any more. */
function withoutGone(ui: UiState, snapshot: WorkspaceSnapshot): UiState {
  const isThere = (id: string | null) => snapshot.boxes.some((b) => b.id === id);
  const selectedBoxIds = ui.selectedBoxIds.every(isThere) ? ui.selectedBoxIds : ui.selectedBoxIds.filter(isThere);
  const openBoxId = isThere(ui.openBoxId) ? ui.openBoxId : null;
  const branchId = [...snapshot.treeNodes, ...stagesOf(snapshot)].some((n) => n.id === ui.branchId) ? ui.branchId : null;
  const link = snapshot.edges.some((e) => e.id === ui.link?.id) ? ui.link : null;
  return selectedBoxIds === ui.selectedBoxIds && openBoxId === ui.openBoxId && branchId === ui.branchId && link === ui.link ? ui : { ...ui, selectedBoxIds, openBoxId, branchId, link };
}

let goToNonce = 0;

export const useWorkspaceStore = create<WorkspaceState>()((set, get) => {
  const scheduleSave = () => {
    if (!get().snapshot) return;
    if (saveTimer) clearTimeout(saveTimer);
    set({ saveStatus: 'pending' });
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void runSave();
    }, storeConfig.saveDebounceMs);
  };

  const runSave = async (): Promise<void> => {
    if (inFlight) await inFlight;
    const snapshot = get().snapshot;
    if (!snapshot) return;
    set({ saveStatus: 'saving' });
    inFlight = (async () => {
      try {
        await storeConfig.save(snapshot);
        // a newer change may have been scheduled meanwhile; keep 'pending' in that case
        if (!saveTimer) set({ saveStatus: 'saved', saveError: null });
      } catch (e) {
        set({ saveStatus: 'error', saveError: e instanceof Error ? e.message : String(e) });
      }
    })();
    await inFlight;
    inFlight = null;
  };

  /** Apply a change to the snapshot, recording history unless disabled, then schedule a save. */
  const mutate = (fn: (s: WorkspaceSnapshot) => WorkspaceSnapshot, options: ActionOptions = {}) => {
    const current = get().snapshot;
    if (!current) return;
    const next = fn(current);
    if (options.history === false) {
      // It goes for the states one can go back to as well, or undoing something from before would undo it, too.
      const along = (entry: HistoryEntry) => {
        const then = restore(current, entry);
        const changed = fn(then);
        return changed === then ? entry : entryOf(changed);
      };
      set((st) => ({ snapshot: next, past: st.past.map(along), future: st.future.map(along), ui: withoutGone(st.ui, next) }));
    }
    if (next === current) return;
    if (options.history !== false) {
      const past = [...get().past, entryOf(current)].slice(-storeConfig.historyLimit);
      set((st) => ({ snapshot: next, past, future: [], ui: withoutGone(st.ui, next) }));
    }
    scheduleSave();
  };

  const mapBoxes = (s: WorkspaceSnapshot, ids: Set<string>, fn: (b: CanvasBox) => CanvasBox): WorkspaceSnapshot => {
    let changed = false;
    const boxes = s.boxes.map((b) => {
      if (!ids.has(b.id)) return b;
      const nb = fn(b);
      if (nb !== b) changed = true;
      return nb;
    });
    return changed ? { ...s, boxes } : s;
  };

  /** Change what a view remembers, which is nothing to undo. */
  const mutateView = (view: PaperView | null, fn: (state: ViewState) => ViewState) =>
    mutate((s) => {
      const which = view ?? s.workspace.view;
      const state = s.workspace.views[which];
      const next = fn(state);
      return next === state ? s : { ...s, workspace: { ...s.workspace, views: { ...s.workspace.views, [which]: next } } };
    }, { history: false });

  /** Change what is opened in the view that is there. */
  const setOpened = (fn: (ids: string[]) => string[]) =>
    set((st) => {
      const view = st.snapshot?.workspace.view;
      return view ? { ui: { ...st.ui, opened: { ...st.ui.opened, [view]: fn(st.ui.opened[view]) } } } : st;
    });

  return {
    snapshot: null,
    past: [],
    future: [],
    saveStatus: 'idle',
    saveError: null,
    ui: initialUi(),

    loadSnapshot(snapshot) {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
      if (get().snapshot?.workspace.id !== snapshot.workspace.id) useSidebarUi.getState().setSelectedTreeNodeId(null);
      set({ snapshot, past: [], future: [], saveStatus: 'idle', saveError: null, ui: initialUi() });
    },

    reset() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
      inFlight = null;
      set({ snapshot: null, past: [], future: [], saveStatus: 'idle', saveError: null, ui: initialUi() });
    },

    change: mutate,

    addBox(box, options = {}) {
      mutate(
        (s) => ({
          ...s,
          boxes: [...s.boxes, box],
          edges: options.edges?.length ? [...s.edges, ...options.edges] : s.edges,
        }),
        options,
      );
    },

    updateBoxPayload(boxId, patch, options) {
      mutate(
        (s) =>
          mapBoxes(s, new Set([boxId]), (b) => {
            const payload =
              typeof patch === 'function'
                ? (patch as (p: unknown) => unknown)(b.payload)
                : { ...b.payload, ...(patch as object) };
            return { ...b, payload } as CanvasBox;
          }),
        options,
      );
    },

    removeBoxes(boxIds, options) {
      mutate((s) => removeBoxes(s, boxIds), options);
    },

    addEdge(edge, options) {
      mutate((s) => (s.edges.some((e) => e.id === edge.id) ? s : { ...s, edges: [...s.edges, edge] }), options);
    },

    updateEdge(edgeId, patch, options) {
      mutate((s) => ({ ...s, edges: s.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)) }), options);
    },

    removeEdges(edgeIds, options) {
      const ids = new Set(edgeIds);
      mutate((s) => ({ ...s, edges: s.edges.filter((e) => !ids.has(e.id)) }), options);
    },

    setBilingualGlobal(on, options) {
      mutate(
        (s) => (s.workspace.bilingualGlobal === on ? s : { ...s, workspace: { ...s.workspace, bilingualGlobal: on } }),
        options,
      );
    },

    setView(view) {
      // beside only one section of the tree it has all the others, and the way back to them
      if (get().snapshot?.workspace.view !== view) set((st) => ({ ui: { ...st.ui, sidebarInTree: st.ui.branchId ? null : false } }));
      mutate((s) => (s.workspace.view === view ? s : { ...s, workspace: { ...s.workspace, view } }), { history: false });
    },

    setLevel(level) {
      mutateView(null, (state) => (state.level === level ? state : { ...state, level }));
      setOpened(() => []);
    },

    saveViewport(view, viewport) {
      mutateView(view, (state) => ({ ...state, viewport }));
    },

    keepArrangement(arranged) {
      const s = get().snapshot;
      if (!s || JSON.stringify(arrangedIn(s)) === JSON.stringify(arranged)) return;
      set({ snapshot: arrangedSo(s, arranged) });
      scheduleSave();
    },

    setWorkspaceTitle(title, byUser = true) {
      mutate(
        (s) => {
          if (s.workspace.title === title && (s.workspace.titleSetByUser === true) === byUser) return s;
          const { titleSetByUser: _was, ...rest } = s.workspace;
          return { ...s, workspace: byUser ? { ...rest, title, titleSetByUser: true } : { ...rest, title } };
        },
        { history: false },
      );
    },

    undo() {
      const { snapshot, past, future } = get();
      if (!snapshot || past.length === 0) return;
      const then = restore(snapshot, past[past.length - 1]);
      set((st) => ({ snapshot: then, past: past.slice(0, -1), future: [entryOf(snapshot), ...future], ui: withoutGone(st.ui, then) }));
      scheduleSave();
    },

    redo() {
      const { snapshot, past, future } = get();
      if (!snapshot || future.length === 0) return;
      const then = restore(snapshot, future[0]);
      set((st) => ({ snapshot: then, past: [...past, entryOf(snapshot)], future: future.slice(1), ui: withoutGone(st.ui, then) }));
      scheduleSave();
    },

    canUndo: () => get().past.length > 0,
    canRedo: () => get().future.length > 0,

    async flushSave() {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
        await runSave();
      } else if (inFlight) {
        await inFlight;
      } else if (get().saveStatus === 'error') {
        await runSave(); // the last save failed, so what is on the canvas is still unsaved: try again
      }
    },

    openPdfPreview(sourceId, page) {
      set((st) => ({ ui: { ...st.ui, pdfPreview: { sourceId, page }, openBoxId: null } }));
    },
    closePdfPreview() {
      set((st) => ({ ui: { ...st.ui, pdfPreview: null } }));
    },
    goTo(place) {
      set((st) => ({ ui: { ...st.ui, goTo: { ...place, nonce: ++goToNonce }, openBoxId: null } }));
    },
    focusBox(boxId) {
      get().goTo({ kind: 'box', id: boxId });
    },
    setSelectedBoxIds(ids) {
      set((st) => ({ ui: { ...st.ui, selectedBoxIds: ids, link: null } }));
    },
    setLink(link) {
      set((st) => ({ ui: { ...st.ui, link } }));
    },
    openBox(openBoxId) {
      set((st) => ({ ui: { ...st.ui, openBoxId } }));
    },
    setHidden(hidden) {
      set((st) => ({ ui: { ...st.ui, hidden } }));
    },
    setBranch(branchId) {
      set((st) => ({ ui: { ...st.ui, branchId } }));
    },
    setSidebarInTree(sidebarInTree) {
      set((st) => ({ ui: { ...st.ui, sidebarInTree } }));
    },
    toggleOpened(id) {
      setOpened((ids) => (ids.includes(id) ? ids.filter((o) => o !== id) : [...ids, id]));
    },
    openInfoTip(tip) {
      set((st) => ({ ui: { ...st.ui, infoTip: tip } }));
    },
    closeInfoTip(id) {
      set((st) => (id && st.ui.infoTip?.id !== id ? st : { ui: { ...st.ui, infoTip: null } }));
    },
    openDictionaryDrawer(drawer) {
      set((st) => ({ ui: { ...st.ui, dictionaryDrawer: drawer, openBoxId: null } }));
    },
    closeDictionaryDrawer() {
      set((st) => ({ ui: { ...st.ui, dictionaryDrawer: null } }));
    },
    setReadNextOpen(open) {
      set((st) => ({ ui: { ...st.ui, readNextOpen: open } }));
    },
    setGraphView(view) {
      set((st) => ({ ui: { ...st.ui, graphView: view } }));
    },
  };
});

// ---------------------------------------------------------------------------
// Pure selectors (use with useWorkspaceStore(selector) or on a plain state object)
// ---------------------------------------------------------------------------

/** Whether a card shows the bilingual compare view: its own mode, or the switch for the whole paper. */
export const getEffectiveBilingual = (box: CanvasBox, bilingualGlobal: boolean): boolean =>
  box.type === 'fold' && (box.payload.bilingualMode === 'compare' || bilingualGlobal);

export function findBox<T extends BoxType>(state: Pick<WorkspaceState, 'snapshot'>, boxId: string, type?: T): BoxOfType<T> | undefined {
  const box = state.snapshot?.boxes.find((b) => b.id === boxId);
  if (!box || (type && box.type !== type)) return undefined;
  return box as BoxOfType<T>;
}
