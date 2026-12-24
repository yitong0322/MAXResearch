import { describe, expect, it } from 'vitest';
import { broughtIn, extentOf, isInView, openingViewport, resized, rowTop, viewportOn, windowOf, within } from '../../../src/web/views/stage';

const stage = { w: 968, h: 900, cover: 0 };
const onScreen = (p: { x: number; y: number }, v: { x: number; y: number; zoom: number }) => [Math.round(p.x * v.zoom + v.x), Math.round(p.y * v.zoom + v.y)];

describe('how a view opens', () => {
  it('whole file: as wide as the window, from its first page', () => {
    const bounds = { x: 0, y: 0, w: 988, h: 20000 };
    const v = openingViewport('read', bounds, stage);
    expect(v.zoom).toBeCloseTo(920 / 988);
    expect(onScreen({ x: 0, y: 0 }, v)).toEqual([24, 84]);
  });

  it('whole file: letters are as large in all three amounts of text, the column in the middle', () => {
    const v = openingViewport('read', { x: 0, y: 0, w: 640, h: 3000 }, stage);
    expect(v.zoom).toBeCloseTo(920 / 988);
    const [left] = onScreen({ x: 0, y: 0 }, v);
    const [right] = onScreen({ x: 640, y: 0 }, v);
    expect(Math.abs(left - (968 - right))).toBeLessThanOrEqual(1);
  });

  it('whole file: with the Chinese beside the pages, as wide as pages and Chinese together', () => {
    expect(openingViewport('read', { x: 0, y: 0, w: 1172, h: 20000 }, stage, 1172).zoom).toBeCloseTo(920 / 1172);
    expect(openingViewport('read', { x: 0, y: 0, w: 640, h: 3000 }, stage, 1172).zoom).toBeCloseTo(920 / 1172);
  });

  it('whole file: neither tiny in a small window nor huge in a large one', () => {
    const bounds = { x: 0, y: 0, w: 988, h: 20000 };
    expect(openingViewport('read', bounds, { w: 400, h: 600, cover: 0 }).zoom).toBe(0.5);
    expect(openingViewport('read', bounds, { w: 2400, h: 1200, cover: 0 }).zoom).toBe(1.4);
  });

  it('boxes: as wide as the window but not larger than they are, from the top', () => {
    const v = openingViewport('nested', { x: 0, y: 0, w: 1220, h: 4000 }, stage);
    expect(v.zoom).toBeCloseTo(920 / 1220);
    expect(onScreen({ x: 0, y: 0 }, v)).toEqual([24, 84]);
    expect(openingViewport('nested', { x: 0, y: 0, w: 300, h: 100 }, stage).zoom).toBe(1);
  });

  it('a tree: whole and in the middle when that can be read, otherwise large enough to read, from its root', () => {
    const whole = openingViewport('tree', { x: 0, y: 0, w: 800, h: 900 }, stage);
    expect(whole.zoom).toBeCloseTo(732 / 900);
    const large = openingViewport('tree', { x: 0, y: 0, w: 3000, h: 6000 }, stage);
    expect(large.zoom).toBe(0.85);
    // the root stands at the left, halfway down
    expect(onScreen({ x: 0, y: 3000 }, large)).toEqual([24, 450]);
  });

  it('an empty document opens at its natural size', () => {
    for (const view of ['read', 'nested', 'tree'] as const) {
      const v = openingViewport(view, { x: 0, y: 0, w: 0, h: 0 }, stage);
      expect(Number.isFinite(v.x) && Number.isFinite(v.y) && v.zoom >= 0.5 && v.zoom <= 1.4).toBe(true);
    }
  });
});

describe('going to a place', () => {
  const now = { x: 24, y: 84, zoom: 1 };

  it('whole file: it comes to the top, under the buttons; nothing moves sideways', () => {
    expect(viewportOn('read', { x: 692, y: 5000, w: 296, h: 200 }, now, stage)).toEqual({ x: 24, y: 84 - 5000, zoom: 1 });
  });

  it('elsewhere: nothing moves when all of it is in view already', () => {
    expect(viewportOn('nested', { x: 100, y: 100, w: 200, h: 200 }, now, stage)).toEqual(now);
  });

  it('elsewhere: it comes to the middle, or is shown from its start when it is too large', () => {
    const v = viewportOn('tree', { x: 2000, y: 3000, w: 100, h: 40 }, now, stage);
    expect(onScreen({ x: 2050, y: 3020 }, v)).toEqual([484, 450]);
    // its row of buttons has its place above it, under those at the top
    expect(onScreen({ x: 2000, y: 3000 }, viewportOn('nested', { x: 2000, y: 3000, w: 1200, h: 2000 }, now, stage))).toEqual([24, 128]);
    const just = viewportOn('nested', { x: 2000, y: 3000, w: 600, h: 720 }, now, stage);
    expect(rowTop({ top: 3000 + just.y, bottom: 3720 + just.y }, 900)).toBe(84);
  });

  it('comes nearer when everything is too small to read', () => {
    expect(viewportOn('nested', { x: 100, y: 100, w: 200, h: 200 }, { x: 0, y: 0, zoom: 0.2 }, stage).zoom).toBe(0.55);
  });

  it('the part of the window a drawer covers does not count', () => {
    const v = viewportOn('tree', { x: 2000, y: 3000, w: 100, h: 40 }, now, { w: 412, h: 900, cover: 556 });
    expect(onScreen({ x: 2050, y: 3020 }, v)).toEqual([206, 450]);
  });
});

describe('bringing something into view', () => {
  const now = { x: 24, y: 84, zoom: 1 };
  const box = (x: number, y: number, w = 200, h = 100) => ({ x, y, w, h });

  it('the window moves no further than that takes', () => {
    expect(broughtIn(box(100, 100), now, stage)).toEqual(now);
    expect(broughtIn(box(100, 700), now, stage)).toEqual({ ...now, y: 0 }); // its end over the buttons at the foot: 800 of 900
    expect(broughtIn(box(100, -50), now, stage)).toEqual({ ...now, y: 134 }); // its beginning under those at the top
    expect(broughtIn(box(800, 100), now, stage)).toEqual({ ...now, x: -56 });
    expect(broughtIn(box(-100, 100), now, stage)).toEqual({ ...now, x: 124 });
  });

  it('what is larger than the window is shown from its beginning', () => {
    for (const y of [300, -300]) expect(onScreen({ x: 100, y }, broughtIn(box(100, y, 200, 2000), now, stage))).toEqual([124, 84]);
  });
});

describe('the window gets another size', () => {
  const bounds = { x: 0, y: 0, w: 988, h: 20000 };
  const narrow = { w: 700, h: 900, cover: 0 };
  /** The line of the file that is right under the buttons. */
  const line = (v: { y: number; zoom: number }) => (84 - v.y) / v.zoom;

  it('a file that filled its width still does, at the same line', () => {
    const open = openingViewport('read', bounds, stage);
    const now = { ...open, y: 84 - 5000 * open.zoom };
    const v = resized('read', bounds, now, stage, narrow);
    expect(v.zoom).toBeCloseTo(652 / 988);
    expect(line(v)).toBeCloseTo(5000);
    expect(onScreen({ x: 0, y: 0 }, v)[0]).toBe(24);
  });

  it('what the user zoomed keeps its size, in the middle again', () => {
    const now = { x: 100, y: 84 - 5000 * 0.6, zoom: 0.6 };
    const v = resized('read', bounds, now, stage, narrow);
    expect(v.zoom).toBe(0.6);
    expect(line(v)).toBeCloseTo(5000);
    const [left] = onScreen({ x: 0, y: 0 }, v);
    const [right] = onScreen({ x: 988, y: 0 }, v);
    expect(Math.abs(left - (700 - right))).toBeLessThanOrEqual(1);
  });

  it('beside a drawer the whole file is as wide as what the drawer leaves', () => {
    const open = openingViewport('read', bounds, stage);
    const v = resized('read', bounds, open, stage, { w: 620, h: 900, cover: 348 });
    expect(v.zoom).toBeCloseTo(572 / 988);
  });
});

describe('how far one can go', () => {
  const win = { w: 968, h: 900 };

  it('content as wide as the window or less stays in the middle: only up and down', () => {
    const [[left], [right]] = extentOf('read', { x: 0, y: 0, w: 908, h: 9000 }, stage, 1);
    expect(right - left).toBeCloseTo(win.w);
    expect((left + right) / 2).toBeCloseTo(454);
  });

  it('above the first and under the last there is room for the buttons', () => {
    const [[, top], [, bottom]] = extentOf('read', { x: 0, y: 0, w: 908, h: 9000 }, stage, 0.5);
    expect(top).toBe(-84 / 0.5);
    expect(bottom).toBe(9000 + 100 / 0.5);
  });

  it('a short document stays at the top, a small tree in the middle', () => {
    const bounds = { x: 0, y: 0, w: 640, h: 200 };
    const [[, top], [, bottom]] = extentOf('read', bounds, stage, 1);
    expect([top, bottom]).toEqual([-84, -84 + 900]);
    const [[, t], [, b]] = extentOf('tree', bounds, stage, 1);
    expect([(t + b) / 2, b - t]).toEqual([100, 900]);
  });

  it('what a drawer covers can be brought out from under it', () => {
    const [[left], [right]] = extentOf('read', { x: 0, y: 0, w: 908, h: 9000 }, { w: 412, h: 900, cover: 556 }, 1);
    expect(left).toBe(-24);
    expect(right).toBe(908 + 24 + 556);
  });

  it('the last page cannot come to the top, so it stays as far down as scrolling would leave it', () => {
    const bounds = { x: 0, y: 0, w: 908, h: 9000 };
    const extent = extentOf('read', bounds, stage, 1);
    const v = within({ x: 24, y: 84 - 8800, zoom: 1 }, extent, stage);
    expect([v.x, v.y]).toEqual([30, -(9000 + 100 - 900)]);
    expect(within({ x: 30, y: -500, zoom: 1 }, extent, stage)).toEqual({ x: 30, y: -500, zoom: 1 });
  });

  it('the window is what the canvas shows of it', () => {
    expect(windowOf({ x: 24, y: -416, zoom: 0.5 }, stage)).toEqual({ x: -48, y: 832, w: 1936, h: 1800, line: 1000 });
    expect(isInView({ x: 0, y: 1100, w: 100, h: 100 }, { x: 24, y: -416, zoom: 0.5 }, stage)).toBe(true);
    expect(isInView({ x: 0, y: 0, w: 100, h: 100 }, { x: 24, y: -416, zoom: 0.5 }, stage)).toBe(false);
  });
});

describe('where the row of buttons of a piece stands', () => {
  it('above it, or under it when the buttons of the window are in the way', () => {
    expect(rowTop({ top: 300, bottom: 500 }, 900)).toBe(256);
    expect(rowTop({ top: 84, bottom: 270 }, 900)).toBe(278);
  });

  it('over it when it is taller than the window', () => {
    expect(rowTop({ top: 84, bottom: 880 }, 900)).toBe(84);
    expect(rowTop({ top: -400, bottom: 1400 }, 900)).toBe(84);
  });
});
