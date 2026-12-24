// What shows while something is carried: what it would go into is ringed, a line shows where it would come in between,
// and its name goes along with the pointer.
import { useViewportStore, ViewportPortal } from '@xyflow/react';
import type { CSSProperties } from 'react';
import { MarkdownView } from '../shared/MarkdownView';
import { useCarried } from './useCarrying';
import { nameOf } from './words';

/** On the canvas; as thick at every zoom. */
export function CarryMarks() {
  const landing = useCarried((s) => s.landing);
  const zoom = useViewportStore((s) => s.transform[2]);
  if (!landing) return null;
  const { into, line } = landing;
  return (
    <ViewportPortal>
      {into ? <div className="mx-into" data-kind={into.kind} data-depth={'node' in into ? into.node?.depth : undefined} style={{ left: into.x, top: into.y, width: into.w, height: into.h, '--mx-thick': `${2 / zoom}px` } as CSSProperties} /> : null}
      {line ? <div className="mx-comes" data-upright={!line.w} style={{ left: line.x, top: line.y, width: line.w, height: line.h, '--mx-thick': `${3 / zoom}px` } as CSSProperties} /> : null}
    </ViewportPortal>
  );
}

/** Beside the pointer, as far as the canvas goes. */
export function CarriedName() {
  const { item, at } = useCarried();
  return item ? (
    <div className="mx-carry-name" style={{ top: at.y + 12 }}>
      <span style={{ width: at.x + 6 }} />
      <div><MarkdownView inline source={nameOf(item)} /></div>
    </div>
  ) : null;
}
