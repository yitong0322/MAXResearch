// The room the canvas keeps between the sidebars, and the window's width as the layout follows it. (How the window
// is shared out is in chromeLayout.test.ts.)
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CANVAS_MIN_WIDTH, useViewportWidth } from '../../src/web/utils/sidebarLayout';

it('the canvas keeps 880 px while the sidebars can give way', () => expect(CANVAS_MIN_WIDTH).toBe(880));

describe('useViewportWidth', () => {
  const original = window.innerWidth;
  afterEach(() => {
    window.innerWidth = original;
  });

  it('follows the window as it is resized', () => {
    window.innerWidth = 1512;
    const { result } = renderHook(() => useViewportWidth());
    expect(result.current).toBe(1512);
    act(() => {
      window.innerWidth = 1100;
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toBe(1100);
  });
});
