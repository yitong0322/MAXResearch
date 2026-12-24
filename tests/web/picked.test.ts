// One thing is picked at a time: cards and blocks, or a section of the argument.
import { beforeEach, describe, expect, it } from 'vitest';
import { createBox } from '../../src/shared/factories';
import { pickBoxes, pickSection } from '../../src/web/store/picked';
import { useSidebarUi } from '../../src/web/store/sidebarUi';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { cardId, figureId, makePaper, nodeId } from '../helpers/paper';

const picked = () => [useWorkspaceStore.getState().ui.selectedBoxIds, useSidebarUi.getState().selectedTreeNodeId];

beforeEach(() => {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
  useSidebarUi.setState({ selectedTreeNodeId: null });
  const paper = makePaper({
    tree: [
      { title: 'Method', kids: [{ title: 'A', pages: [1, 1], kids: [{ title: 'a', pages: [2, 2] }, { title: 'b', pages: [3, 3] }] }, { title: 'E' }] },
      { title: 'Evidence', pages: [5, 5] },
    ],
    figures: [{ label: 'Figure 1', page: 2, home: 'a' }],
    extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('a') }), createBox({ type: 'fold', workspaceId: ws, id: 'loose', payload: { title: 'loose' } })],
  });
  useWorkspaceStore.getState().loadSnapshot(paper);
});

describe('what is picked', () => {
  it('a section that is nothing but its card is picked with it, whichever one picks', () => {
    pickSection(nodeId('a'));
    expect(picked()).toEqual([[cardId('a')], nodeId('a')]);
    pickBoxes([cardId('b')]);
    expect(picked()).toEqual([[cardId('b')], nodeId('b')]);
  });

  it('a section with others in it, or with nothing, alone; so is the card it has itself', () => {
    pickBoxes([cardId('a')]);
    pickSection(nodeId('A'));
    expect(picked()).toEqual([[], nodeId('A')]);
    pickBoxes([cardId('A')]);
    expect(picked()).toEqual([[cardId('A')], null]);
    pickSection(nodeId('E'));
    expect(picked()).toEqual([[], nodeId('E')]);
  });

  it('a stage of the argument is more than its one card: each is picked alone', () => {
    pickSection(nodeId('Evidence'));
    expect(picked()).toEqual([[], nodeId('Evidence')]);
    pickBoxes([cardId('Evidence')]);
    expect(picked()).toEqual([[cardId('Evidence')], null]);
  });

  it.each([['a block', ['note']], ['a figure', [figureId('Figure 1')]], ['several cards', [cardId('a'), cardId('b')]]])('%s: no section', (_, ids) => {
    pickSection(nodeId('a'));
    pickBoxes(ids);
    expect(picked()).toEqual([ids, null]);
  });

  it('a card outside the argument stands in the tree as if it were a section', () => {
    for (const pick of [() => pickSection('loose'), () => pickBoxes(['loose'])]) {
      pick();
      expect(picked()).toEqual([['loose'], 'loose']);
    }
  });

  it('nothing', () => {
    pickSection(nodeId('a'));
    pickSection(null);
    expect(picked()).toEqual([[], null]);
    pickBoxes([cardId('a')]);
    pickBoxes([]);
    expect(picked()).toEqual([[], null]);
  });
});
