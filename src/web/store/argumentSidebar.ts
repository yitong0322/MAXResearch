// Whether the argument is shown in its sidebar, second on the left. The tree view is the same once more, so beside it the sidebar
// is away until one asks for it; how it is beside the other views is remembered on this computer.
import { useSidebarPrefs } from './sidebarPrefs';
import { useWorkspaceStore, type WorkspaceState } from './workspaceStore';

const besideTree = ({ snapshot, ui }: WorkspaceState): boolean | null => (snapshot?.workspace.view === 'tree' ? ui.sidebarInTree : null);

export function useArgumentShown(): boolean {
  const here = useWorkspaceStore(besideTree);
  const elsewhere = useSidebarPrefs((s) => s.treeSidebarOpen);
  return here ?? elsewhere;
}

export const isArgumentShown = (): boolean => besideTree(useWorkspaceStore.getState()) ?? useSidebarPrefs.getState().treeSidebarOpen;

export function showArgument(open: boolean): void {
  const canvas = useWorkspaceStore.getState();
  if (besideTree(canvas) === null) useSidebarPrefs.getState().setTreeSidebarOpen(open);
  else {
    canvas.setSidebarInTree(open);
    if (open) useSidebarPrefs.getState().bump('tree');
  }
}
