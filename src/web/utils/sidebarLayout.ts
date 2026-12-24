// The room the canvas area keeps between the two sidebars, and the window's width as the layout follows it. The
// canvas with its top row needs 880 px to keep its controls on one line: whatever their stored widths, the sidebars
// are drawn no wider than what is left, and never under their own minimum (see chromeLayout's sidebarWidths).
import { useSyncExternalStore } from 'react';

export const CANVAS_MIN_WIDTH = 880;

const subscribe = (onChange: () => void) => {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
};

/** The window's width, following resizes. */
export function useViewportWidth(): number {
  return useSyncExternalStore(subscribe, () => window.innerWidth);
}
