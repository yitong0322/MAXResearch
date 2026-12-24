// What the user does to the argument, in whichever view: new cards and sections, other places, other names, taking away.
// Each is one undo step. What it was about is picked afterwards, and something new is open for its name.
import { createBox, newId } from '../../../shared/factories';
import { addCard, addSection, dissolveSection, move, putOnPage, removeBoxes, removeSection, rename as named, reorder, spotAt, spotForPage, type Where } from '../../../shared/framework';
import { cardsOf, sectionsOf } from '../../../shared/outline';
import type { CanvasBox, FoldBox, FoldBoxPayload, WorkspaceSnapshot } from '../../../shared/types';
import { renameDocument } from '../../store/documents';
import { outlineIn } from '../../store/paper';
import { pickBoxes, pickSection } from '../../store/picked';
import { uncover, unfold } from '../../store/uncover';
import { arrangeAnew } from '../../store/arranging';
import { arrangedSo, findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { tidied } from '../../views/tidy';
import { drawnNow } from '../paper/useDrawn';
import { useCardEditing, useNaming } from '../../store/writing';
import { ROOT_ID } from '../../views/layout';
import type { Target } from '../../views/spots';
import { putBlock } from './boxActions';

const store = () => useWorkspaceStore.getState();

function addOwn(payload: Partial<FoldBoxPayload>, put: (s: WorkspaceSnapshot, card: FoldBox) => WorkspaceSnapshot): void {
  const { snapshot, change } = store();
  if (!snapshot) return;
  const card = createBox({ type: 'fold', workspaceId: snapshot.workspace.id, payload: { title: '新卡片', status: 'ready', userEdited: true, ...payload } });
  change((s) => put(s, card));
  if (!findBox(store(), card.id)) return;
  uncover(card.id);
  unfold(card.id);
  pickBoxes([card.id]);
  store().focusBox(card.id);
  useCardEditing.setState({ id: card.id, at: 'title', isNew: true });
}

/** A card of the user's own about a page of the file. In the argument it comes after the card that speaks about the page;
 * where there is none, one has to say which stage it is for, by carrying it there. */
export const addCardForPage = (sourceId: string, page: number): void => addOwn({ sourceId, pages: [page, page] }, (s, card) => addCard(s, card, spotForPage(s, sourceId, page)));

/** One about no page, at a place in the argument. */
export const addCardAt = (where: Where): void =>
  addOwn({}, (s, card) => {
    const spot = spotAt(s, where);
    return spot ? addCard(s, card, spot) : s;
  });

export function addSectionAt(where: Where): void {
  const id = newId('tn');
  store().change((s) => {
    const spot = spotAt(s, where);
    return spot ? addSection(s, { id, title: '新的一节' }, spot) : s;
  });
  if (!store().snapshot?.treeNodes.some((n) => n.id === id)) return;
  uncover(id);
  pickSection(id);
  store().goTo({ kind: 'section', id });
  useNaming.setState({ id });
}

const isBlock = (id: string): boolean => (findBox(store(), id)?.type ?? 'fold') !== 'fold';

function putThere(s: WorkspaceSnapshot, id: string, target: Target): WorkspaceSnapshot {
  if (target.to === 'page') return putOnPage(s, id, target.spot.sourceId, target.spot.page);
  const spot = target.to === 'framework' ? spotAt(s, target.where) : null;
  return spot ? move(s, id, spot) : s;
}

/** Whether letting go of a card, a section or a block there would change anything. */
export function goesThere(id: string, target: Target): boolean {
  const { snapshot } = store();
  return snapshot !== null && (isBlock(id) || putThere(snapshot, id, target) !== snapshot);
}

/** What was carried there belongs there from now on. */
export function putDown(id: string, target: Target): void {
  if (isBlock(id)) return putBlock(id, target);
  if (!goesThere(id, target)) return;
  store().change((s) => putThere(s, id, target));
  if (findBox(store(), id)) pickBoxes([id]);
  else pickSection(id);
}

/** A section, a card, or the paper itself (ROOT_ID), which goes by the name of its document. */
export function rename(id: string, title: string): void {
  const { snapshot, change } = store();
  if (!snapshot) return;
  if (id === ROOT_ID) renameDocument(snapshot.workspace.id, title).catch(() => undefined); // the list of documents says what went wrong
  else change((s) => named(s, id, title));
}

/** What the user wrote on a card, as one step. Its title is the name of its section as well. */
export function writeCard(id: string, { title, takeaway, key }: { title: string; takeaway: string; key: string[] }): void {
  store().change((s) => {
    const next = named(s, id, title.replace(/\s+/g, ' '));
    const levels = findBox({ snapshot: next }, id, 'fold')?.payload.levels;
    if (!levels || (takeaway === levels.takeaway && key.join('\n') === levels.key.join('\n'))) return next;
    const write = (b: CanvasBox): CanvasBox => (b.id === id && b.type === 'fold' ? { ...b, payload: { ...b.payload, levels: { takeaway: takeaway.trim(), key }, userEdited: true } } : b);
    return { ...next, boxes: next.boxes.map(write) };
  });
}

/** A card, or a section with everything in it; or only the level, and what is in it moves up. */
export function remove(id: string, what: 'all' | 'level' = 'all'): void {
  store().change((s) => (what === 'level' ? dissolveSection(s, id) : findBox({ snapshot: s }, id) ? removeBoxes(s, [id]) : removeSection(s, id)));
  pickSection(null);
}

/** What goes with a section, and how much the user made for it, which stays. (So do the figures, but those are the
 * paper's.) */
export function whatIsIn(id: string): { sections: number; cards: number; written: number } {
  const outline = outlineIn(store());
  const section = outline && sectionsOf(outline).find((n) => n.id === id);
  if (!section) return { sections: 0, cards: 0, written: 0 };
  const only = { ...outline, chapters: [section], loose: { cards: [], extras: [], highlights: [] } };
  const cards = cardsOf(only);
  const written = cards.flatMap((c) => c.extras).filter((e) => e.type !== 'figure_table').length;
  return { sections: sectionsOf(only).length - 1, cards: cards.length, written };
}

/** 整理: the sections of a box in the order that puts cards with a line between them near each other in the view that is
 * open, and the boxes arranged anew; one step to undo. */
export function tidy() {
  const drawn = drawnNow.current;
  const snapshot = store().snapshot;
  if (!drawn || !snapshot || drawn.view === 'read') return;
  const sizes = new Map(drawn.layout.items.map((i) => [i.id, { w: i.w, h: i.h }]));
  const order = tidied(drawn.outline, snapshot.edges, drawn.view, drawn.level, (id) => sizes.get(id) ?? { w: 256, h: 160 });
  store().change((s) => arrangedSo(order ? reorder(s, order) : s, null));
  arrangeAnew();
}
