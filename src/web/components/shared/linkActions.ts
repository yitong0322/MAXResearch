// Links by hand, from card to card or from a figure to a card: making one, saying what it means, changing that.
import { createEdge } from '../../../shared/factories';
import type { CanvasEdge, RelationType } from '../../../shared/types';
import { stopLinking, useLinking } from '../../store/linking';
import { pickLink, pickSection } from '../../store/picked';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { giveUp } from './boxActions';

const store = () => useWorkspaceStore.getState();
const isFigure = (id: string) => findBox(store(), id)?.type === 'figure_table';

/** What one can choose; anything else one names oneself. */
export const LINK_KINDS = ['supports_claim', 'ablation_proof', 'unverified_assumption', 'citation_ref'] as const satisfies readonly RelationType[];

/** Two have one link: where there is one already, that is what one gets to change. A figure is where a line from it to a
 * card starts, whichever of the two was pressed first. `to` is pressed last. */
function connect(from: string, to: string): void {
  const { snapshot, addEdge } = store();
  const there = snapshot!.edges.find((e) => [e.sourceBoxId, e.targetBoxId].includes(from) && [e.sourceBoxId, e.targetBoxId].includes(to));
  if (there) return pickLink(there.id, to);
  const [source, target] = isFigure(to) ? [to, from] : [from, to];
  const edge = createEdge({ workspaceId: snapshot!.workspace.id, sourceBoxId: source, targetBoxId: target, relationType: 'custom' });
  addEdge(edge);
  pickLink(edge.id, to, true);
}

/** While one links, a card or a figure is pressed: the first of the two, the first once more, which lets go of it, or the
 * second. Two figures are not linked: the second is the first then. */
export function pressCard(id: string): void {
  const { from } = useLinking.getState();
  if (!from || !findBox(store(), from)) return useLinking.setState({ from: id });
  if (from === id) return useLinking.setState({ from: null });
  if (isFigure(from) && isFigure(id)) return useLinking.setState({ from: id });
  stopLinking();
  connect(from, id);
}

type Said = Partial<Pick<CanvasEdge, 'relationType' | 'label' | 'sourceBoxId' | 'targetBoxId'>>;
/** The first thing one says about a new link is part of making it. Saying what it says already changes nothing. */
function change(id: string, said: Said, settles: boolean): void {
  const { ui: { link }, snapshot, updateEdge, setLink } = store();
  const edge = snapshot?.edges.find((e) => e.id === id);
  if (!edge || (Object.keys(said) as Array<keyof Said>).every((k) => edge[k] === said[k])) return;
  const isNew = link?.id === id && link.isNew;
  updateEdge(id, said, { history: !isNew });
  if (isNew && settles) setLink({ ...link, isNew: false });
}
export const sayKind = (id: string, relationType: RelationType) => change(id, { relationType, label: null }, true);
export const nameLink = (id: string, label: string) => change(id, { relationType: 'custom', label }, true);
export const turnRound = ({ id, sourceBoxId, targetBoxId }: CanvasEdge) => change(id, { sourceBoxId: targetBoxId, targetBoxId: sourceBoxId }, false);

/** Lets go of whatever is picked; a new link about which nothing was said goes away again. */
export function letGo(): void {
  const { link } = store().ui;
  pickSection(null);
  if (link?.isNew) giveUp(link.id);
}
