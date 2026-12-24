// The corner of a card in 嵌套框, dragged to make the card wider or narrower. While
// it is dragged the card is drawn at that width and the others make room (store/resizing.ts); let go, the width is kept
// with the card, one step to undo. A double click makes it as wide as cards are again. Only the width is set: the
// height follows what the card says.
import { useReactFlow } from '@xyflow/react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { FoldBox } from '../../../shared/types';
import { useResizing } from '../../store/resizing';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { cardWidth, LEAF_WIDTH } from '../../views/nestedLayout';

const store = () => useWorkspaceStore.getState();

/** Keeps the width, or none when it is as wide as cards are; nothing when that is what is kept already. */
function keepWidth(id: string, w: number | undefined) {
  const box = findBox(store(), id) as FoldBox | undefined;
  const width = w === LEAF_WIDTH ? undefined : w;
  if (!box || box.payload.width === width) return;
  store().updateBoxPayload<'fold'>(id, ({ width: _was, ...rest }) => (width === undefined ? rest : { ...rest, width }));
}

export function CardGrip({ id, width }: { id: string; width: number }) {
  const flow = useReactFlow();

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const zoom = flow.getViewport().zoom || 1;
    const from = e.clientX;
    let w = width;
    let frame = 0;
    const show = () => {
      frame = 0;
      useResizing.setState({ now: { id, w } });
    };
    const move = (m: PointerEvent) => {
      w = cardWidth(width + (m.clientX - from) / zoom);
      if (typeof requestAnimationFrame === 'undefined') show();
      else if (!frame) frame = requestAnimationFrame(show);
    };
    const done = (u: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      if (frame) cancelAnimationFrame(frame);
      if (u.type === 'pointerup') keepWidth(id, w);
      useResizing.setState({ now: null });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
    useResizing.setState({ now: { id, w } });
  };

  return (
    <div
      className="mx-grip nodrag nopan"
      title="拖动改变大小，双击恢复"
      aria-hidden
      onPointerDown={onPointerDown}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        keepWidth(id, undefined);
      }}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
        <path d="M9 3 3 9M9 6.5 6.5 9" />
      </svg>
    </div>
  );
}
