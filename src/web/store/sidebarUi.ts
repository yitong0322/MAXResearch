// What the sidebar is doing right now that has to be known outside one of its parts, or that has to outlive a
// part of it leaving the screen: which row has its name being typed, and how the argument tree is folded.
// Unlike sidebarPrefs this is not kept between visits.
import { create } from 'zustand';

export interface SidebarUi {
  /** The row (document or folder) whose name is being typed, or null. */
  renamingId: string | null;
  setRenamingId(id: string | null): void;
  /** Nodes of the argument tree that are folded. (Ids are unique across documents, so one list serves all.) */
  closedTreeNodeIds: string[];
  toggleTreeNodeClosed(id: string): void;
  /** The node of the argument tree that was picked last, or null. */
  selectedTreeNodeId: string | null;
  setSelectedTreeNodeId(id: string | null): void;
}

export const useSidebarUi = create<SidebarUi>()((set) => ({
  renamingId: null,
  setRenamingId: (renamingId) => set({ renamingId }),
  closedTreeNodeIds: [],
  toggleTreeNodeClosed: (id) =>
    set((s) => ({ closedTreeNodeIds: s.closedTreeNodeIds.includes(id) ? s.closedTreeNodeIds.filter((x) => x !== id) : [...s.closedTreeNodeIds, id] })),
  selectedTreeNodeId: null,
  setSelectedTreeNodeId: (selectedTreeNodeId) => set({ selectedTreeNodeId }),
}));

/** Whether a section is the one that was picked last. */
export const useIsPicked = (node: { id: string } | null): boolean => useSidebarUi((s) => node !== null && s.selectedTreeNodeId === node.id);
