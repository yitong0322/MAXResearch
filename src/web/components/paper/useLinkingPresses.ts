// While one links, a press on a card or a figure is for that alone: it neither picks nor carries nor opens it, whatever of
// it is pressed. One presses one and then the other, or pulls from the one to the other.
import { useMemo, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { useLinking } from '../../store/linking';
import { linkEnd } from '../../views/links';
import { pressCard } from '../shared/linkActions';
import { freeKeys } from './useCanvasKeys';
import { swallowClick } from './useCarrying';
import type { Drawn } from './useDrawn';

/** The card or figure one means there; null beside them. */
export function endUnder(drawn: Drawn | null, target: EventTarget | null): string | null {
  const id = target instanceof Element ? target.closest<HTMLElement>('.react-flow__node')?.dataset.id : undefined;
  const item = id && drawn?.layout.items.find((i) => i.id === id);
  return item ? linkEnd(drawn!.view, item) : null;
}

export function useLinkingPresses(now: RefObject<Drawn | null>) {
  /** What this press began on, and whether it is the first of the two since then. */
  const press = useRef<{ on: string; begins: boolean } | null>(null);
  return useMemo(() => {
    const linkingOn = (e: MouseEvent) => (useLinking.getState().on ? endUnder(now.current, e.target) : null);
    return {
      onPointerDownCapture(e: PointerEvent) {
        press.current = null;
        const end = linkingOn(e);
        if (!end) return;
        e.stopPropagation();
        if (e.button !== 0 || e.ctrlKey) return;
        press.current = { on: end, begins: useLinking.getState().from === null };
        if (press.current.begins) pressCard(end);
      },
      onPointerUpCapture(e: PointerEvent) {
        const began = press.current;
        press.current = null;
        if (!began) return;
        swallowClick();
        const end = linkingOn(e);
        if (!end || (began.begins && began.on === end)) return;
        freeKeys();
        pressCard(end);
      },
      onDoubleClickCapture(e: MouseEvent) {
        if (linkingOn(e)) e.stopPropagation();
      },
    };
  }, [now]);
}
