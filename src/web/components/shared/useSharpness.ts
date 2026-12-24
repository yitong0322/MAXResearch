import { useViewportStore } from '@xyflow/react';

/**
 * How many times as many pixels a drawing on the canvas needs at the canvas's zoom: more when the user zooms in to read
 * it, fewer where dozens of pages are in the window at once. Whole steps, so that zooming does not draw it again all the
 * time; 1 when it is out of sight.
 */
export function useSharpness(inSight: boolean): number {
  const step = useViewportStore(({ transform: [, , zoom] }) => (zoom < 0.45 ? 0.5 : Math.max(1, Math.ceil(zoom - 0.15))));
  return inSight ? step : 1;
}
