// What the server makes for a document (an import, a card written again, its Chinese, a comparison) changes the document
// as it is by then, and in nothing but what was made: what the user did meanwhile stays. It is nothing to undo, and is
// still there when something from before it is undone (workspaceStore.change). It goes to the document it was made for,
// which need not be the one that is open when it comes.
import type { CanvasBox, PaperMeta, WorkspaceSnapshot } from '../../shared/types';
import { rememberMissed, type Change } from './ingestActivity';
import { useLibraryStore } from './libraryStore';
import { useWorkspaceStore } from './workspaceStore';

const withNew = <T extends { id: string }>(there: T[], list: readonly T[] = []): T[] => {
  const ids = new Set(there.map((x) => x.id));
  const more = list.filter((x) => !ids.has(x.id));
  return more.length ? [...there, ...more] : there;
};

/** Sections, cards, lines and files. Those that are there stay as they are; a line has to have both its ends. */
export const added = ({ boxes, treeNodes, edges = [], sources }: Partial<Pick<WorkspaceSnapshot, 'boxes' | 'treeNodes' | 'edges' | 'sources'>>): Change => (s) => {
  const all = withNew(s.boxes, boxes);
  const ids = new Set(all.map((b) => b.id));
  const next = { ...s, boxes: all, treeNodes: withNew(s.treeNodes, treeNodes), edges: withNew(s.edges, edges.filter((e) => ids.has(e.sourceBoxId) && ids.has(e.targetBoxId))), sources: withNew(s.sources, sources) };
  return (['boxes', 'treeNodes', 'edges', 'sources'] as const).every((k) => next[k] === s[k]) ? s : next;
};

/** Something in one card or block, if it is still there. */
export const inBox = (id: string, fn: (box: CanvasBox) => CanvasBox): Change => (s) =>
  s.boxes.some((b) => b.id === id) ? { ...s, boxes: s.boxes.map((b) => (b.id === id ? fn(b) : b)) } : s;

/** What is known about the paper, and its title, unless the user has given the document a name. */
export const withPaper = ({ title, paper }: { title: string; paper: PaperMeta | null }): Change => (s) => {
  const name = s.workspace.titleSetByUser ? s.workspace.title : title;
  return name === s.workspace.title && paper === s.workspace.paper ? s : { ...s, workspace: { ...s.workspace, title: name, paper } };
};

/** Puts it on the canvas when its document is the open one. Otherwise the server's copy has it, which the document gets
 * when it is opened; `rememberMissed` is for one that is just being read. The sidebar shows a new `title` at once. */
export function deliver(workspaceId: string, change: Change, title?: string): void {
  const open = useWorkspaceStore.getState();
  if (open.snapshot?.workspace.id === workspaceId) return open.change(change, { history: false });
  rememberMissed(workspaceId, change);
  if (title) useLibraryStore.getState().noteDocumentTitle(workspaceId, title);
}
