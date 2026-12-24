// The document sidebar's tree: folders and documents in the order the user arranged them.
// Pure functions used by the web (optimistic updates, drop targets) and the server (repairing a saved layout).
// None of them changes its input; a function that has nothing to do returns the array it was given.
import type { LibraryLayoutNode, LibraryNode, Workspace } from './types';

type AnyNode = LibraryNode | LibraryLayoutNode;
type FolderOf<N> = Extract<N, { kind: 'folder' }> & { children: N[] };

const isFolder = <N extends AnyNode>(node: N): node is N & FolderOf<N> => node.kind === 'folder';
const kids = <N extends AnyNode>(folder: FolderOf<N>): N[] => folder.children as N[];
const withChildren = <N extends AnyNode>(folder: FolderOf<N>, children: N[]): N => ({ ...folder, children }) as unknown as N;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.trunc(n) || 0));

/** Where a node sits: the folder it is in (null = top level) and its position among that folder's children. */
export interface Placement {
  parentId: string | null;
  /** Counted among the siblings without the node itself, so "move to position 0" means the same before and after. */
  index: number;
}

/** A drop relative to a row. `inside` appends to a folder, `inside-first` puts the node at its front. */
export type DropWhere = 'before' | 'after' | 'inside' | 'inside-first';

export function findNode<N extends AnyNode>(nodes: N[], id: string, parentId: string | null = null): { node: N; parentId: string | null; index: number } | null {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (node.id === id) return { node, parentId, index };
    if (isFolder(node)) {
      const found = findNode(kids(node), id, node.id);
      if (found) return found;
    }
  }
  return null;
}

/** The children of a folder (the top level for null), or null when `parentId` is not a folder. */
function childrenOf<N extends AnyNode>(nodes: N[], parentId: string | null): N[] | null {
  if (parentId === null) return nodes;
  const parent = findNode(nodes, parentId)?.node;
  return parent && isFolder(parent) ? kids(parent) : null;
}

/** Replace the children of one folder (the top level for null), rebuilding only the path down to it. */
function replaceChildren<N extends AnyNode>(nodes: N[], parentId: string | null, next: (children: N[]) => N[]): N[] {
  if (parentId === null) return next(nodes);
  let changed = false;
  const out = nodes.map((node) => {
    if (!isFolder(node)) return node;
    if (node.id === parentId) {
      changed = true;
      return withChildren(node, next(kids(node)));
    }
    const children = replaceChildren(kids(node), parentId, next);
    if (children === kids(node)) return node;
    changed = true;
    return withChildren(node, children);
  });
  return changed ? out : nodes;
}

/** Add a node. An unknown parent, or one that is a document, puts it at the end of the top level. */
export function insertNode<N extends AnyNode>(nodes: N[], node: N, to: Placement): N[] {
  const target = childrenOf(nodes, to.parentId);
  if (!target) return [...nodes, node];
  return replaceChildren(nodes, to.parentId, (children) => {
    const index = clamp(to.index, 0, children.length);
    return [...children.slice(0, index), node, ...children.slice(index)];
  });
}

export function removeNode<N extends AnyNode>(nodes: N[], id: string): N[] {
  const found = findNode(nodes, id);
  if (!found) return nodes;
  return replaceChildren(nodes, found.parentId, (children) => children.filter((n) => n.id !== id));
}

/** Whether `id` may be put into `parentId`: both exist, the parent is a folder, and it is not the node or inside it. */
export function canMove(nodes: AnyNode[], id: string, parentId: string | null): boolean {
  const moving = findNode(nodes, id);
  if (!moving) return false;
  if (parentId === null) return true;
  if (parentId === id) return false;
  const parent = findNode(nodes, parentId)?.node;
  if (!parent || !isFolder(parent)) return false;
  return !(isFolder(moving.node) && findNode(kids(moving.node), parentId));
}

/** Move a node. Returns the same array when the move is not possible or would change nothing. */
export function moveNode<N extends AnyNode>(nodes: N[], id: string, to: Placement): N[] {
  if (!canMove(nodes, id, to.parentId)) return nodes;
  const from = findNode(nodes, id)!;
  const without = removeNode(nodes, id);
  const index = clamp(to.index, 0, childrenOf(without, to.parentId)!.length);
  if (from.parentId === to.parentId && from.index === index) return nodes;
  return insertNode(without, from.node, { parentId: to.parentId, index });
}

/** Turn "drop `movingId` before / after / inside the row `targetId`" into a placement. Null when that makes no sense. */
export function placementFor(nodes: AnyNode[], movingId: string, targetId: string, where: DropWhere): Placement | null {
  if (movingId === targetId) return null;
  const target = findNode(nodes, targetId);
  if (!target || !findNode(nodes, movingId)) return null;
  const inside = where === 'inside' || where === 'inside-first';
  if (inside && !isFolder(target.node)) return null;
  const parentId = inside ? targetId : target.parentId;
  if (!canMove(nodes, movingId, parentId)) return null;
  const siblings = childrenOf(removeNode(nodes, movingId), parentId)!;
  if (where === 'inside') return { parentId, index: siblings.length };
  if (where === 'inside-first') return { parentId, index: 0 };
  const at = siblings.findIndex((n) => n.id === targetId);
  return { parentId, index: where === 'before' ? at : at + 1 };
}

export function renameFolder<N extends AnyNode>(nodes: N[], id: string, name: string): N[] {
  const found = findNode(nodes, id);
  if (!found || !isFolder(found.node) || found.node.name === name) return nodes;
  return replaceChildren(nodes, found.parentId, (children) => children.map((n) => (n.id === id ? ({ ...n, name } as N) : n)));
}

/** Document ids, in the order the tree shows them. */
export function documentIds(nodes: AnyNode[]): string[] {
  return nodes.flatMap((n) => (isFolder(n) ? documentIds(kids(n)) : [n.id]));
}

/** The arrangement alone, as it is stored and sent to the server. */
export function toLayout(nodes: (LibraryNode | LibraryLayoutNode)[]): LibraryLayoutNode[] {
  return nodes.map((n) => (n.kind === 'folder' ? { kind: 'folder', id: n.id, name: n.name, children: toLayout(n.children) } : { kind: 'document', id: n.id }));
}

/** Names shown on one level (folder names and document titles). Empty for an unknown folder. */
export function siblingNames(nodes: LibraryNode[], parentId: string | null): string[] {
  return (childrenOf(nodes, parentId) ?? []).map((n) => (n.kind === 'folder' ? n.name : n.title));
}

/** `base` when it is free, else `base 2`, `base 3`, … */
export function uniqueName(base: string, taken: string[]): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
}

/**
 * An arrangement sent by the web, completed with what the web did not know. A document it does not mention was
 * created meanwhile by another request (a paper opened from a citation exists on the server while the web still
 * waits for it to be fetched): it stays in the folder it is stored in, at the end, as long as the incoming
 * arrangement still has that folder. Without one it is left out here, and normalizeLibrary adds it at the end of
 * the top level.
 */
export function keepUnmentioned(incoming: LibraryLayoutNode[], stored: LibraryLayoutNode[] | null): LibraryLayoutNode[] {
  if (!stored) return incoming;
  const mentioned = new Set(documentIds(incoming));
  let out = incoming;
  const visit = (nodes: LibraryLayoutNode[], folderId: string | null) => {
    for (const node of nodes) {
      if (node.kind === 'folder') visit(node.children, node.id);
      else if (folderId !== null && !mentioned.has(node.id) && findNode(out, folderId)?.node.kind === 'folder') {
        mentioned.add(node.id);
        out = insertNode(out, node, { parentId: folderId, index: Number.MAX_SAFE_INTEGER });
      }
    }
  };
  visit(stored, null);
  return out;
}

/**
 * The tree the sidebar shows, built from a stored arrangement and the documents that exist. Whatever the arrangement
 * says, every document comes out exactly once: one that is gone or listed twice is dropped, a second folder with an
 * id already seen is dropped, and documents the arrangement does not mention are added at the end of the top level,
 * most recently changed first.
 */
export function normalizeLibrary(layout: LibraryLayoutNode[] | null, workspaces: Workspace[]): LibraryNode[] {
  const byId = new Map(workspaces.map((w) => [w.id, w]));
  const seenDocuments = new Set<string>();
  const seenFolders = new Set<string>();
  const document = (w: Workspace): LibraryNode => ({ kind: 'document', id: w.id, title: w.title, updatedAt: w.updatedAt });

  const walk = (nodes: LibraryLayoutNode[]): LibraryNode[] => {
    const out: LibraryNode[] = [];
    for (const node of nodes) {
      if (node.kind === 'folder') {
        if (seenFolders.has(node.id)) continue;
        seenFolders.add(node.id);
        out.push({ kind: 'folder', id: node.id, name: node.name, children: walk(node.children) });
      } else {
        const w = byId.get(node.id);
        if (!w || seenDocuments.has(node.id)) continue;
        seenDocuments.add(node.id);
        out.push(document(w));
      }
    }
    return out;
  };

  const placed = walk(layout ?? []);
  const missing = workspaces.filter((w) => !seenDocuments.has(w.id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return [...placed, ...missing.map(document)];
}
