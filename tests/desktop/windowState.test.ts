// The window opens where the user left it, unless that place is gone (a display was unplugged).
import { describe, expect, it } from 'vitest';
import { MIN_WINDOW, restoreWindowState } from '../../desktop/windowState';

const LAPTOP = { x: 0, y: 25, width: 1512, height: 919 };
const EXTERNAL = { x: 1512, y: 0, width: 2560, height: 1415 };

describe('restoreWindowState', () => {
  it('opens at the default size, left for the system to centre, when nothing was saved', () => {
    const state = restoreWindowState(null, [EXTERNAL]);
    expect(state).toEqual({ width: 1440, height: 920, maximized: false });
  });

  it('caps the default size to a small display', () => {
    const state = restoreWindowState(undefined, [{ x: 0, y: 25, width: 1280, height: 720 }]);
    expect(state).toEqual({ width: 1280, height: 720, maximized: false });
  });

  it('restores the saved size and position when the window still fits a connected display', () => {
    const saved = { x: 1700, y: 120, width: 1600, height: 1000, maximized: false };
    expect(restoreWindowState(saved, [LAPTOP, EXTERNAL])).toEqual(saved);
  });

  it('restores the maximized flag', () => {
    const saved = { x: 100, y: 60, width: 1200, height: 800, maximized: true };
    expect(restoreWindowState(saved, [LAPTOP]).maximized).toBe(true);
  });

  it('keeps the size but not the position when the display it was on is gone', () => {
    const saved = { x: 1700, y: 120, width: 1300, height: 800, maximized: false };
    expect(restoreWindowState(saved, [LAPTOP])).toEqual({ width: 1300, height: 800, maximized: false });
  });

  it('shrinks a window that is larger than its display and keeps it on screen', () => {
    // its centre (800, 600) is on the laptop display, its edges are far outside
    const saved = { x: -700, y: -400, width: 3000, height: 2000, maximized: false };
    expect(restoreWindowState(saved, [LAPTOP])).toEqual({
      x: LAPTOP.x,
      y: LAPTOP.y,
      width: LAPTOP.width,
      height: LAPTOP.height,
      maximized: false,
    });
  });

  it('pulls back a window that hangs over the edge of its display', () => {
    const saved = { x: 900, y: 500, width: 1000, height: 700, maximized: false };
    const state = restoreWindowState(saved, [LAPTOP]);
    expect(state.x! + state.width).toBeLessThanOrEqual(LAPTOP.x + LAPTOP.width);
    expect(state.y! + state.height).toBeLessThanOrEqual(LAPTOP.y + LAPTOP.height);
    expect(state.width).toBe(1000);
    expect(state.height).toBe(700);
  });

  it('ignores a saved state that is not usable', () => {
    const fallback = { width: 1440, height: 919, maximized: false };
    expect(restoreWindowState('nonsense', [LAPTOP])).toEqual(fallback);
    expect(restoreWindowState({ width: 'wide', height: 800 }, [LAPTOP])).toEqual(fallback);
    expect(restoreWindowState({ width: Number.NaN, height: 800 }, [LAPTOP])).toEqual(fallback);
    expect(restoreWindowState({ width: -5, height: 0 }, [LAPTOP])).toEqual(fallback);
  });

  it('never opens smaller than the minimum size', () => {
    const state = restoreWindowState({ x: 50, y: 50, width: 300, height: 200, maximized: false }, [LAPTOP]);
    expect(state.width).toBe(MIN_WINDOW.width);
    expect(state.height).toBe(MIN_WINDOW.height);
  });
});
