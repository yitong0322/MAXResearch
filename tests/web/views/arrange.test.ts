// Where a card or a section goes in the argument when it is let go among the boxes or among the names of the tree.
import { describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import type { Where } from '../../../src/shared/framework';
import type { PaperView } from '../../../src/shared/types';
import { withAllIn } from '../../../src/web/views/layout';
import { canCarry, landingAt, type Landing } from '../../../src/web/views/spots';
import { drawnOf } from '../../helpers/drawn';
import { cardId, emptyStage, makePaper, nodeId, type Section } from '../../helpers/paper';

const leaf = (title: string, page: number): Section => ({ title, pages: [page, page] });
/** The stage A has a card of its own and one with a note, B one section; C has a section in it that has others, and an
 * empty one; D is empty, and nothing was ever put into the last one. A card stands outside all of them. */
const paper = makePaper({
  tree: [
    { title: 'A', pages: [1, 1], kids: [leaf('a', 2), leaf('b', 3)] },
    { title: 'B', kids: [leaf('in B', 5)] },
    { title: 'C', kids: [leaf('c', 7), { title: 'S', kids: [leaf('s', 9)] }, { title: 'e' }] },
    { title: 'D' },
  ],
  extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'of a', homeId: cardId('a') }), createBox({ type: 'fold', workspaceId: ws, id: 'loose', payload: { title: 'loose' } })],
});

function looking(view: PaperView, of = paper, size = { w: 256, h: 100 }) {
  const drawn = drawnOf(of, view, 'topic', { sizeOf: () => size });
  const at = (id: string) => drawn.layout.items.find((i) => i.id === id)!;
  const drop = (id: string | null, x: number, y: number): Landing | null => landingAt(drawn, id === null ? null : at(id), { x, y });
  const where = (id: string, x: number, y: number): Where | null => {
    const target = drop(id, x, y)?.target;
    return target?.to === 'framework' ? target.where : null;
  };
  return { items: drawn.layout.items, at, drop, where };
}
const frame = (t: string) => `frame:${nodeId(t)}`;
const label = (t: string) => `label:${nodeId(t)}`;
const untouched = `label:${emptyStage('limitations')}`;

describe('among the boxes', () => {
  const { items, at, drop, where } = looking('nested');
  const [a, b, inB, s, C, S] = [at(cardId('a')), at(cardId('b')), at(cardId('in B')), at(cardId('s')), at(frame('C')), at(frame('S'))];
  const A = at(frame('A'));

  it('cards, boxes and empty sections can be carried, and what the user added; the stages stay', () => {
    expect(items.filter((i) => !canCarry('nested', i)).map((i) => i.id)).toEqual(['A', 'B', 'C'].map(frame).concat(label('D'), untouched));
  });

  it('a card comes in between two others; the line is as high as what stands there, and the box it goes into is ringed', () => {
    const between = { target: { to: 'framework', where: { side: 'before', id: cardId('b') } }, into: A, line: { x: (a.x + a.w + b.x) / 2, y: a.y, w: 0, h: at('of a').y + 100 - a.y } };
    expect(drop(cardId('in B'), a.x + a.w + 5, a.y + 60)).toEqual(between);
    expect(drop(cardId('in B'), b.x + 20, b.y + 60)).toEqual(between);
    expect(drop(cardId('in B'), a.x + a.w - 20, a.y + 60)).toEqual(between);
  });

  it('before the first one and after the last one in a row', () => {
    const first = at(cardId('A'));
    expect(drop(cardId('in B'), first.x + 20, first.y + 20)).toMatchObject({ target: { where: { side: 'before', id: cardId('A') } }, line: { x: first.x - 10 } });
    expect(drop(cardId('in B'), b.x + b.w - 20, b.y + 20)).toMatchObject({ target: { where: { side: 'after', id: cardId('b') } }, line: { x: b.x + b.w + 10 } });
  });

  it('on the name of a box it comes first in it, under its last row last', () => {
    const row = items.filter((i) => i.y === at(cardId('A')).y && i.parent === A.id);
    expect(drop(cardId('in B'), A.x + 60, A.y + 18)).toMatchObject({ target: { where: { side: 'before', id: cardId('A') } }, into: A, line: { x: A.x + 16, y: A.y + 30, h: 0 } });
    expect(row).toHaveLength(3);
    expect(drop(cardId('in B'), A.x + 60, A.y + A.h - 10)).toMatchObject({ target: { where: { side: 'after', id: cardId('b') } }, into: A, line: { h: 0 } });
  });

  it('in the innermost box under the pointer', () => {
    expect(drop(cardId('in B'), s.x + 20, s.y + 20)).toMatchObject({ target: { where: { side: 'before', id: cardId('s') } }, into: S });
  });

  it('the rim of a box in another one is outside it', () => {
    expect(drop(cardId('in B'), S.x + 4, S.y + 60)).toMatchObject({ target: { where: { side: 'before', id: nodeId('S') } }, into: C, line: { x: (at(cardId('c')).x + 256 + S.x) / 2, y: S.y, w: 0 } });
    expect(drop(cardId('in B'), S.x + S.w - 4, S.y + 60)).toMatchObject({ target: { where: { side: 'before', id: nodeId('e') } }, into: C });
  });

  it('that of a stage is in it: nothing stands beside the stages', () => {
    expect(drop(cardId('in B'), A.x + 3, A.y + 100)).toMatchObject({ target: { where: { side: 'before', id: cardId('A') } }, into: A });
    for (const [x, y] of [[300, A.y + A.h + 12], [300, -40], [300, C.y + C.h + 200]]) expect(drop(cardId('s'), x, y)).toBeNull();
    const loose = at('loose');
    expect(drop(cardId('s'), loose.x + 20, loose.y + 20)).toBeNull();
  });

  it('a box as wide as all of them has others above and under it, not beside it', () => {
    const kids = (t: string) => [1, 2, 3, 4].map((n) => leaf(`${t}${n}`, n));
    const wide = looking('nested', makePaper({ tree: [{ title: 'T', kids: ['X', 'Y', 'Z'].map((t) => ({ title: t, kids: kids(t) })) }] }));
    const [x, y, z] = ['X', 'Y', 'Z'].map((t) => wide.at(frame(t)));
    expect([y.y, z.y > x.y + x.h]).toEqual([x.y, true]);
    expect(wide.drop(cardId('X1'), z.x + 3, z.y + 30)).toMatchObject({ target: { where: { side: 'before', id: nodeId('Z') } }, line: { y: (x.y + x.h + z.y) / 2, h: 0 } });
    expect(wide.drop(cardId('X1'), z.x + 3, z.y + z.h - 30)).toMatchObject({ target: { where: { side: 'after', id: nodeId('Z') } }, line: { y: z.y + z.h + 8, h: 0 } });
  });

  it('what has nothing in it takes it in: a section, and a stage, also one nothing was ever put into', () => {
    for (const [id, piece] of [[nodeId('e'), label('e')], [nodeId('D'), label('D')], [emptyStage('limitations'), untouched]]) {
      const i = at(piece);
      expect(drop(cardId('in B'), i.x + 20, i.y + 20)).toEqual({ target: { to: 'framework', where: { side: 'in', id } }, into: i, line: null });
    }
  });

  it('a card from outside the argument goes into it the same way', () => {
    expect(where('loose', b.x + 20, b.y + 60)).toEqual({ side: 'before', id: cardId('b') });
  });

  it('a box goes along with all that is in it, and not into itself', () => {
    expect(where(frame('S'), a.x + 20, a.y + 20)).toEqual({ side: 'before', id: cardId('a') });
    for (const [x, y] of [[S.x + 20, S.y + 20], [s.x + 20, s.y + 20]]) expect(drop(frame('S'), x, y)).toBeNull();
    expect([...withAllIn(items, new Set([frame('S')]))]).toEqual([frame('S'), cardId('s')]);
  });

  it('let go on itself it stays', () => {
    expect(drop(cardId('a'), a.x + 20, a.y + 20)).toBeNull();
  });

  it('the only one of a box, let go elsewhere in it, stays in it', () => {
    const B = at(frame('B'));
    expect(drop(cardId('in B'), inB.x + 20, B.y + 12)).toMatchObject({ target: { where: { side: 'in', id: nodeId('B') } }, into: B, line: null });
  });
});

describe('in the tree', () => {
  const { items, at, drop } = looking('tree', paper, { w: 100, h: 30 });
  const [B, b, S, root] = [at(label('in B')), at(label('b')), at(label('S')), at('root')];
  const on = (id: string, y: number) => [at(id).x + 50, at(id).y + y] as const;

  it('every name can be carried, but not those of the stages and of the paper itself', () => {
    expect(items.filter((i) => !canCarry('tree', i)).map((i) => i.id)).toEqual(['root', ...['A', 'B', 'C', 'D'].map(label), untouched]);
  });

  it('on a name it goes into that section', () => {
    expect(drop(label('s'), ...on(label('in B'), 15))).toEqual({ target: { to: 'framework', where: { side: 'in', id: nodeId('in B') } }, into: B, line: null });
  });

  it('above or under a name it comes before or after that', () => {
    expect(drop(label('s'), ...on(label('in B'), 3))).toEqual({ target: { to: 'framework', where: { side: 'before', id: nodeId('in B') } }, into: null, line: { x: B.x, y: B.y - 2.5, w: B.w, h: 0 } });
    expect(drop(label('s'), ...on(label('b'), 32))).toEqual({ target: { to: 'framework', where: { side: 'after', id: nodeId('b') } }, into: null, line: { x: b.x, y: b.y + b.h + 2.5, w: b.w, h: 0 } });
  });

  it('on the name of a stage, up to its rim, into that stage', () => {
    for (const id of [nodeId('D'), emptyStage('limitations')]) {
      for (const y of [3, 15, 32]) expect(drop(label('s'), ...on(`label:${id}`, y))).toEqual({ target: { to: 'framework', where: { side: 'in', id } }, into: at(`label:${id}`), line: null });
    }
  });

  it('a name with a lot of text under it: only its rim is beside it', () => {
    const tall = looking('tree', paper, { w: 300, h: 160 });
    const { x, y } = tall.at(label('in B'));
    expect([14, 80, 146].map((down) => (tall.drop(label('s'), x + 20, y + down)!.target as { where: Where }).where.side)).toEqual(['in', 'in', 'in']);
    expect(tall.drop(label('s'), x + 20, y + 8)).toMatchObject({ target: { where: { side: 'before' } } });
  });

  it('beside a name, where what is in it would stand, it goes into it too', () => {
    expect(drop(label('c'), at(label('s')).x + 130, at(label('s')).y + 15)).toMatchObject({ target: { where: { side: 'in', id: nodeId('s') } } });
  });

  it('on the paper itself, or on a card outside the argument, it stays', () => {
    expect(drop(label('s'), root.x + 20, root.y + 3)).toBeNull();
    expect(drop(label('s'), ...on('label:loose', 15))).toBeNull();
    expect(drop('label:loose', ...on(label('D'), 15))).toMatchObject({ target: { where: { side: 'in', id: nodeId('D') } } });
  });

  it('a section goes along with all that is in it, and not into itself', () => {
    expect([...withAllIn(items, new Set([label('S')]))]).toEqual(['S', 's'].map(label));
    for (const t of ['S', 's']) expect(drop(label('S'), ...on(label(t), 15))).toBeNull();
    expect(drop(label('S'), S.x + 50, S.y + 2)).toBeNull();
  });

  it('far from all names it stays', () => {
    expect(drop(label('s'), B.x, -400)).toBeNull();
  });
});
