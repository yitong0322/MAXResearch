// Papers being taken apart (拆解) in this window, and what the server makes for a document whose canvas is not on
// screen at that moment.
//
// A run goes on while the user reads another document. Its results are saved by the server as they are made, so a
// document that is opened later simply gets them with the copy it reads. The one gap is the moment a document is
// being read: the copy may have been taken just before a card was written, and the event for that card arrives while
// the canvas is not there yet. Whatever arrives for a document in that time is kept here and put on its canvas when
// it opens. It has to be: a canvas is saved whole, so a card it lacks would be deleted from the server at its next
// save.
import { create } from 'zustand';
import type { WorkspaceSnapshot } from '../../shared/types';

interface IngestActivity {
  /** document id → runs in flight */
  running: Record<string, number>;
  /**
   * Call when a run starts, with a way to stop it. Call the function it returns when the run is over, however it
   * ended.
   */
  begin(workspaceId: string, stop?: () => void): () => void;
}

/** document id → how to stop each of its runs */
const stops = new Map<string, Set<() => void>>();

export const useIngestActivity = create<IngestActivity>()((set) => ({
  running: {},
  begin(workspaceId, stop) {
    set((s) => ({ running: { ...s.running, [workspaceId]: (s.running[workspaceId] ?? 0) + 1 } }));
    if (stop) {
      if (!stops.has(workspaceId)) stops.set(workspaceId, new Set());
      stops.get(workspaceId)!.add(stop);
    }
    let over = false;
    return () => {
      if (over) return;
      over = true;
      if (stop) {
        stops.get(workspaceId)?.delete(stop);
        if (stops.get(workspaceId)?.size === 0) stops.delete(workspaceId);
      }
      set((s) => {
        const left = (s.running[workspaceId] ?? 0) - 1;
        const running = { ...s.running };
        if (left > 0) running[workspaceId] = left;
        else delete running[workspaceId];
        return { running };
      });
    };
  },
}));

export const isIngestRunning = (workspaceId: string): boolean => (useIngestActivity.getState().running[workspaceId] ?? 0) > 0;

export const useIngestRunning = (workspaceId: string): boolean => useIngestActivity((s) => (s.running[workspaceId] ?? 0) > 0);

/** The document is being deleted: stops its runs in this window (each once) and forgets what was kept for it. */
export function stopIngest(workspaceId: string): void {
  const running = [...(stops.get(workspaceId) ?? [])];
  stops.delete(workspaceId);
  for (const stop of running) stop();
  kept.delete(workspaceId);
}

// ---------------------------------------------------------------------------
// What arrives for a document while it is being read
// ---------------------------------------------------------------------------

/** Something done to a document; the same object comes back when there is nothing to do. */
export type Change = (snapshot: WorkspaceSnapshot) => WorkspaceSnapshot;

/** document id → reads of it in flight */
const readers = new Map<string, number>();
const kept = new Map<string, Change[]>();

/**
 * A document is about to be read from the server. From now until the function this returns is called (its canvas is
 * on screen, or the read was given up), what the server sends for it is kept for takeMissed.
 */
export function collectMissed(workspaceId: string): () => void {
  readers.set(workspaceId, (readers.get(workspaceId) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (readers.get(workspaceId) ?? 0) - 1;
    if (left > 0) {
      readers.set(workspaceId, left);
      return;
    }
    readers.delete(workspaceId);
    kept.delete(workspaceId); // nobody took it: a later read starts from the server's copy, which has it
  };
}

/**
 * Something the server made for a document that is not on screen. Kept only while that document is being read; otherwise
 * the copy a later read gets has it.
 */
export function rememberMissed(workspaceId: string, change: Change): void {
  if (readers.has(workspaceId)) kept.set(workspaceId, [...(kept.get(workspaceId) ?? []), change]);
}

/** What was kept for a document, for its canvas that is now on screen. Nothing is kept twice. */
export function takeMissed(workspaceId: string): Change | null {
  const changes = kept.get(workspaceId);
  kept.delete(workspaceId);
  return changes ? (snapshot) => changes.reduce((s, change) => change(s), snapshot) : null;
}
