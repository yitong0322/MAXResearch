// The edge of a sidebar that changes its width: drag it, or focus it and use the arrow keys, Home and End; a double
// click puts the default width back. The two sidebars on the left have it on their right, the chat on its left: either
// way, pulling the edge away from the sidebar makes it wider.
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { SIDEBAR_WIDTH } from '../../store/sidebarPrefs';

const WIDTH_STEP = 16;

export interface SidebarEdgeProps {
  /** Which side of the sidebar the edge is on. */
  side: 'left' | 'right';
  label: string;
  /** As drawn. */
  width: number;
  /** The widest the window lets it be now. */
  maxWidth: number;
  /** Read at the moment of a move: the width as drawn, and the widest it may be, which the other sidebar and the
   * window decide. */
  readDrawn(): number;
  readLimit(): number;
  setWidth(width: number): void;
  /** Its narrowest and its default width (those of the sidebars on the left when not given). */
  sizes?: { min: number; default: number };
}

export function SidebarEdge({ side, label, width, maxWidth, readDrawn, readLimit, setWidth, sizes = SIDEBAR_WIDTH }: SidebarEdgeProps) {
  const [resizing, setResizing] = useState(false);
  const stopResize = useRef<(() => void) | null>(null);
  useEffect(() => () => stopResize.current?.(), []);

  /** Moves the edge to `to`, within what the window lets it be. A move that leaves it as wide as it is drawn stores
   * nothing: a width the window cannot show now stays remembered for when it can. */
  const moveEdge = (to: number) => {
    const next = Math.max(sizes.min, Math.min(to, readLimit()));
    if (next !== readDrawn()) setWidth(next);
  };

  const startResize = (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    stopResize.current?.();
    // The second press of a double click puts the width back. (Not onDoubleClick: while the button is down the layer
    // below is over the whole window, the release lands on it, and the dblclick never reaches this edge.)
    if (e.detail >= 2) {
      setWidth(sizes.default);
      return;
    }
    const startX = e.clientX;
    const startWidth = width; // as drawn: a stored width the window cannot show is not where the edge is
    const away = side === 'right' ? 1 : -1; // pulling away from the sidebar widens it
    const move = (ev: MouseEvent) => moveEdge(startWidth + away * (ev.clientX - startX));
    const stop = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', stop);
      stopResize.current = null;
      setResizing(false);
    };
    stopResize.current = stop;
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', stop);
    setResizing(true);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const wider = side === 'right' ? 'ArrowRight' : 'ArrowLeft';
    const narrower = side === 'right' ? 'ArrowLeft' : 'ArrowRight';
    const to = { [wider]: width + WIDTH_STEP, [narrower]: width - WIDTH_STEP, Home: sizes.min, End: maxWidth }[e.key];
    if (to === undefined) return;
    e.preventDefault(); // handled here: no scrolling, and the canvas shortcuts skip it
    moveEdge(to);
  };

  return (
    <>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-valuemin={sizes.min}
        aria-valuemax={maxWidth}
        aria-valuenow={width}
        tabIndex={0}
        className="lib-resizer"
        data-side={side}
        data-dragging={resizing || undefined}
        onMouseDown={startResize}
        onKeyDown={onKeyDown}
      />
      {/* while dragging the edge: keeps the mouse ours when it passes over an embedded frame on the canvas */}
      {resizing && <div style={{ position: 'fixed', inset: 0, zIndex: 90, cursor: 'col-resize' }} />}
    </>
  );
}
