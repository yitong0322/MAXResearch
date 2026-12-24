// Near the edges of the canvas the window goes on while something is carried.
import { describe, expect, it } from 'vitest';
import { glideOf } from '../../../src/web/components/paper/useCarrying';

describe('the window while something is carried', () => {
  const box = { left: 100, top: 0, right: 1100, bottom: 900 };
  const middle = { x: 600, y: 450 };
  const glide = (x: number, y: number, from = middle) => glideOf({ x, y }, box, from);

  it('stays where it is as long as the pointer is in the middle', () => {
    expect(glide(600, 450)).toEqual({ x: 0, y: 0 });
    expect(glide(200, 700)).toEqual({ x: 0, y: 0 });
  });

  it('goes on near an edge, the faster the nearer, and no faster outside', () => {
    const [near, nearer, at, outside] = [850, 880, 900, 1400].map((y) => -glide(600, y).y);
    expect([near > 0, nearer > near, at > nearer, outside === at]).toEqual([true, true, true, true]);
    expect(glide(600, 20).y).toBeGreaterThan(0);
    expect(glide(105, 450).x).toBeGreaterThan(0);
    expect(glide(1099, 450).x).toBeLessThan(0);
  });

  it('what was taken near an edge does not set off at once, only when it is carried nearer', () => {
    const from = { x: 600, y: 860 };
    expect(glide(600, 860, from)).toEqual({ x: 0, y: 0 });
    expect(glide(600, 800, from)).toEqual({ x: 0, y: 0 });
    expect(glide(600, 890, from).y).toBeLessThan(0);
  });
});
