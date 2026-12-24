// When what is on the canvas changes, the window goes along, so that what one was reading stays before one's eyes: with
// more or less text at the same height on screen, in another view wherever that view has it.
import type { Outline } from '../../shared/outline';
import type { PaperView, TextLevel, Viewport } from '../../shared/types';
import type { Place } from '../store/workspaceStore';
import type { Item, ViewLayout } from './layout';
import { isBeforeEyes, placeIn, readingStart, sectionOf, sightOf, topPiece } from './places';
import { extentOf, fills, openingViewport, ROOM, viewportOn, windowOf, within, type Stage } from './stage';

export interface Shown { view: PaperView; level: TextLevel; outline: Outline; layout: ViewLayout }

export interface FollowOptions {
  stage: Stage;
  /** Where the window was when the view to come was left. */
  saved?: Viewport | null;
  /** The place one is on, when that is known better than by looking: what one has picked, or was reading before. */
  picked?: Place | null;
  /** The piece that must not move on screen, such as the row that was pressed. */
  pin?: string | null;
}

export function follow(before: Shown, after: Shown, now: Viewport, options: FollowOptions): Viewport {
  const { stage } = options;
  const fit = (v: Viewport) => within(v, extentOf(after.view, after.layout.bounds, stage, v.zoom), stage);
  const start = options.saved ?? openingViewport(after.view, after.layout.bounds, stage, after.layout.fit);
  if (!before.layout.items.length) return fit(start);
  if (before.view !== after.view) {
    const there = showing(after, placeInSight(before, now, options), stage, start.zoom);
    return fit(there ? viewportOn(after.view, there, start, stage) : start);
  }

  const { picked } = options;
  const known = picked ? placeIn(before.layout, before.outline, picked) : null;
  const place = known && isBeforeEyes(known, windowOf(now, stage)) ? picked! : null;
  const anchor = before.layout.items.find((i) => i.id === options.pin) ?? (place ? known : topPiece(before.layout, (ROOM.top - now.y) / now.zoom));
  // a window as wide as the view stays so when the view gets wider or narrower, as with the Chinese beside the pages
  const wider = before.layout.fit !== after.layout.fit && fills(before.view, before.layout.bounds, now, stage, before.layout.fit);
  const zoom = wider ? openingViewport(after.view, after.layout.bounds, stage, after.layout.fit).zoom : now.zoom;
  if (!anchor) return fit({ ...now, zoom });
  const same = after.layout.items.find((i) => i.id === anchor.id);
  // it stays at the same place on screen
  if (same) return fit({ x: now.x + anchor.x * now.zoom - same.x * zoom, y: now.y + anchor.y * now.zoom - same.y * zoom, zoom });
  const there = showing(after, place ?? placeOf(anchor), stage, zoom) ?? nextLeft(anchor, before.layout, after.layout);
  return fit(there ? { x: now.x, y: Math.max(ROOM.top, anchor.y * now.zoom + now.y) - there.y * zoom, zoom } : { ...now, zoom });
}

const showing = ({ view, layout, outline }: Shown, place: Place | null, stage: Stage, zoom: number) => {
  const item = place && placeIn(layout, outline, place);
  return item && (view === 'read' ? readingStart(layout, item, (stage.h - 2 * ROOM.top) / zoom) : item);
};

/** The place the window is on. */
export function placeInSight({ view, layout }: Shown, now: Viewport, { stage, picked }: Pick<FollowOptions, 'stage' | 'picked'>): Place | null {
  if (picked) return picked;
  const { page, sectionId } = sightOf(view, layout, windowOf(now, stage));
  return page ? { kind: 'page', ...page } : sectionId ? { kind: 'section', id: sectionId } : null;
}

export function placeOf(item: Item): Place | null {
  if (item.kind === 'page') return { kind: 'page', sourceId: item.sourceId, page: item.page };
  if (item.kind === 'card' || item.kind === 'text') return { kind: 'box', id: item.card.box.id };
  // the Chinese of a page is where its page is
  if (item.kind === 'zh') {
    const { sourceId } = item.card.box.payload;
    return item.page !== null && sourceId ? { kind: 'page', sourceId, page: item.page } : { kind: 'box', id: item.card.box.id };
  }
  if (item.kind === 'extra') return { kind: 'box', id: item.box.id };
  const id = sectionOf(item);
  return id ? { kind: 'section', id } : null;
}

/** The first piece after `gone`, or else before it, that is still there. */
function nextLeft(gone: Item, before: ViewLayout, after: ViewLayout): Item | null {
  const left = new Map(after.items.map((i) => [i.id, i]));
  const order = before.items.filter((i) => i.kind !== 'frame').sort((a, b) => a.y - b.y || a.x - b.x);
  const from = order.findIndex((i) => i.id === gone.id);
  const found = [...order.slice(from + 1), ...order.slice(0, from).reverse()].find((i) => left.has(i.id));
  return found ? left.get(found.id)! : null;
}
