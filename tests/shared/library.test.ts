// The document sidebar's tree: folders and documents in the order the user arranged them.
// These functions are shared by the web (optimistic updates) and the server (repairing a saved layout).
import { describe, expect, it } from 'vitest';
import {
  canMove,
  documentIds,
  findNode,
  insertNode,
  keepUnmentioned,
  moveNode,
  normalizeLibrary,
  placementFor,
  removeNode,
  renameFolder,
  siblingNames,
  toLayout,
  uniqueName,
} from '../../src/shared/library';
import { createWorkspace } from '../../src/shared/factories';
import type { LibraryLayoutNode, LibraryNode, Workspace } from '../../src/shared/types';

const doc = (id: string): LibraryLayoutNode => ({ kind: 'document', id });
const folder = (id: string, children: LibraryLayoutNode[] = [], name = id): LibraryLayoutNode => ({ kind: 'folder', id, name, children });

/** a, F1[b, F2[c], d], e */
const tree = (): LibraryLayoutNode[] => [doc('a'), folder('F1', [doc('b'), folder('F2', [doc('c')]), doc('d')]), doc('e')];

/** Compact picture of a tree: `a,F1[b,F2[c],d],e`. */
const shape = (nodes: (LibraryLayoutNode | LibraryNode)[]): string =>
  nodes.map((n) => (n.kind === 'folder' ? `${n.id}[${shape(n.children)}]` : n.id)).join(',');

const ws = (id: string, title: string, updatedAt: string): Workspace => ({ ...createWorkspace(title, id), updatedAt });

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

describe('findNode', () => {
  it('finds a nested node with its parent and position', () => {
    expect(findNode(tree(), 'c')).toMatchObject({ node: { id: 'c' }, parentId: 'F2', index: 0 });
    expect(findNode(tree(), 'd')).toMatchObject({ parentId: 'F1', index: 2 });
    expect(findNode(tree(), 'e')).toMatchObject({ parentId: null, index: 2 });
  });

  it('returns null for an unknown id', () => {
    expect(findNode(tree(), 'nope')).toBeNull();
  });
});

describe('insertNode and removeNode', () => {
  it('inserts into a folder at the given position', () => {
    expect(shape(insertNode(tree(), doc('x'), { parentId: 'F1', index: 1 }))).toBe('a,F1[b,x,F2[c],d],e');
  });

  it('clamps the position', () => {
    expect(shape(insertNode(tree(), doc('x'), { parentId: 'F2', index: 99 }))).toBe('a,F1[b,F2[c,x],d],e');
    expect(shape(insertNode(tree(), doc('x'), { parentId: null, index: -3 }))).toBe('x,a,F1[b,F2[c],d],e');
  });

  it('puts the node at the end of the top level when the parent is unknown or is a document', () => {
    expect(shape(insertNode(tree(), doc('x'), { parentId: 'nope', index: 0 }))).toBe('a,F1[b,F2[c],d],e,x');
    expect(shape(insertNode(tree(), doc('x'), { parentId: 'a', index: 0 }))).toBe('a,F1[b,F2[c],d],e,x');
  });

  it('removes a nested node and leaves the rest alone', () => {
    expect(shape(removeNode(tree(), 'F2'))).toBe('a,F1[b,d],e');
    expect(shape(removeNode(tree(), 'nope'))).toBe('a,F1[b,F2[c],d],e');
  });
});

describe('moveNode', () => {
  it('reorders within one level (the position counts the siblings without the moved node)', () => {
    expect(shape(moveNode(tree(), 'a', { parentId: null, index: 2 }))).toBe('F1[b,F2[c],d],e,a');
    expect(shape(moveNode(tree(), 'a', { parentId: null, index: 1 }))).toBe('F1[b,F2[c],d],a,e');
    expect(shape(moveNode(tree(), 'e', { parentId: null, index: 0 }))).toBe('e,a,F1[b,F2[c],d]');
  });

  it('moves into a folder and back out to the top level', () => {
    expect(shape(moveNode(tree(), 'e', { parentId: 'F1', index: 0 }))).toBe('a,F1[e,b,F2[c],d]');
    expect(shape(moveNode(tree(), 'c', { parentId: null, index: 0 }))).toBe('c,a,F1[b,F2[],d],e');
  });

  it('moves a folder with everything in it', () => {
    expect(shape(moveNode(tree(), 'F2', { parentId: null, index: 3 }))).toBe('a,F1[b,d],e,F2[c]');
  });

  it('clamps the position', () => {
    expect(shape(moveNode(tree(), 'a', { parentId: 'F1', index: 99 }))).toBe('F1[b,F2[c],d,a],e');
    expect(shape(moveNode(tree(), 'e', { parentId: null, index: -5 }))).toBe('e,a,F1[b,F2[c],d]');
  });

  it('returns the same array when nothing would change', () => {
    const nodes = tree();
    expect(moveNode(nodes, 'a', { parentId: null, index: 0 })).toBe(nodes);
    expect(moveNode(nodes, 'd', { parentId: 'F1', index: 2 })).toBe(nodes);
    expect(moveNode(nodes, 'd', { parentId: 'F1', index: 99 })).toBe(nodes);
  });

  it('refuses to put a folder into itself or into a folder inside it', () => {
    const nodes = tree();
    expect(moveNode(nodes, 'F1', { parentId: 'F1', index: 0 })).toBe(nodes);
    expect(moveNode(nodes, 'F1', { parentId: 'F2', index: 0 })).toBe(nodes);
    expect(canMove(nodes, 'F1', 'F1')).toBe(false);
    expect(canMove(nodes, 'F1', 'F2')).toBe(false);
    expect(canMove(nodes, 'F2', 'F1')).toBe(true);
    expect(canMove(nodes, 'F2', null)).toBe(true);
  });

  it('refuses unknown nodes and parents that are not folders', () => {
    const nodes = tree();
    expect(moveNode(nodes, 'nope', { parentId: null, index: 0 })).toBe(nodes);
    expect(moveNode(nodes, 'a', { parentId: 'nope', index: 0 })).toBe(nodes);
    expect(moveNode(nodes, 'a', { parentId: 'e', index: 0 })).toBe(nodes);
    expect(canMove(nodes, 'nope', null)).toBe(false);
    expect(canMove(nodes, 'a', 'nope')).toBe(false);
    expect(canMove(nodes, 'a', 'e')).toBe(false);
  });
});

describe('placementFor (where a drop lands)', () => {
  const dropped = (movingId: string, targetId: string, where: Parameters<typeof placementFor>[3]) => {
    const nodes = tree();
    const to = placementFor(nodes, movingId, targetId, where);
    return to ? shape(moveNode(nodes, movingId, to)) : null;
  };

  it('before and after a row on another level', () => {
    expect(dropped('e', 'b', 'before')).toBe('a,F1[e,b,F2[c],d]');
    expect(dropped('a', 'c', 'after')).toBe('F1[b,F2[c,a],d],e');
  });

  it('before and after a row on the same level, in both directions', () => {
    expect(dropped('b', 'd', 'before')).toBe('a,F1[F2[c],b,d],e');
    expect(dropped('b', 'd', 'after')).toBe('a,F1[F2[c],d,b],e');
    expect(dropped('d', 'b', 'before')).toBe('a,F1[d,b,F2[c]],e');
    expect(dropped('e', 'a', 'after')).toBe('a,e,F1[b,F2[c],d]');
  });

  it('inside a folder goes to the end, inside-first to the front', () => {
    expect(dropped('a', 'F1', 'inside')).toBe('F1[b,F2[c],d,a],e');
    expect(dropped('a', 'F1', 'inside-first')).toBe('F1[a,b,F2[c],d],e');
    expect(dropped('b', 'F1', 'inside')).toBe('a,F1[F2[c],d,b],e');
  });

  it('gives the exact position', () => {
    expect(placementFor(tree(), 'e', 'a', 'before')).toEqual({ parentId: null, index: 0 });
    expect(placementFor(tree(), 'a', 'e', 'after')).toEqual({ parentId: null, index: 2 });
    expect(placementFor(tree(), 'a', 'F1', 'inside')).toEqual({ parentId: 'F1', index: 3 });
  });

  it('is null when the drop makes no sense', () => {
    expect(placementFor(tree(), 'a', 'a', 'before')).toBeNull(); // onto itself
    expect(placementFor(tree(), 'F1', 'c', 'before')).toBeNull(); // into its own inside
    expect(placementFor(tree(), 'F1', 'F2', 'inside')).toBeNull();
    expect(placementFor(tree(), 'a', 'e', 'inside')).toBeNull(); // a document holds nothing
    expect(placementFor(tree(), 'nope', 'a', 'before')).toBeNull();
    expect(placementFor(tree(), 'a', 'nope', 'before')).toBeNull();
  });
});

describe('renameFolder, documentIds, toLayout, siblingNames', () => {
  it('renames one folder', () => {
    const next = renameFolder(tree(), 'F2', '作业');
    expect(findNode(next, 'F2')!.node).toMatchObject({ name: '作业' });
    expect(findNode(next, 'F1')!.node).toMatchObject({ name: 'F1' });
  });

  it('lists document ids in the order they are shown', () => {
    expect(documentIds(tree())).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('toLayout keeps the structure and drops what belongs to the documents', () => {
    const library: LibraryNode[] = [
      { kind: 'folder', id: 'F', name: '课', children: [{ kind: 'document', id: 'a', title: 'A', updatedAt: '2026-01-01T00:00:00.000Z' }] },
    ];
    expect(toLayout(library)).toEqual([{ kind: 'folder', id: 'F', name: '课', children: [{ kind: 'document', id: 'a' }] }]);
  });

  it('siblingNames gives the names on one level', () => {
    const library: LibraryNode[] = [
      { kind: 'document', id: 'a', title: '第一讲', updatedAt: '' },
      { kind: 'folder', id: 'F', name: '课', children: [{ kind: 'document', id: 'b', title: '第二讲', updatedAt: '' }] },
    ];
    expect(siblingNames(library, null)).toEqual(['第一讲', '课']);
    expect(siblingNames(library, 'F')).toEqual(['第二讲']);
    expect(siblingNames(library, 'nope')).toEqual([]);
  });
});

describe('uniqueName', () => {
  it('numbers a name that is taken', () => {
    expect(uniqueName('未命名文档', [])).toBe('未命名文档');
    expect(uniqueName('未命名文档', ['未命名文档'])).toBe('未命名文档 2');
    expect(uniqueName('未命名文档', ['未命名文档', '未命名文档 2'])).toBe('未命名文档 3');
    expect(uniqueName('未命名文档', ['未命名文档 2'])).toBe('未命名文档');
  });
});

describe('normalizeLibrary', () => {
  const A = ws('a', '第一讲', '2026-01-01T00:00:00.000Z');
  const B = ws('b', '第二讲', '2026-03-01T00:00:00.000Z');
  const C = ws('c', '第三讲', '2026-02-01T00:00:00.000Z');

  it('lists every document, most recently changed first, when nothing was arranged yet', () => {
    expect(normalizeLibrary(null, [A, B, C])).toEqual([
      { kind: 'document', id: 'b', title: '第二讲', updatedAt: B.updatedAt },
      { kind: 'document', id: 'c', title: '第三讲', updatedAt: C.updatedAt },
      { kind: 'document', id: 'a', title: '第一讲', updatedAt: A.updatedAt },
    ]);
  });

  it('keeps the arrangement and fills in titles', () => {
    const out = normalizeLibrary([folder('F', [doc('a')], '课'), doc('c'), doc('b')], [A, B, C]);
    expect(shape(out)).toBe('F[a],c,b');
    expect(findNode(out, 'a')!.node).toEqual({ kind: 'document', id: 'a', title: '第一讲', updatedAt: A.updatedAt });
    expect(findNode(out, 'F')!.node).toMatchObject({ name: '课' });
  });

  it('drops documents that no longer exist and ones listed twice', () => {
    expect(shape(normalizeLibrary([doc('gone'), doc('a'), folder('F', [doc('a'), doc('b')]), doc('c')], [A, B, C]))).toBe('a,F[b],c');
  });

  it('adds documents the arrangement left out at the end of the top level', () => {
    expect(shape(normalizeLibrary([folder('F', [doc('a')])], [A, B, C]))).toBe('F[a],b,c');
  });

  it('keeps empty folders', () => {
    expect(shape(normalizeLibrary([folder('F'), folder('G', [folder('H')])], []))).toBe('F[],G[H[]]');
  });

  it('drops a second folder with the same id and keeps its documents', () => {
    expect(shape(normalizeLibrary([folder('F', [doc('a')]), folder('F', [doc('b')]), doc('c')], [A, B, C]))).toBe('F[a],c,b');
  });
});

// The web saves the arrangement it knows. `stored` is what the server has, which may hold documents that were
// created since the web last read the list.
describe('keepUnmentioned (an arrangement saved by a web page that does not know every document)', () => {
  it('puts a document the arrangement does not mention back into its stored folder, at the end', () => {
    const stored = [folder('F', [doc('a'), doc('new')]), doc('b')];
    expect(shape(keepUnmentioned([doc('b'), folder('F', [doc('a')])], stored))).toBe('b,F[a,new]');
    // also when the web has put other documents into that folder meanwhile
    expect(shape(keepUnmentioned([folder('F', [doc('b'), doc('a')])], stored))).toBe('F[b,a,new]');
  });

  it('keeps several of them in their stored order, each in its own folder, at any depth', () => {
    const stored = [folder('F', [doc('a'), doc('n1'), folder('G', [doc('n2')]), doc('n3')]), doc('b')];
    expect(shape(keepUnmentioned([folder('F', [folder('G'), doc('a')]), doc('b')], stored))).toBe('F[G[n2],a,n1,n3],b');
  });

  it('leaves out a document whose folder the arrangement no longer has, and one stored on the top level', () => {
    const stored = [folder('F', [doc('a'), doc('new')]), doc('top')];
    expect(shape(keepUnmentioned([doc('a')], stored))).toBe('a'); // normalizeLibrary adds both at the end of the top level
  });

  it('does not move a document the arrangement does mention, wherever it now is', () => {
    const stored = [folder('F', [doc('a'), doc('b')]), folder('G')];
    const incoming = [doc('b'), folder('F', [doc('a')]), folder('G')];
    expect(keepUnmentioned(incoming, stored)).toBe(incoming);
    expect(shape(keepUnmentioned([folder('G', [doc('b')]), folder('F', [doc('a')])], stored))).toBe('G[b],F[a]');
  });

  it('does not put a document into something that only shares the id of its folder', () => {
    // the id the folder had is now used by a document: there is no folder to return to
    expect(shape(keepUnmentioned([doc('F')], [folder('F', [doc('new')])]))).toBe('F');
  });

  it('is the arrangement as it came when nothing is stored yet', () => {
    const incoming = [doc('a')];
    expect(keepUnmentioned(incoming, null)).toBe(incoming);
    expect(keepUnmentioned(incoming, [])).toBe(incoming);
  });

  it('with normalizeLibrary: nothing that exists is lost, nothing that is gone comes back', () => {
    const A = ws('a', 'A', '2026-01-01T00:00:00.000Z');
    const N = ws('new', 'N', '2026-02-01T00:00:00.000Z');
    const stored = [folder('F', [doc('a'), doc('new'), doc('deleted')])];
    expect(shape(normalizeLibrary(keepUnmentioned([folder('F', [doc('a')])], stored), [A, N]))).toBe('F[a,new]');
    expect(shape(normalizeLibrary(keepUnmentioned([doc('a')], stored), [A, N]))).toBe('a,new');
  });

  it('leaves frozen inputs alone', () => {
    const stored = deepFreeze([folder('F', [doc('a'), doc('new')])]);
    const incoming = deepFreeze([folder('F', [doc('a')])]);
    expect(() => keepUnmentioned(incoming, stored)).not.toThrow();
    expect(shape(incoming)).toBe('F[a]');
  });
});

describe('inputs are never changed', () => {
  it('every function leaves a frozen tree alone', () => {
    const nodes = deepFreeze(tree());
    expect(() => {
      insertNode(nodes, doc('x'), { parentId: 'F2', index: 0 });
      removeNode(nodes, 'c');
      moveNode(nodes, 'c', { parentId: null, index: 0 });
      moveNode(nodes, 'F2', { parentId: null, index: 0 });
      renameFolder(nodes, 'F2', 'x');
      placementFor(nodes, 'a', 'F1', 'inside');
      normalizeLibrary(nodes, deepFreeze([ws('a', 'A', '2026-01-01T00:00:00.000Z')]));
    }).not.toThrow();
    expect(shape(nodes)).toBe('a,F1[b,F2[c],d],e');
  });
});
