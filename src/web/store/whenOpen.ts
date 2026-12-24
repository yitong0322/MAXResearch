import { useWorkspaceStore } from './workspaceStore';

/** An answer belongs to the document it was asked for: now, or as soon as that one is open again. */
export function whenOpen(workspaceId: string, act: () => void): void {
  const isOpen = () => useWorkspaceStore.getState().snapshot?.workspace.id === workspaceId;
  if (isOpen()) return act();
  const stop = useWorkspaceStore.subscribe(() => {
    if (!isOpen()) return;
    stop();
    queueMicrotask(act);
  });
}
