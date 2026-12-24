// The Chinese of a card's sentences. It is asked for once, when it is first to be shown, and kept in the card. What the
// server cannot do, or leaves out, is asked for again only when the user says so.
import { useEffect } from 'react';
import { create } from 'zustand';
import { paragraphsMissingTranslation, translated } from '../../../shared/cardText';
import type { FoldBox } from '../../../shared/types';
import { api } from '../../api/client';
import { deliver, inBox } from '../../store/fromServer';
import { useWorkspaceStore } from '../../store/workspaceStore';

interface Asked { busy: boolean; failed: string | null; /** The paragraphs it was for. */ indexes: string }

/** What was asked for in this window, by card. */
const useAsked = create<Record<string, Asked>>()(() => ({}));
export const resetTranslations = () => useAsked.setState({}, true);

async function ask(boxId: string, indexes: string): Promise<void> {
  if (useAsked.getState()[boxId]?.busy) return;
  useAsked.setState({ [boxId]: { busy: true, failed: null, indexes } });
  let failed: string | null = null;
  try {
    const { flushSave, snapshot } = useWorkspaceStore.getState();
    const workspaceId = snapshot!.workspace.id;
    await flushSave();
    const { filled } = await api.translate(workspaceId, { boxId, paragraphIndexes: indexes.split(',').map(Number) });
    deliver(workspaceId, inBox(boxId, (b) => translated(b, filled)));
  } catch (e) {
    failed = e instanceof Error ? e.message : String(e);
  }
  useAsked.setState({ [boxId]: { busy: false, failed, indexes } });
}

/** Has the Chinese of a card fetched while it is `wanted`. `left`: what is missing still is not coming. */
export function useTranslation(box: FoldBox, wanted: boolean): { failed: string | null; left: boolean; retry(): void } {
  const missing = wanted ? paragraphsMissingTranslation(box.payload).join(',') : '';
  const asked = useAsked((s) => s[box.id]);
  const answered = asked !== undefined && !asked.busy && asked.indexes === missing;
  useEffect(() => {
    if (missing && !answered) void ask(box.id, missing);
  }, [box.id, missing, answered]);
  return { failed: missing && answered ? asked.failed : null, left: answered, retry: () => void ask(box.id, missing) };
}
