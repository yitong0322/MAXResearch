// So that one sees what one is led to, or has just made: a branch or a filter that leaves it out is let go, and what it is
// folded in is opened.
import { isOnPage } from '../../shared/cardText';
import { cardOfWords, cardsOf, sectionsOf, type Outline } from '../../shared/outline';
import type { FoldBox, Quote } from '../../shared/types';
import { openedCards, rowOf } from '../views/readLayout';
import { isNarrowed, shownOutlineIn } from './paper';
import { useWorkspaceStore } from './workspaceStore';

const isIn = (outline: Outline, id: string): boolean =>
  sectionsOf(outline).some((n) => n.id === id) ||
  cardsOf(outline).some((c) => c.box.id === id) ||
  [outline.loose, ...cardsOf(outline)].some((c) => [...c.extras, ...c.highlights].some((b) => b.id === id));

/** A card, a block, marked words or a section. */
export function uncover(id: string): void {
  const state = useWorkspaceStore.getState();
  const shown = shownOutlineIn(state);
  if (!shown || !isNarrowed(state) || isIn(shown, id)) return;
  state.setHidden([]);
  state.setBranch(null);
}

/** Opens something in the view one is in, if it is not open yet. */
function open(id: string) {
  const { snapshot, ui, toggleOpened } = useWorkspaceStore.getState();
  if (!ui.opened[snapshot!.workspace.view].includes(id)) toggleOpened(id);
}

/** In 通读; nothing to do where the card shows already. */
export function unfold(cardId: string): void {
  const state = useWorkspaceStore.getState();
  const outline = shownOutlineIn(state);
  if (!outline || state.snapshot!.workspace.view !== 'read') return;
  const { level } = state.snapshot!.workspace.views.read;
  if (level === 'full' || openedCards(outline, level, new Set(state.ui.opened.read)).has(cardId)) return;
  const row = rowOf(outline, level, cardId);
  if (row) open(row);
}

/** To words of the paper, where they light up: on their page or in their paragraph, in 通读. Words of what a card, an
 * answer or a caption says lead to that, in the view that is open. */
export function goToWords(quote: Quote): void {
  const state = useWorkspaceStore.getState();
  // what a card says is in the card, in every view
  if (!isOnPage(quote) && (!quote.ranges.length || quote.written)) return state.focusBox(quote.boxId);
  state.setView('read');
  const outline = shownOutlineIn(useWorkspaceStore.getState());
  const about = isOnPage(quote) ? outline && cardOfWords(outline, quote)?.box.id : quote.boxId;
  if (about) unfold(about);
  state.goTo({ kind: 'words', quote });
}

/** To a page of the file: in 通读 it is on the canvas, elsewhere it opens beside that. */
export function goToPage(sourceId: string, page: number): void {
  const state = useWorkspaceStore.getState();
  if (state.snapshot?.workspace.view === 'read') state.goTo({ kind: 'page', sourceId, page });
  else state.openPdfPreview(sourceId, page);
}

/** The sentence of a card, or its points, in the view one is in. */
export function unfoldWords(box: FoldBox, words: 'takeaway' | 'key'): void {
  const { view, views } = useWorkspaceStore.getState().snapshot!.workspace;
  const { level } = views[view];
  const folded = level === 'topic' || (level === 'takeaway' && words === 'key');
  if (view === 'read') {
    if (folded) unfold(box.id);
    if (words === 'key') open(box.id);
  } else if (folded) open(view === 'tree' ? (box.treeNodeId ?? box.id) : box.id);
}
