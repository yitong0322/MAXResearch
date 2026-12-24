// The conversations of the chat: a paper keeps its records (snapshot.asked),
// and each record says which conversation it is in (`thread`). A conversation is named by its first question until it
// is given a name, kept on its first record (`threadTitle`). Records from before conversations are one of their own.
// Which conversation is open is remembered for each paper while the window is open; the newest opens first. A new one
// has no records until its first message, so there is nothing to keep or clean up for one that was never used.
import { create } from 'zustand';
import type { AskRecord } from '../../shared/ask';
import type { WorkspaceSnapshot } from '../../shared/types';
import { api } from '../api/client';
import { useAskAi } from './askAi';
import { useWorkspaceStore } from './workspaceStore';

/** The conversation of the records from before there were conversations. */
export const FIRST_THREAD = 'main';
export const threadOf = (r: AskRecord): string => r.thread ?? FIRST_THREAD;

export interface ChatThread {
  id: string;
  title: string;
  /** How many turns it has. */
  turns: number;
}

interface ChatThreadsState {
  /** For each paper: the conversation open in it; null for a new one not yet begun; none for the newest. */
  open: Record<string, string | null>;
}

export const useChatThreads = create<ChatThreadsState>()(() => ({ open: {} }));

/** The conversations of a paper, the one written in last first. */
export function threadsOf(records: readonly AskRecord[]): ChatThread[] {
  const byId = new Map<string, ChatThread & { last: number }>();
  records.forEach((r, i) => {
    const id = threadOf(r);
    const now = byId.get(id);
    if (now) {
      now.turns += 1;
      now.last = i;
      if (r.threadTitle) now.title = r.threadTitle;
    } else byId.set(id, { id, title: r.threadTitle || r.question, turns: 1, last: i });
  });
  return [...byId.values()].sort((a, b) => b.last - a.last).map(({ last: _, ...thread }) => thread);
}

/** The conversation open in `snapshot`: the one chosen, else the newest; null for a new one. */
export function openThread(snapshot: Pick<WorkspaceSnapshot, 'workspace' | 'asked'>, open: ChatThreadsState['open'] = useChatThreads.getState().open): string | null {
  const chosen = open[snapshot.workspace.id];
  if (chosen === null) return null;
  const records = snapshot.asked ?? [];
  // one chosen has records, or its first message is on its way; else it is gone (deleted, or never answered)
  const there = (id: string) => records.some((r) => threadOf(r) === id) || useAskAi.getState().pending.some((p) => p.workspaceId === snapshot.workspace.id && p.thread === id);
  return chosen !== undefined && there(chosen) ? chosen : (threadsOf(records)[0]?.id ?? null);
}

/** The records of a conversation, oldest first. */
export const recordsIn = (records: readonly AskRecord[], thread: string | null): AskRecord[] => (thread === null ? [] : records.filter((r) => threadOf(r) === thread));

/** Opens a conversation of the paper that is open; null for a new one. */
export function chooseThread(workspaceId: string, thread: string | null): void {
  useChatThreads.setState((s) => ({ open: { ...s.open, [workspaceId]: thread } }));
}

/** Names a conversation; an empty name goes back to its first question. */
export function renameThread(thread: string, title: string): void {
  const name = title.trim().slice(0, 200);
  useWorkspaceStore.getState().change(
    (s) => {
      const first = (s.asked ?? []).find((r) => threadOf(r) === thread);
      return { ...s, asked: (s.asked ?? []).map((r) => (r === first ? withTitle(r, name) : r)) };
    },
    { history: false },
  );
}

const withTitle = (r: AskRecord, title: string): AskRecord => {
  const { threadTitle: _, ...rest } = r;
  return title && title !== r.question ? { ...rest, threadTitle: title } : rest;
};

/** Deletes a conversation with its turns and the files sent in it; the newest left opens. */
export function deleteThread(thread: string): void {
  const store = useWorkspaceStore.getState();
  const snapshot = store.snapshot;
  if (!snapshot) return;
  const gone = recordsIn(snapshot.asked ?? [], thread);
  store.change((s) => ({ ...s, asked: (s.asked ?? []).filter((r) => threadOf(r) !== thread) }), { history: false });
  for (const a of gone.flatMap((r) => r.attachments ?? [])) void api.deleteChatFile(snapshot.workspace.id, a.id).catch(() => undefined);
  useChatThreads.setState((s) => {
    const { [snapshot.workspace.id]: _, ...open } = s.open;
    return { open };
  });
}
