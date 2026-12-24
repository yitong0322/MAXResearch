// Questions on their way to the model and back. Not kept in the block that asks, which is gone for a while when one looks
// at another view. POST /qa/stream does not save: the question is kept with the document and saved first, and only when
// the answer is complete do the two go into the document together, as one undo step. When it fails nothing does.
import { create } from 'zustand';
import { newId, nowIso } from '../../shared/factories';
import type { QABox, QAMessage } from '../../shared/types';
import { api } from '../api/client';
import { whenOpen } from './whenOpen';
import { useWorkspaceStore } from './workspaceStore';

interface Asking {
  /** What has come of the answer; null when none is on its way. */
  answer: string | null;
  error: string | null;
}

const NOTHING: Asking = { answer: null, error: null };
const useAll = create<Record<string, Asking>>()(() => ({}));
const set = (boxId: string, asking: Asking) => useAll.setState({ [boxId]: asking });

export const useAsking = (boxId: string): Asking => useAll((all) => all[boxId] ?? NOTHING);

/** A question that is written, but not asked yet. No step to undo. */
export function keepQuestion(boxId: string, draft: string): void {
  useWorkspaceStore.getState().updateBoxPayload<'qa'>(boxId, (p) => ((p.draft ?? '') === draft ? p : { ...p, draft: draft || undefined }), { history: false });
}

export async function ask({ id, workspaceId }: QABox, question: string): Promise<void> {
  if (!question || typeof useAll.getState()[id]?.answer === 'string') return;
  set(id, { answer: '', error: null });
  keepQuestion(id, question);
  let answer = '';
  let error: string | null = null;
  try {
    await useWorkspaceStore.getState().flushSave();
    await api.qaStream(workspaceId, { qaBoxId: id, question }, (event) => {
      if (event.type === 'delta') {
        answer += event.text;
        set(id, { answer, error: null });
      } else if (event.type === 'done') {
        if (event.text) answer = event.text;
      } else if (event.type === 'error') {
        error = event.message;
      }
    });
    if (!error && !answer.trim()) error = '模型没有返回内容';
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  set(id, { answer: null, error });
  if (error) return;
  const turn: QAMessage[] = [
    { id: newId('msg'), role: 'user', content: question, createdAt: nowIso() },
    { id: newId('msg'), role: 'assistant', content: answer, createdAt: nowIso() },
  ];
  whenOpen(workspaceId, () =>
    useWorkspaceStore
      .getState()
      .updateBoxPayload<'qa'>(id, ({ draft: _asked, ...old }) => ({ ...old, messages: [...old.messages, ...turn], status: 'ready', errorMessage: undefined })),
  );
}
