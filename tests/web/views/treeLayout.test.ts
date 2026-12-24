import { describe, expect, it } from 'vitest';
import { createWorkspace, emptySnapshot } from '../../../src/shared/factories';
import { outlineOf } from '../../../src/shared/outline';
import { nameBeside, treeLayout } from '../../../src/web/views/treeLayout';
import { emptyStage, makePaper, nodeId, type Section } from '../../helpers/paper';

function draw(tree: Section[], sizes: Record<string, [number, number]> = {}) {
  const layout = treeLayout(outlineOf(makePaper({ title: '论文名', tree })), {
    sizeOf: (id) => ({ w: sizes[id]?.[0] ?? 100, h: sizes[id]?.[1] ?? 30 }),
    linked: () => 0,
  });
  const at = new Map(layout.items.map((i) => [i.id, i]));
  return { ...layout, root: at.get('root')!, node: (title: string) => at.get(`label:${nodeId(title)}`)! };
}
const leaf = (title: string): Section => ({ title, pages: [1, 1] });

const last = `label:${emptyStage('limitations')}`;

describe('the argument as a tree', () => {
  const tree: Section[] = [{ title: 'A', kids: [leaf('a'), leaf('b')] }, { title: 'B', kids: [leaf('c')] }];

  it('starts at the paper and opens to the right, each level in its own column', () => {
    const v = draw(tree, { [`label:${nodeId('A')}`]: [180, 30] });
    expect(v.root).toMatchObject({ kind: 'root', title: '论文名', x: 0 });
    expect([v.node('A').x, v.node('B').x]).toEqual([136, 136]);
    expect([v.node('a').x, v.node('c').x]).toEqual([136 + 180 + 36, 136 + 180 + 36]);
  });

  it('leaves 5 between two names, 10 more between chapters, and stands a section in the middle of what is in it', () => {
    const v = draw(tree);
    expect(v.node('b').y - v.node('a').y).toBe(35);
    expect(v.node('c').y - v.node('b').y).toBe(45);
    expect(v.node('A').y).toBe((v.node('a').y + v.node('b').y) / 2);
    expect(v.root.y).toBe((v.node('A').y + v.items.find((i) => i.id === last)!.y) / 2); // all five stages are there
  });

  it('gives a tall section the room it needs', () => {
    const v = draw(tree, { [`label:${nodeId('A')}`]: [100, 200] });
    expect(v.node('B').y).toBeGreaterThanOrEqual(v.node('A').y + 200 + 6);
    expect(v.bounds.y).toBe(0);
  });

  it('draws a line from every section to each section in it', () => {
    const v = draw(tree);
    expect(v.trunk).toHaveLength(5 + 3);
    expect(v.trunk![0]).toMatch(/^M 100 [\d.]+ /);
  });

  it('goes as deep as the paper does', () => {
    const deep = Array.from({ length: 9 }, (_, i) => `s${i}`).reduceRight<Section[]>((kids, title) => [{ title, kids: kids.length ? kids : [leaf('end')] }], []);
    const v = draw(deep);
    expect(v.node('end').x).toBe(136 * 10);
    expect(v.node('s0')).toMatchObject({ kind: 'label', x: 136 }); // a stage, also when it is the only one
  });

  it('keeps cards that are outside the framework, under the last chapter', () => {
    const s = makePaper({ tree: [leaf('A'), leaf('B')] });
    s.treeNodes = s.treeNodes.filter((n) => n.title === 'A');
    const items = treeLayout(outlineOf(s), { sizeOf: () => ({ w: 100, h: 30 }), linked: () => 0 }).items;
    expect(items.map((i) => (i.kind === 'label' ? i.node.title : i.kind))).toEqual(['root', 'A', '核心主张与贡献', '方法架构与推导', '实验证据与消融', '局限性与边界', 'B']);
  });

  it('is the name of the document alone while there is nothing in it', () => {
    const empty = outlineOf(emptySnapshot(createWorkspace('论文名')));
    expect(treeLayout(empty, { sizeOf: () => ({ w: 100, h: 30 }), linked: () => 0 }).items).toHaveLength(1);
  });

  it('each name hangs on the one it is in, and the stages on the paper', () => {
    const v = draw(tree);
    expect([v.node('a').parent, v.node('A').parent, v.root.parent]).toEqual([`label:${nodeId('A')}`, 'root', undefined]);
  });
});

describe('the arrow keys among the names', () => {
  const v = draw([{ title: 'A', kids: [leaf('a'), leaf('b')] }, { title: 'B' }, { title: 'C', kids: [leaf('c')] }]);
  const go = (from: string, key: string) => {
    const to = nameBeside(v, from === 'root' ? v.root : v.node(from), key);
    return to && (to.kind === 'label' ? to.node.title : to.id);
  };

  it('lead out and in, and along the column past the ends of sections', () => {
    expect([go('a', 'ArrowLeft'), go('A', 'ArrowLeft'), go('root', 'ArrowRight'), go('A', 'ArrowRight')]).toEqual(['A', 'root', 'A', 'a']);
    expect([go('b', 'ArrowDown'), go('c', 'ArrowUp'), go('A', 'ArrowDown')]).toEqual(['c', 'b', 'B']);
  });

  it('where nothing is further they stay; other keys are none of theirs', () => {
    expect([go('root', 'ArrowLeft'), go('root', 'ArrowUp'), go('B', 'ArrowRight'), go('a', 'ArrowUp')]).toEqual(['root', 'root', 'B', 'a']);
    expect(go('a', 'Enter')).toBeNull();
  });
});
