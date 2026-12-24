// The row of buttons beside what is picked, as large at every zoom; it goes along with it and is not there when that has
// left the window.
import { useViewportStore } from '@xyflow/react';
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { Rect } from '../../views/layout';
import { ACTIONS, ROOM, rowTop } from '../../views/stage';
import { GlassSurface } from '../ui/GlassSurface';

export function Beside({ at, label, quiet = false, children }: { at: Rect; label: string; quiet?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(0);
  const left = useViewportStore(({ width, transform: [x, , zoom] }) => Math.round(Math.max(ACTIONS.gap, Math.min(at.x * zoom + x, (width || Infinity) - wide - ACTIONS.gap))));
  const top = useViewportStore(({ height, transform: [, y, zoom] }) => Math.round(rowTop({ top: at.y * zoom + y, bottom: (at.y + at.h) * zoom + y }, height)));
  const gone = useViewportStore(({ height, transform: [, y, zoom] }) => (at.y + at.h) * zoom + y <= ROOM.top || (height > 0 && at.y * zoom + y > height));
  useLayoutEffect(() => setWide(ref.current?.offsetWidth ?? 0), [children, gone]);
  if (gone) return null;
  return (
    // what is selected in the card stays selected while a button is pressed; a field in the row takes the keyboard
    <div ref={ref} className="mx-actions-at" data-quiet={quiet} onMouseDown={(e: MouseEvent) => e.target instanceof HTMLInputElement || e.preventDefault()} style={{ transform: `translate(${left}px, ${top}px)` }}>
      <GlassSurface solid role="toolbar" aria-label={label} radius="input" shadow="pill" className="mx-actions">
        {children}
      </GlassSurface>
    </div>
  );
}
