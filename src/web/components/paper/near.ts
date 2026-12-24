// Pages and figures are drawn only where the window is, or soon will be: a paper has hundreds of them.
import { useViewportStore } from '@xyflow/react';

/** Whether a piece is in the window, or at most one window away from it. */
export function useNear(x: number, y: number, w: number, h: number): boolean {
  return useViewportStore(({ width, height, transform: [left, top, zoom] }) => {
    if (!width || !height) return true; // not measured
    const [at, down] = [x * zoom + left, y * zoom + top];
    return at < width * 1.5 && at + w * zoom > -width / 2 && down < height * 2 && down + h * zoom > -height;
  });
}
