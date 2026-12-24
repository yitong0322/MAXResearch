// Cards written before say some things twice. When their document is opened, the points that only say the sentence above them
// once more are taken out, as they are for new cards (ingestPipeline). What the user has written stays as it is, and so does
// a point with something marked in it that is not in the sentence word for word.
import type { StorageAdapter } from '../../shared/adapters';
import { isOnPage, markedIn, withoutRepeats } from '../../shared/cardText';
import type { CanvasBox, WorkspaceSnapshot } from '../../shared/types';

export async function dropRepeats(snapshot: WorkspaceSnapshot, storage: StorageAdapter): Promise<WorkspaceSnapshot> {
  const marked = markedIn(snapshot.boxes);
  const once = (box: CanvasBox): CanvasBox => {
    if (box.type !== 'fold' || box.payload.userEdited) return box;
    const words = marked.flatMap(({ quote }) => (!isOnPage(quote) && quote.boxId === box.id ? [quote.text] : []));
    const levels = withoutRepeats(box.payload.levels, (point) => words.some((w) => point.includes(w) && !box.payload.levels.takeaway.includes(w)));
    return levels === box.payload.levels ? box : { ...box, payload: { ...box.payload, levels } };
  };
  const boxes = snapshot.boxes.map(once);
  const changed = boxes.filter((b, i) => b !== snapshot.boxes[i]);
  for (const { id } of changed) await storage.updateBox(snapshot.workspace.id, id, once);
  return changed.length ? { ...snapshot, boxes } : snapshot;
}
