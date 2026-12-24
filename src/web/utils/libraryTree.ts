// The sidebar's tree as the rows it draws.
import { findNode, type DropWhere } from '../../shared/library';
import type { LibraryNode } from '../../shared/types';

export interface VisibleRow {
  node: LibraryNode;
  /** 0 for the top level. */
  depth: number;
  parentId: string | null;
  /** Position among the entries of its folder (or of the top level), from 0. */
  index: number;
  siblingCount: number;
  /** Folders: open or closed. Documents: false. */
  expanded: boolean;
  hasChildren: boolean;
}

/** Every row top to bottom, leaving out what is inside closed folders. */
export function flattenVisible(nodes: LibraryNode[], collapsed: ReadonlySet<string>, depth = 0, parentId: string | null = null): VisibleRow[] {
  const rows: VisibleRow[] = [];
  nodes.forEach((node, index) => {
    const place = { node, depth, parentId, index, siblingCount: nodes.length };
    if (node.kind === 'folder') {
      const expanded = !collapsed.has(node.id);
      rows.push({ ...place, expanded, hasChildren: node.children.length > 0 });
      if (expanded) rows.push(...flattenVisible(node.children, collapsed, depth + 1, node.id));
    } else {
      rows.push({ ...place, expanded: false, hasChildren: false });
    }
  });
  return rows;
}

/** The folders a node is in, outermost first. */
export function ancestorIds(nodes: LibraryNode[], id: string): string[] {
  const path: string[] = [];
  for (let at = findNode(nodes, id)?.parentId ?? null; at !== null; at = findNode(nodes, at)?.parentId ?? null) path.unshift(at);
  return path;
}

/**
 * Which part of a row the pointer is over while another row is dragged (`offsetY` from the row's top edge).
 * Document: upper half before it, lower half after it. Folder: top third before, middle into it (at the end),
 * bottom third after it; or, when the folder is open with entries in it, first inside, since that is the gap the
 * pointer is at.
 */
export function dropWhere(offsetY: number, height: number, row: Pick<VisibleRow, 'node' | 'expanded' | 'hasChildren'>): DropWhere {
  if (row.node.kind !== 'folder') return offsetY < height / 2 ? 'before' : 'after';
  if (offsetY < height / 3) return 'before';
  if (offsetY < (height * 2) / 3) return 'inside';
  return row.expanded && row.hasChildren ? 'inside-first' : 'after';
}
