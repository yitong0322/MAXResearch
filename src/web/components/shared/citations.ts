// The papers this one cites: having the server look one up and compare it with the open paper, and opening one as a
// document of its own.
import type { CitationCardBoxPayload } from '../../../shared/types';
import { api } from '../../api/client';
import { openDocumentFolderId, prepareToLeave, showCreatedDocument } from '../../store/documents';
import { deliver, inBox } from '../../store/fromServer';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';

/**
 * Citation cards a request of this window is filling. A saved card that says 'pending' without one has nothing coming:
 * its answer failed after the user had left the document, or the page was reloaded. The card offers the comparison
 * again then, instead of waiting for good.
 */
export const citationFillsInFlight = new Set<string>();

/**
 * Ask the server to verify and compare a cited paper; writes the payload (not undoable). Throws on failure.
 * The request names the card, so the server keeps the answer with the card's document: it is there when the document
 * is opened again, also when the user had moved to another one by the time the answer came. `readNextItemId` names
 * the queued paper the card was pulled from (its metadata is what the server starts from).
 */
export async function fillCitationCard(boxId: string, options: { readNextItemId?: string } = {}): Promise<void> {
  const store = useWorkspaceStore.getState();
  const box = findBox(store, boxId, 'citation');
  if (!box || citationFillsInFlight.has(boxId)) return;
  const write = (payload: Partial<CitationCardBoxPayload>) =>
    deliver(box.workspaceId, inBox(boxId, (b) => (b.type === 'citation' ? { ...b, payload: { ...b.payload, errorMessage: undefined, ...payload } } : b)));
  citationFillsInFlight.add(boxId); // before the card is drawn as waiting
  write({ status: 'pending' });
  try {
    await store.flushSave();
    const { payload } = await api.citationCard(box.workspaceId, {
      boxId,
      ...(options.readNextItemId ? { readNextItemId: options.readNextItemId } : {}),
      referenceIndex: box.payload.referenceIndex ?? undefined,
    });
    write({ ...payload, status: 'ready' });
  } catch (e) {
    write({ status: 'error', errorMessage: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally {
    citationFillsInFlight.delete(boxId);
  }
}

/** Sent to the window once a paper is on screen as a new document, so that the workbench starts to analyse it. */
export const PAPER_OPENED_EVENT = 'maxresearch:paper-opened';

/**
 * Create a document for this paper and switch to it, in the sidebar folder of the one that was open. Returns the new
 * document's id. Throws UnsavedChangesError (its message is for the user) when the open document has changes that cannot
 * be saved: nothing is made then. When the user has opened another document by the time the paper is fetched, that one
 * stays on screen.
 */
export async function openCitedPaper(input: string): Promise<string> {
  const ticket = await prepareToLeave();
  const res = await api.openPaper({ input, parentFolderId: openDocumentFolderId() });
  await showCreatedDocument(res.snapshot, ticket);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PAPER_OPENED_EVENT, { detail: { workspaceId: res.workspace.id, sourceId: res.source.id } }));
  }
  return res.workspace.id;
}
