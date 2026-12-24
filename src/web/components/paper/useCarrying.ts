// Carrying a piece along with the pointer, to put it somewhere else in the paper: from a press on it until it is let
// go. Where it would go shows meanwhile (CarryLayer), and near an edge of the canvas the window goes on. Escape puts it
// back.
import { useReactFlow } from '@xyflow/react';
import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { create } from 'zustand';
import type { XY } from '../../../shared/types';
import { idOf, type Item } from '../../views/layout';
import { canCarry, landingAt, type Landing } from '../../views/spots';
import { ROOM } from '../../views/stage';
import { goesThere } from '../shared/frameworkActions';
import type { Drawn } from './useDrawn';

interface Carried {
  item: Item | null;
  /** The pointer, seen from the corner of the canvas. */
  at: XY;
  landing: Landing | null;
}
const NOTHING: Carried = { item: null, at: { x: 0, y: 0 }, landing: null };
export const useCarried = create<Carried>()(() => NOTHING);
export const carryNothing = () => useCarried.setState(NOTHING);

/** A press that moves less than this is a click. */
const SLACK = 5;
/** So near to an edge the window goes on, at most so many pixels in a frame. */
const EDGE = { top: ROOM.top, bottom: 72, side: 40 };
const FASTEST = 18;

type Edges = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

/** How far the content moves in a frame while the pointer is at a place. What was taken near an edge only sets off once
 * it is nearer. */
export function glideOf(at: XY, box: Edges, from: XY): XY {
  const pull = (far: number, atFirst: number, edge: number) => {
    const reach = Math.min(edge, Math.max(atFirst, 1));
    return far < reach ? Math.min(1, (reach - far) / reach) * FASTEST : 0;
  };
  const left = pull(at.x - box.left, from.x - box.left, EDGE.side);
  const right = pull(box.right - at.x, box.right - from.x, EDGE.side);
  const top = pull(at.y - box.top, from.y - box.top, EDGE.top);
  const bottom = pull(box.bottom - at.y, box.bottom - from.y, EDGE.bottom);
  return { x: left - right, y: top - bottom };
}

/** The browser still sends a click for the press that carried something, or selected some words. */
export function swallowClick() {
  const swallow = (e: MouseEvent) => {
    e.stopImmediatePropagation();
    e.preventDefault();
  };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }));
}

/** What has a use of its own for the pointer. */
const BUSY = '.nodrag, input, textarea, select';

export function useCarrying(
  root: RefObject<HTMLElement | null>,
  now: RefObject<Drawn | null>,
  view: Drawn['view'] | undefined,
  pan: (x: number, y: number) => void,
  onPut: (item: Item, landing: Landing) => void,
): (e: ReactPointerEvent<HTMLElement>) => void {
  const flow = useReactFlow();
  const end = useRef<(() => void) | null>(null);
  // another view, or another document: what one had in hand is let go
  useEffect(() => () => end.current?.(), [view]);

  return useCallback(
    (press) => {
      const target = press.target as HTMLElement;
      const id = target.closest<HTMLElement>('.react-flow__node')?.dataset.id;
      const pressed = now.current?.layout.items.find((i) => i.id === id);
      if (press.button !== 0 || !press.isPrimary || press.ctrlKey || !pressed || !canCarry(now.current!.view, pressed) || target.closest(BUSY)) return;
      end.current?.();

      const from = { x: press.clientX, y: press.clientY };
      let at = from;
      let phase: 'pressed' | 'carrying' | 'put back' = 'pressed';
      let frame = 0;

      const track = () => {
        const drawn = now.current;
        const item = drawn?.layout.items.find((i) => i.id === id);
        if (!drawn || !item) return putBack();
        const box = root.current!.getBoundingClientRect();
        const outside = box.width > 0 && (at.x < box.left || at.x > box.right || at.y < box.top || at.y > box.bottom);
        const landing = outside ? null : landingAt(drawn, item, flow.screenToFlowPosition(at));
        useCarried.setState({ item, at: { x: at.x - box.left, y: at.y - box.top }, landing: landing && goesThere(idOf(item)!, landing.target) ? landing : null });
      };
      let seen = flow.getViewport();
      const glide = () => {
        const box = root.current!.getBoundingClientRect();
        const { x, y } = box.width > 0 ? glideOf(at, box, from) : { x: 0, y: 0 };
        if (x || y) pan(x, y);
        const v = flow.getViewport(); // two fingers can move it as well
        if (v.x !== seen.x || v.y !== seen.y || v.zoom !== seen.zoom) track();
        seen = v;
        if (phase === 'carrying') frame = requestAnimationFrame(glide);
      };

      const putBack = () => {
        if (phase === 'carrying') phase = 'put back';
        cancelAnimationFrame(frame);
        carryNothing();
      };
      const stop = () => {
        putBack();
        end.current = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', stop);
        window.removeEventListener('keydown', onKey, { capture: true });
      };
      const onMove = (e: PointerEvent) => {
        if (!(e.buttons & 1)) return stop(); // let go where no one could tell us
        at = { x: e.clientX, y: e.clientY };
        if (phase === 'pressed' && Math.hypot(at.x - from.x, at.y - from.y) >= SLACK) {
          phase = 'carrying';
          frame = requestAnimationFrame(glide);
        }
        if (phase === 'carrying') track();
      };
      const onUp = () => {
        const { item, landing } = useCarried.getState();
        const carried = phase === 'carrying';
        if (phase !== 'pressed') swallowClick();
        stop();
        if (carried && item && landing) onPut(item, landing);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || phase !== 'carrying') return;
        e.stopImmediatePropagation();
        e.preventDefault();
        putBack();
      };
      end.current = stop;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', stop);
      window.addEventListener('keydown', onKey, { capture: true });
    },
    [flow, now, onPut, pan, root],
  );
}
