// What the sidebar is doing right now that has to outlive one of its parts: how the argument tree is folded, and the
// node picked last.
import { beforeEach, describe, expect, it } from 'vitest';
import { useSidebarUi } from '../../src/web/store/sidebarUi';

const ui = () => useSidebarUi.getState();

beforeEach(() => useSidebarUi.setState({ renamingId: null, closedTreeNodeIds: [], selectedTreeNodeId: null }));

describe('sidebarUi', () => {
  it('folds and unfolds tree nodes, each listed once', () => {
    ui().toggleTreeNodeClosed('n1');
    ui().toggleTreeNodeClosed('n2');
    ui().toggleTreeNodeClosed('n1');
    expect(ui().closedTreeNodeIds).toEqual(['n2']);
  });

  it('remembers the node that was picked last', () => {
    ui().setSelectedTreeNodeId('n2');
    expect(ui().selectedTreeNodeId).toBe('n2');
    ui().setSelectedTreeNodeId(null);
    expect(ui().selectedTreeNodeId).toBeNull();
  });
});
