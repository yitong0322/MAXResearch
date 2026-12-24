// Linking two cards, or a figure and a card (连线, or L): the one that is pressed first is where the link starts, the next
// one where it goes. One may go to another view in between.
import { create } from 'zustand';
import { pickSection } from './picked';
import type { WorkspaceState } from './workspaceStore';

interface Linking {
  on: boolean;
  from: string | null;
}
const OFF: Linking = { on: false, from: null };
export const useLinking = create<Linking>()(() => OFF);

export const stopLinking = () => useLinking.setState(OFF);
export function startLinking(from: string | null = null): void {
  pickSection(null);
  useLinking.setState({ on: true, from });
}

/** There are two cards, or a card and a figure. */
export function canLink({ snapshot }: Pick<WorkspaceState, 'snapshot'>): boolean {
  const count = (type: string) => snapshot?.boxes.filter((b) => b.type === type).length ?? 0;
  const cards = count('fold');
  return cards > 1 || (cards > 0 && count('figure_table') > 0);
}
