// What the window is on right now: the page the counter names, and the section the sidebar lights up. The canvas says
// it whenever the window or what is in it moves.
import { create } from 'zustand';
import type { Sight } from '../views/places';

export const useSight = create<Sight>()(() => ({ page: null, sectionId: null }));

export function setSight({ page, sectionId }: Sight): void {
  const now = useSight.getState();
  const samePage = page?.page === now.page?.page && page?.sourceId === now.page?.sourceId;
  if (!samePage || sectionId !== now.sectionId) useSight.setState({ page: samePage ? now.page : page, sectionId });
}
