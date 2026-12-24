// Helpers the sidebar uses to turn the tree into rows.
import { describe, expect, it } from 'vitest';
import { ancestorIds, dropWhere, flattenVisible } from '../../src/web/utils/libraryTree';
import type { LibraryNode } from '../../src/shared/types';

const doc = (id: string): LibraryNode => ({ kind: 'document', id, title: id, updatedAt: '' });
const folder = (id: string, children: LibraryNode[] = []): LibraryNode => ({ kind: 'folder', id, name: id, children });

/** a, F1[b, F2[c]], F3[], d */
const tree = (): LibraryNode[] => [doc('a'), folder('F1', [doc('b'), folder('F2', [doc('c')])]), folder('F3'), doc('d')];

describe('flattenVisible', () => {
  it('lists every row top to bottom with its depth and parent', () => {
    expect(flattenVisible(tree(), new Set()).map((r) => `${r.depth}:${r.node.id}<${r.parentId ?? '-'}`)).toEqual([
      '0:a<-',
      '0:F1<-',
      '1:b<F1',
      '1:F2<F1',
      '2:c<F2',
      '0:F3<-',
      '0:d<-',
    ]);
  });

  it('leaves out what is inside a collapsed folder', () => {
    const rows = flattenVisible(tree(), new Set(['F1']));
    expect(rows.map((r) => r.node.id)).toEqual(['a', 'F1', 'F3', 'd']);
    expect(rows[1]).toMatchObject({ expanded: false, hasChildren: true });
  });

  it('says where each row sits among its siblings', () => {
    const rows = flattenVisible(tree(), new Set());
    expect(rows.map((r) => `${r.node.id}:${r.index + 1}/${r.siblingCount}`)).toEqual(['a:1/4', 'F1:2/4', 'b:1/2', 'F2:2/2', 'c:1/1', 'F3:3/4', 'd:4/4']);
  });

  it('says for each folder whether it is open and has anything in it', () => {
    const rows = flattenVisible(tree(), new Set(['F2']));
    const by = (id: string) => rows.find((r) => r.node.id === id)!;
    expect(by('F1')).toMatchObject({ expanded: true, hasChildren: true });
    expect(by('F2')).toMatchObject({ expanded: false, hasChildren: true });
    expect(by('F3')).toMatchObject({ expanded: true, hasChildren: false });
    expect(by('a')).toMatchObject({ expanded: false, hasChildren: false });
  });
});

describe('ancestorIds', () => {
  it('gives the folders a node is in, outermost first', () => {
    expect(ancestorIds(tree(), 'c')).toEqual(['F1', 'F2']);
    expect(ancestorIds(tree(), 'b')).toEqual(['F1']);
    expect(ancestorIds(tree(), 'a')).toEqual([]);
    expect(ancestorIds(tree(), 'nope')).toEqual([]);
  });
});

describe('dropWhere (which part of a row the pointer is over while dragging)', () => {
  const document = { node: doc('a'), expanded: false, hasChildren: false };
  const closedFolder = { node: folder('F', [doc('x')]), expanded: false, hasChildren: true };
  const openEmptyFolder = { node: folder('F'), expanded: true, hasChildren: false };
  const openFolder = { node: folder('F', [doc('x')]), expanded: true, hasChildren: true };

  it('document: upper half means before it, lower half after it', () => {
    expect([0, 14.9, 15, 29.9].map((y) => dropWhere(y, 30, document))).toEqual(['before', 'before', 'after', 'after']);
  });

  it('folder: top third before, middle inside, bottom third after', () => {
    const parts = ['before', 'before', 'inside', 'inside', 'after', 'after'];
    expect([0, 9.9, 10, 19.9, 20, 29.9].map((y) => dropWhere(y, 30, closedFolder))).toEqual(parts);
    expect([0, 9.9, 10, 19.9, 20, 29.9].map((y) => dropWhere(y, 30, openEmptyFolder))).toEqual(parts);
  });

  it('open folder with something in it: the bottom third means first inside (that is where the pointer is)', () => {
    expect([0, 9.9, 10, 19.9, 20, 29.9].map((y) => dropWhere(y, 30, openFolder))).toEqual(['before', 'before', 'inside', 'inside', 'inside-first', 'inside-first']);
  });

  it('a pointer just outside the row counts as its nearest edge', () => {
    expect(dropWhere(-3, 30, document)).toBe('before');
    expect(dropWhere(40, 30, document)).toBe('after');
    expect(dropWhere(-3, 30, openFolder)).toBe('before');
    expect(dropWhere(40, 30, closedFolder)).toBe('after');
  });
});
