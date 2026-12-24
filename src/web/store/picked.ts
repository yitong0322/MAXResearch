// What is picked on the canvas: cards and blocks, a section of the argument, or a link. A section that is nothing but its
// card is picked with it, whichever of the two one presses; otherwise picking one lets go of the other.
import { sectionsOf, type OutlineNode } from '../../shared/outline';
import { outlineIn } from './paper';
import { useSidebarUi } from './sidebarUi';
import { useWorkspaceStore } from './workspaceStore';

const pick = (boxIds: string[], sectionId: string | null) => {
  useWorkspaceStore.getState().setSelectedBoxIds(boxIds);
  useSidebarUi.getState().setSelectedTreeNodeId(sectionId);
};

/** A stage of the argument is there with any card or with none. */
const onlyCard = ({ depth, cards, kids }: OutlineNode) => (depth > 0 && cards.length === 1 && !kids.length ? cards[0].box.id : null);

/** The card that a section is nothing but. One outside the argument stands in the tree as a section of its own id. */
function cardThatIs(sectionId: string): string | null {
  const outline = outlineIn(useWorkspaceStore.getState());
  const section = outline && sectionsOf(outline).find((n) => n.id === sectionId);
  if (section) return onlyCard(section);
  return outline?.loose.cards.some((c) => c.box.id === sectionId) ? sectionId : null;
}

export function pickSection(id: string | null): void {
  const card = id === null ? null : cardThatIs(id);
  pick(card ? [card] : [], id);
}

export function pickBoxes(ids: string[]): void {
  const outline = outlineIn(useWorkspaceStore.getState());
  const only = ids.length === 1 && outline;
  const section = only ? sectionsOf(only).find((n) => onlyCard(n) === ids[0])?.id : undefined;
  pick(ids, section ?? (only && only.loose.cards.some((c) => c.box.id === ids[0]) ? ids[0] : null));
}

/** `on`: the card or figure where it is written; `isNew`: one has yet to say what it means. */
export function pickLink(id: string, on: string | null = null, isNew = false): void {
  pick([], null);
  useWorkspaceStore.getState().setLink({ id, on, isNew });
}
