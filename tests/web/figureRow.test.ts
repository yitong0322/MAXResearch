import { describe, expect, it } from 'vitest';
import { FIGURE_GAP, figureRow as row } from '../../src/web/utils/figureRow';

const pt = (w: number, h: number) => ({ size: { w, h } });
const figureRow = (figures: ReturnType<typeof pt>[], width: number, max: number) => row(figures, width, max).map(({ w, h, pw, ph }) => ({ w, h, pw, ph }));
const across = (placed: Array<{ w: number }>) => placed.reduce((sum, f) => sum + f.w, FIGURE_GAP * (placed.length - 1));

describe('figures beside each other', () => {
  it('fill the card from edge to edge, in their own shape', () => {
    expect(figureRow([pt(200, 100)], 340, 240)).toEqual([{ w: 340, h: 170, pw: 340, ph: 170 }]);
  });

  it('several share the width, equally high, and the row ends where the card does', () => {
    const figures = figureRow([pt(400, 200), pt(400, 200), pt(300, 200)], 340, 240);
    expect(new Set(figures.map((f) => f.h)).size).toBe(1);
    expect(across(figures)).toBe(340);
    expect(figures.every((f) => f.pw === f.w && f.ph === f.h)).toBe(true);
  });

  it('a tall one is no higher than the most it may be: its frame still fills the width, the picture keeps its shape in it', () => {
    const [f] = figureRow([pt(300, 600)], 340, 240);
    expect([f.w, f.h]).toEqual([340, 240]);
    expect([f.pw, f.ph]).toEqual([120, 240]);
    const two = figureRow([pt(300, 600), pt(300, 600)], 340, 240);
    expect(across(two)).toBe(340);
    expect(two.every((x) => x.ph === 240 && x.pw === 120)).toBe(true);
  });

  it('stay in their order', () => {
    const figures = [pt(500, 250), pt(300, 300), pt(300, 310)];
    expect(row(figures, 340, 240).map((f) => f.figure)).toEqual(figures);
  });

  it('none, no row', () => {
    expect(figureRow([], 340, 240)).toEqual([]);
  });
});
