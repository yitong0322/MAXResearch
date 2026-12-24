import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TextLevel } from '../../../src/shared/types';
import { otherLines, slide, stepsOf } from '../../../src/web/components/paper/slide';
import { drawnOf } from '../../helpers/drawn';
import { cardId, makePaper, nodeId } from '../../helpers/paper';

const leaf = (i: number) => ({ title: `s${i}`, pages: [i, i] as [number, number] });
const paper = makePaper({ tree: [{ title: 'A', kids: [leaf(1), leaf(2), leaf(3)] }, { title: 'B', kids: [leaf(4), leaf(5), leaf(6)] }] });
const stage = { w: 1000, h: 900, cover: 0 };
const still = { x: 0, y: 0, zoom: 1 };
const draw = (level: TextLevel, opened: string[] = []) => drawnOf(paper, 'read', level, { opened });

describe('how pieces go to their new places', () => {
  it('what stays comes from where it stood', () => {
    const [before, after] = [draw('takeaway'), draw('takeaway', [nodeId('s1')])];
    const row = `gist:${nodeId('s2')}`;
    const y = (d: typeof before) => d.layout.items.find((i) => i.id === row)!.y;
    expect(y(after)).toBeGreaterThan(y(before));
    const tall = { ...stage, h: 4000 };
    expect(stepsOf(before, still, after, still, tall).find((s) => s.id === row)).toEqual({ id: row, from: { x: 0, y: y(before) - y(after) }, fresh: false });
  });

  it('what is new comes up where the same part of the paper stood', () => {
    const [before, after] = [draw('full'), draw('takeaway')];
    const row = `gist:${nodeId('s1')}`;
    const step = stepsOf(before, still, after, still, { ...stage, w: 3000 }).find((s) => s.id === row)!;
    const card = before.layout.items.find((i) => i.id === cardId('s1'))!;
    const now = after.layout.items.find((i) => i.id === row)!;
    expect(step).toEqual({ id: row, from: { x: card.x - now.x, y: card.y - now.y }, fresh: true });
  });

  it('pieces outside the window are left alone, and nothing comes from further away than its edge', () => {
    const [before, after] = [draw('full'), draw('takeaway')];
    const steps = stepsOf(before, still, after, still, { ...stage, h: 500 });
    expect(steps.length).toBeGreaterThan(1);
    for (const s of steps) {
      expect(after.layout.items.find((i) => i.id === s.id)!.y).toBeLessThan(500);
      expect(Math.abs(s.from.y)).toBeLessThanOrEqual(250);
    }
  });

  it('a line that takes another way is told from one that stays as it is', () => {
    const linked = makePaper({ tree: [{ title: 'A', kids: [leaf(1), leaf(2), leaf(3)] }, { title: 'B', kids: [leaf(4), leaf(5), leaf(6)] }], links: [['s1', 's2', 'custom'], ['s4', 's5', 'custom']] });
    const [first, second] = linked.edges.map((e) => e.id);
    const sized = (h: number) => drawnOf(linked, 'nested', 'takeaway', { sizeOf: (id) => ({ w: 256, h: id === cardId('s3') ? h : 100 }) });
    const way = (d: ReturnType<typeof sized>, id: string) => d.scene.lines.find((l) => l.id === id)!.d;
    const [before, after] = [sized(100), sized(300)]; // taller still, its stage has one row and the next one is narrower
    expect([way(after, first) === way(before, first), way(after, second) === way(before, second)]).toEqual([true, false]);
    expect([...otherLines(before, after)]).toEqual([second]);
    expect([...otherLines(before, before)]).toEqual([]);
    expect(otherLines(drawnOf(linked, 'tree', 'topic'), before)).toEqual(new Set([first, second]));
    expect(otherLines(before, drawnOf(linked, 'tree', 'topic')).size).toBeGreaterThan(8); // the tree itself is made of lines
    expect([...otherLines(draw('takeaway'), draw('full'))]).toContain(`cite ${cardId('s1')}`);
  });

  describe('on the way', () => {
    const moved: KeyframeAnimationOptions[] = [];
    const frames: unknown[] = [];
    const media = window.matchMedia;
    const root = document.createElement('div');
    beforeEach(() => {
      moved.length = 0;
      frames.length = 0;
      root.innerHTML = '<div class="react-flow__node" data-id="a"><div class="mx-piece"></div></div><div class="mx-lines"><svg><g data-line="l1"></g><g data-line="l2"></g></svg><span data-line="l1"></span></div>';
      document.body.append(root);
      Element.prototype.animate = function (given, timing) {
        frames.push(given);
        moved.push(timing as KeyframeAnimationOptions);
        return {} as Animation;
      };
      window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    });
    afterEach(() => {
      root.remove();
      root.removeAttribute('style');
      window.matchMedia = media;
      delete (Element.prototype as { animate?: unknown }).animate;
    });

    it('is only what really goes somewhere, and nothing for someone who wants no motion', () => {
      const steps = [{ id: 'a', from: { x: 0, y: 40 }, fresh: false }, { id: 'a', from: { x: 0, y: 0 }, fresh: false }];
      slide(root, steps, new Set());
      expect(moved).toHaveLength(1);
      window.matchMedia = ((q: string) => ({ matches: q.includes('reduce') })) as typeof window.matchMedia;
      slide(root, steps, new Set(['l1']));
      expect(moved).toHaveLength(1);
    });

    it('a line that takes another way comes up there, its name with it', () => {
      slide(root, [], new Set(['l1']));
      expect(frames).toEqual([[{ opacity: 0 }, { opacity: 1 }], [{ opacity: 0 }, { opacity: 1 }]]);
    });

    // the build writes 350ms as .35s
    it.each([['350ms', 350], ['.35s', 350], ['0.2s', 200], ['', 350]])('it takes as long as the design says: %s', (token, ms) => {
      root.style.setProperty('--sk-duration-in-page', token);
      slide(root, [{ id: 'a', from: { x: 0, y: 40 }, fresh: false }], new Set());
      expect(moved[0].duration).toBeCloseTo(ms);
    });
  });
});
