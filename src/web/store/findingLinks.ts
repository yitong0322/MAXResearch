// 让 AI 找联系: the model reads the cards of a document and links those that belong together. How it is getting on is not
// kept in the panel it is asked from, which closes at once: components/panels/LinksFound shows it.
import { create } from 'zustand';
import { addLinks } from '../../shared/framework';
import type { RelationType } from '../../shared/types';
import { api } from '../api/client';
import { describeError } from '../utils/errorText';
import { stopLinking } from './linking';
import { whenOpen } from './whenOpen';
import { useWorkspaceStore } from './workspaceStore';

export interface FindingLinks {
  isRunning: boolean;
  /** The kind of every link that was added. */
  found: RelationType[];
  error: string | null;
}

/** By document. */
export const useFindingLinks = create<Record<string, FindingLinks>>()(() => ({}));
const set = (workspaceId: string, now: Partial<FindingLinks>) => useFindingLinks.setState({ [workspaceId]: { isRunning: false, found: [], error: null, ...now } });

export const forgetFoundLinks = (workspaceId: string): void => useFindingLinks.setState(({ [workspaceId]: _gone, ...others }) => others, true);

/** For the open document. What is found comes into it as one step. */
export async function findLinks(): Promise<void> {
  const { snapshot, flushSave } = useWorkspaceStore.getState();
  const id = snapshot?.workspace.id;
  if (!id || useFindingLinks.getState()[id]?.isRunning) return;
  stopLinking();
  set(id, { isRunning: true });
  try {
    await flushSave(); // the server reads the document as it is stored
    const { edges } = await api.findLinks(id);
    whenOpen(id, () => {
      const { change } = useWorkspaceStore.getState();
      const links = () => useWorkspaceStore.getState().snapshot!.edges;
      const before = links().length;
      change((s) => addLinks(s, edges));
      set(id, { found: links().slice(before).map((e) => e.relationType) });
    });
  } catch (e) {
    set(id, { error: describeError(e) });
  }
}
