// How the boxes of 嵌套框 stood is saved with the document, so that they stand so again the next time it is opened.
import { describe, expect, it } from 'vitest';
import { SaveSnapshotBodySchema } from '../../src/shared/schemas';
import type { Arrangement } from '../../src/shared/types';
import { makePaper } from '../helpers/paper';

describe('how the boxes stood', () => {
  it('is kept when the document is saved, and may be missing', () => {
    const paper = makePaper({ tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 1] }] }] });
    const arranged: Arrangement = { order: 'k3j9', at: { 'node A': [null, 0, 0, 1220], 'node a': ['node A', 16, 38, null] } };
    const views = { ...paper.workspace.views, nested: { ...paper.workspace.views.nested, arranged } };
    expect(SaveSnapshotBodySchema.parse({ ...paper, workspace: { ...paper.workspace, views } }).workspace.views.nested).toEqual(views.nested);
    expect(SaveSnapshotBodySchema.parse(paper).workspace.views.nested).not.toHaveProperty('arranged');
  });
});
