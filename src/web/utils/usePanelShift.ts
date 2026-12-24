// A panel that drops from a top-row button (导入论文, 筛选) is right-aligned to its button. In a window narrower than
// the app supports, the tools wrap onto a second line of the top row, and that would put the panel outside the row:
// over the sidebar's edge, or off the window. This keeps it inside.
import { useLayoutEffect, useState, type RefObject } from 'react';
import { useCanvasChrome } from './useCanvasChrome';

interface Span {
  left: number;
  right: number;
}

/**
 * How far to move a panel sideways so it lies inside `bounds` (positive: to the right). A panel wider than the
 * bounds is put at their left end: its start is what must be readable.
 */
export function shiftInside(panel: Span, bounds: Span): number {
  if (panel.right - panel.left > bounds.right - bounds.left) return bounds.left - panel.left;
  if (panel.left < bounds.left) return bounds.left - panel.left;
  if (panel.right > bounds.right) return bounds.right - panel.right;
  return 0;
}

/**
 * How far to move the panel of `anchor` (the wrapper its button is in; the panel is `width` wide and right-aligned
 * to it) so that it stays inside the toolbar: use it as `right: -shift`.
 */
export function usePanelShift(anchor: RefObject<HTMLElement | null>, open: boolean, width: number): number {
  const rowWidth = useCanvasChrome().rowWidth; // the row is laid out again when this changes
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const el = anchor.current;
    const at = open && el ? el.getBoundingClientRect() : null;
    const bar = el?.closest('[role="toolbar"]')?.getBoundingClientRect();
    // (no sizes to go by where nothing has been laid out)
    setShift(at && bar && at.width > 0 ? shiftInside({ left: at.right - width, right: at.right }, bar) : 0);
  }, [anchor, open, width, rowWidth]);
  return shift;
}
