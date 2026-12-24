import { describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import type { PaperView, TextLevel } from '../../../src/shared/types';
import { LINE_LAYER, nodesOf, type PieceNode } from '../../../src/web/components/paper/piece';
import { drawnOf } from '../../helpers/drawn';
import { cardId, makePaper, nodeId } from '../../helpers/paper';

const paper = makePaper({
  tree: [{ title: 'A', kids: [{ title: 'a', kids: [{ title: 'x', pages: [1, 1] }, { title: 'y', pages: [2, 2] }] }, { title: 'b', pages: [3, 3] }] }, { title: 'B', pages: [4, 4] }],
  extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('x') }), createBox({ type: 'note', workspaceId: ws, id: 'of page 4', page: { sourceId: 'src', page: 4, y: 0 } })],
});
const NONE = new Set<string>();
const frame = (t: string) => `frame:${nodeId(t)}`;

function nodes(view: PaperView, level: TextLevel = 'full', { selected = NONE, carried = NONE }: { selected?: ReadonlySet<string>; carried?: ReadonlySet<string> } = {}) {
  const list = nodesOf(drawnOf(paper, view, level), selected, new Map(), carried);
  return new Map(list.map((n) => [n.id, n]));
}

describe('the pieces as nodes of the canvas', () => {
  it('cards and the user\'s blocks can be picked; nothing else', () => {
    for (const n of nodes('nested').values()) expect([n.id, n.selectable]).toEqual([n.id, n.type === 'card' || n.type === 'extra']);
  });

  it('a press on what can be carried is for that; on a page, or a card of the paper beside it, it moves the canvas', () => {
    const file = nodes('read');
    const stays = (id: string) => (file.get(id)!.className ?? '').split(' ').includes('nopan');
    expect(['note', 'of page 4', cardId('x'), 'page:src:1'].map(stays)).toEqual([true, true, false, false]);
  });

  it('what is carried is marked, with what stands under it', () => {
    const at = nodes('nested', 'full', { carried: new Set([cardId('x')]) });
    expect([...at.values()].filter((n) => n.className?.includes('mx-carried')).map((n) => n.id)).toEqual([cardId('x'), 'note']);
  });

  it('a piece that shows the same at the same place stays the same object, so it is not drawn again', () => {
    const before = nodesOf(drawnOf(paper, 'nested', 'full'), NONE, new Map());
    const after = nodesOf(drawnOf(paper, 'nested', 'full'), new Set([cardId('x')]), new Map(before.map((n) => [n.id, n] as [string, PieceNode])));
    expect(after.filter((n, i) => n !== before[i]).map((n) => n.id)).toEqual([cardId('x')]);
  });

  it('a section shown in full among folded ones knows it', () => {
    const list = nodesOf(drawnOf(paper, 'read', 'takeaway', { opened: [nodeId('a')] }), NONE, new Map());
    const opened = (id: string) => list.find((n) => n.id === id)!.data.opened;
    expect([opened(`gist:${nodeId('a')}`), opened(`gist:${nodeId('b')}`)]).toEqual([true, false]);
  });
});

describe('what lies over what', () => {
  const z = (map: Map<string, PieceNode>, id: string) => map.get(id)!.zIndex!;

  it('boxes under the lines, the lines under the cards', () => {
    const at = nodes('nested');
    expect(z(at, frame('A'))).toBeLessThan(LINE_LAYER);
    expect(z(at, cardId('x'))).toBeGreaterThan(LINE_LAYER);
  });

  it('what is picked over the rest, so that its ring is whole', () => {
    const at = nodes('nested', 'full', { selected: new Set([cardId('b')]) });
    expect(z(at, cardId('b'))).toBeGreaterThan(z(at, cardId('x')));
  });
});
