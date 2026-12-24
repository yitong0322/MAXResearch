// The window onto a view: where it opens, how it goes to a place, how far it can be moved. Canvas coordinates are those
// of the layout; on screen everything is measured from the top left corner of the canvas area.
import type { PaperView, Viewport } from '../../shared/types';
import type { Rect } from './layout';
import { readWidth } from './readLayout';

/** The canvas area: how much of it is free, and how much a drawer covers at its right. */
export interface Stage { w: number; h: number; cover: number }

export const ZOOM = { min: 0.1, max: 2.5 } as const;
/** Content starts under the row of buttons at the top and ends above the bar at the bottom. */
export const ROOM = { top: 84, bottom: 100, side: 24 } as const;
/** The row of buttons of what is picked, and how far from it. */
export const ACTIONS = { h: 36, gap: 8 } as const;
/** Below this the words of a card cannot be read. */
export const READABLE = 0.55;
/** A tree too large to be seen whole need not be small as well. */
const ROOMY = 0.85;

/** The same window, but for what no one can see. */
export const alike = (a: Viewport, b: Viewport): boolean => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.zoom - b.zoom) < 1e-4;

const between = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** The whole file as wide as the window, as wide as it is read (`fit`) whatever amount of text it shows; boxes too, but not
 * larger than they are; a tree whole while it can be read, its root halfway down. */
export function openingViewport(view: PaperView, bounds: Rect, stage: Stage, fit = readWidth(false)): Viewport {
  const across = stage.w - 2 * ROOM.side;
  const down = stage.h - 2 * ROOM.top;
  const wide = across / Math.max(bounds.w, 1);
  const whole = Math.min(wide, down / Math.max(bounds.h, 1), 1);
  const zoom = view === 'read' ? between(across / fit, 0.5, 1.4) : view === 'nested' ? between(wide, 0.3, 1) : whole >= READABLE ? whole : ROOMY;
  const [w, h] = [bounds.w * zoom, bounds.h * zoom];
  const left = w <= across ? (stage.w - w) / 2 : ROOM.side;
  const top = view === 'tree' ? (stage.h - h) / 2 : ROOM.top;
  return { x: left - bounds.x * zoom, y: top - bounds.y * zoom, zoom };
}

/** The part of the canvas a window shows beside the drawer, and the line under the buttons where its content starts. */
export interface WindowRect extends Rect { line: number }
export const windowOf = (v: Viewport, stage: Stage): WindowRect => ({ x: -v.x / v.zoom, y: -v.y / v.zoom, w: stage.w / v.zoom, h: stage.h / v.zoom, line: (ROOM.top - v.y) / v.zoom });

/** Whether all of a piece can be seen, clear of the buttons. */
export function isInView(r: Rect, v: Viewport, stage: Stage): boolean {
  const [left, top] = [r.x * v.zoom + v.x, r.y * v.zoom + v.y];
  return left >= 0 && left + r.w * v.zoom <= stage.w && top >= ROOM.top - 1 && top + r.h * v.zoom <= stage.h - ROOM.top;
}

/** The window on a place: the file is read from the top of it; elsewhere it is brought into view with what is around it. */
export function viewportOn(view: PaperView, r: Rect, now: Viewport, stage: Stage): Viewport {
  const zoom = Math.max(now.zoom, READABLE);
  if (view === 'read') return { x: now.x, y: ROOM.top - r.y * zoom, zoom };
  if (zoom === now.zoom && isInView(r, now, stage)) return now;
  const [w, h] = [r.w * zoom, r.h * zoom];
  const left = w <= stage.w - 2 * ROOM.side ? (stage.w - w) / 2 : ROOM.side;
  const top = Math.max((stage.h - h) / 2, ROOM.top + ACTIONS.h + ACTIONS.gap);
  return { x: left - r.x * zoom, y: top - r.y * zoom, zoom };
}

/** The window moved no further than it takes to have a piece in view; a larger one is shown from its beginning. */
export function broughtIn(r: Rect, now: Viewport, stage: Stage): Viewport {
  const by = (from: number, size: number, min: number, max: number) => (from < min ? min - from : from + size > max ? Math.max(max - from - size, min - from) : 0);
  const [left, top] = [r.x * now.zoom + now.x, r.y * now.zoom + now.y];
  return {
    x: now.x + by(left, r.w * now.zoom, ROOM.side, stage.w - ROOM.side),
    y: now.y + by(top, r.h * now.zoom, ROOM.top, stage.h - ROOM.bottom),
    zoom: now.zoom,
  };
}

/** The window got another size: what filled its width still does, and the line under the buttons stays there. */
export function resized(view: PaperView, bounds: Rect, now: Viewport, from: Stage, to: Stage, fit?: number): Viewport {
  const zoom = fills(view, bounds, now, from, fit) ? openingViewport(view, bounds, to, fit).zoom : now.zoom;
  const scale = zoom / now.zoom;
  return within({ x: now.x * scale, y: ROOM.top - (ROOM.top - now.y) * scale, zoom }, extentOf(view, bounds, to, zoom), to);
}

/** Whether the window is as wide as the view opens: whoever chose another size keeps it. */
export const fills = (view: PaperView, bounds: Rect, now: Viewport, stage: Stage, fit?: number): boolean =>
  Math.abs(now.zoom - openingViewport(view, bounds, stage, fit).zoom) < 0.001;

/** Where the row of buttons of a piece stands: above it, or else under it; over it when it fills the window. */
export function rowTop({ top, bottom }: { top: number; bottom: number }, height: number): number {
  const [above, under] = [top - ACTIONS.gap - ACTIONS.h, bottom + ACTIONS.gap];
  return above >= ROOM.top ? above : under + ACTIONS.h <= height - ROOM.top ? Math.max(ROOM.top, under) : ROOM.top;
}

export type Extent = [[left: number, top: number], [right: number, bottom: number]];

/** How far the window can be moved: what is not wider than it stays in the middle, a short document at the top. */
export function extentOf(view: PaperView, bounds: Rect, stage: Stage, zoom: number): Extent {
  const win = { w: stage.w / zoom, h: stage.h / zoom };
  const side = ROOM.side / zoom;
  let [left, right] = [bounds.x - side, bounds.x + bounds.w + side];
  if (right - left <= win.w) {
    left = bounds.x + bounds.w / 2 - win.w / 2;
    right = left + win.w;
  }
  let [top, bottom] = [bounds.y - ROOM.top / zoom, bounds.y + bounds.h + ROOM.bottom / zoom];
  if (bottom - top <= win.h) {
    if (view === 'tree') top = bounds.y + bounds.h / 2 - win.h / 2;
    bottom = top + win.h;
  }
  return [[left, top], [right + stage.cover / zoom, bottom]];
}

/** The window moved as little as needed to keep to the extent. */
export function within(v: Viewport, [[left, top], [right, bottom]]: Extent, stage: Stage): Viewport {
  const keep = (at: number, size: number, min: number, max: number) => (max - min <= size ? (min + max - size) / 2 : between(at, min, max - size));
  const x = keep(-v.x / v.zoom, (stage.w + stage.cover) / v.zoom, left, right);
  const y = keep(-v.y / v.zoom, stage.h / v.zoom, top, bottom);
  return { x: -x * v.zoom, y: -y * v.zoom, zoom: v.zoom };
}
