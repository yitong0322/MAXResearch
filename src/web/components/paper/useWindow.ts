// The window onto the canvas: it goes along when what is on the canvas changes, flies to the place someone asks for, keeps
// to the content, and is remembered for each view.
import { useReactFlow, useReactFlowStoreApi, type Viewport as FlowViewport } from '@xyflow/react';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { rangesIn } from '../../../shared/cardText';
import type { PaperView, Quote, Viewport } from '../../../shared/types';
import { useSidebarUi } from '../../store/sidebarUi';
import { setSight } from '../../store/sight';
import { useWorkspaceStore, type Place } from '../../store/workspaceStore';
import { follow, placeInSight } from '../../views/follow';
import { withAllIn, type Item, type Rect } from '../../views/layout';
import { isBeforeEyes, placeIn, readingStart, sectionPiece, sightOf, wordsOn } from '../../views/places';
import { alike, broughtIn, extentOf, isInView, READABLE, resized, ROOM, viewportOn, windowOf, within, type Stage, type WindowRect } from '../../views/stage';
import { otherLines, slide, stepsOf, wantsStill } from './slide';
import { comingBack, leave, type Trail } from './trail';
import type { Drawn } from './useDrawn';

const FLIGHT_MS = 460;
const GLIDE_MS = 200;
const over = (duration: number) => (wantsStill() ? undefined : { duration });

/** All one has picked or opened. */
const picks = ({ opened }: Drawn) => JSON.stringify([useWorkspaceStore.getState().ui.selectedBoxIds, useSidebarUi.getState().selectedTreeNodeId, ...opened]);

/** What the user picked last, as long as some of it is in the window. */
function pickedIn({ layout, outline }: Drawn, win: WindowRect): Place | null {
  const sectionId = useSidebarUi.getState().selectedTreeNodeId;
  const picked: Place[] = [
    ...useWorkspaceStore.getState().ui.selectedBoxIds.map((id) => ({ kind: 'box' as const, id })),
    ...(sectionId ? [{ kind: 'section' as const, id: sectionId }] : []),
  ];
  return picked.find((p) => {
    const item = placeIn(layout, outline, p);
    return item && isBeforeEyes(item, win);
  }) ?? null;
}

/** The row or the name that was pressed to open or fold it. */
function pressedIn(before: Drawn, after: Drawn, win: WindowRect): string | null {
  const other = [...before.opened, ...after.opened].filter((id) => before.opened.has(id) !== after.opened.has(id));
  if (other.length !== 1) return null;
  const ids = [`gist:${other[0]}`, `label:${other[0]}`, `heading:${other[0]}`, other[0]];
  return before.layout.items.find((i) => ids.includes(i.id) && isBeforeEyes(i, win))?.id ?? null;
}

/** The section that is picked is let go once the user has read on past it. */
function letGo({ layout, outline }: Drawn, win: WindowRect) {
  const { selectedTreeNodeId: id, setSelectedTreeNodeId } = useSidebarUi.getState();
  const item = id && (placeIn(layout, outline, { kind: 'section', id }) ?? sectionPiece(layout, id));
  if (item && !isBeforeEyes(item, win)) setSelectedTreeNodeId(null);
}

/** What has to be in the window to see a place, and where one starts to read it: the words someone asks for, with what
 * stands above them as far as `room` has both. */
function spotOf(root: HTMLElement | null, { layout, outline, view }: Drawn, place: Place, room: number): { seen: Rect; start: Rect } | null {
  const item = placeIn(layout, outline, place);
  if (!item) return null;
  const start = view === 'read' ? readingStart(layout, item, room) : item;
  const words = place.kind === 'words' && (wordsOn(layout, place.quote) ?? paragraphOf(root, item, place.quote));
  if (!words) return { seen: item, start };
  return { seen: words, start: words.y + words.h - start.y <= room * WORDS_LOW ? start : { ...words, y: words.y - room * WORDS_HIGH } };
}
/** Words one is led to stand no further down the window than this; where the beginning of their page does not fit above
 * them, so far down. */
const WORDS_LOW = 0.8;
const WORDS_HIGH = 0.3;

/** The paragraph with words, where the original is drawn as text. */
function paragraphOf(root: HTMLElement | null, item: Item, quote: Quote): Rect | null {
  const [range] = item.kind === 'text' ? rangesIn(item.card.box, quote) : [];
  const paragraph = range && root?.querySelector<HTMLElement>(`[data-id="${CSS.escape(item.id)}"] [data-paragraph-index="${range.paragraphIndex}"]`);
  return paragraph ? { ...item, y: item.y + paragraph.offsetTop, h: paragraph.offsetHeight } : null;
}

/** Whether something of the user's stands beside what one is reading, or close by: it comes in from there, and what one was
 * reading stays in sight. All else is gone to, figures too. */
const isCloseBy = (item: Item | null, v: Viewport, stage: Stage): boolean => {
  const win = windowOf(v, stage);
  return item?.kind === 'extra' && item.box.type !== 'figure_table' && v.zoom >= READABLE && item.y < win.y + win.h * 1.5 && item.y + item.h > win.line - win.h / 2;
};

/** So much of what was let go somewhere has to be in sight. */
const BEGINNING = 120;

/** What was just put somewhere by hand: the piece with all that went along, and what it was let go on. */
export interface Put { ids: ReadonlySet<string>; on: string | null }

export function useWindow(root: RefObject<HTMLElement | null>, drawn: Drawn | null, stage: Stage, put: RefObject<Put | null>) {
  const flow = useReactFlow();
  const api = useReactFlowStoreApi();
  const goTo = useWorkspaceStore((s) => s.ui.goTo);
  const shown = useRef<{ drawn: Drawn; stage: Stage } | null>(null);
  const opening = useRef<Viewport | null>(null);
  const went = useRef(0);
  const trail = useRef<Trail | null>(null);
  /** The place one is flying to, and the window it will have there; `near`: no further than that takes. */
  const aim = useRef<{ place: Place; to: Viewport; near: boolean } | null>(null);
  /** Where the keys have sent the window. */
  const sent = useRef<{ to: Viewport; until: number } | null>(null);
  const [placed, setPlaced] = useState(false);

  const keepTo = useCallback(
    (d: Drawn, s: Stage, zoom: number) => api.optionsStore.getState().setTranslateExtent(extentOf(d.view, d.layout.bounds, s, zoom)),
    [api],
  );
  const look = useCallback((d: Drawn, s: Stage, v: Viewport) => setSight(sightOf(d.view, d.layout, windowOf(v, s))), []);
  /** For the next time this view is opened. Looking into a document does not change it. */
  const remember = useCallback((view: PaperView, { x, y, zoom }: Viewport) => {
    const store = useWorkspaceStore.getState();
    const saved = store.snapshot?.workspace.views[view].viewport ?? opening.current;
    if (saved && !alike({ x, y, zoom }, saved)) store.saveViewport(view, { x, y, zoom });
  }, []);

  useEffect(() => {
    if (!drawn?.settled) return;
    const { view, layout } = drawn;
    const before = shown.current;
    shown.current = { drawn, stage };
    const now = flow.getViewport();
    const turned = before && before.drawn.look !== drawn.look;
    const byHand = turned ? null : put.current;
    put.current = null;
    const flying = aim.current;
    // whoever turns to something else on the way to a place was as good as there
    const at: Viewport = (turned && flying?.to) || now;
    const win = windowOf(at, stage);
    let next = before && before.stage !== stage ? resized(before.drawn.view, before.drawn.layout.bounds, at, before.stage, stage, before.drawn.layout.fit) : at;
    if (before && before.drawn.view !== view) remember(before.drawn.view, at);

    const still = trail.current && alike(trail.current.viewport, now);
    let way: Pick<Trail, 'place' | 'left'> | null = null;
    if (before?.drawn.scene !== drawn.scene) {
      if (turned) {
        const here = () => placeInSight(before.drawn, at, { stage: before.stage, picked: pickedIn(before.drawn, win) });
        way = leave(trail.current, { drawn: before.drawn, stage: before.stage, viewport: at }, picks(before.drawn), here);
      }
      next = (way && comingBack(way, drawn, stage)) ?? follow(before?.drawn ?? { ...drawn, layout: { items: [], bounds: layout.bounds } }, drawn, next, {
        stage,
        saved: useWorkspaceStore.getState().snapshot?.workspace.views[view].viewport,
        picked: way?.place,
        pin: byHand?.on ?? (before && !turned ? pressedIn(before.drawn, drawn, win) : null),
      });
    }

    let target: Viewport | null = null;
    // what changes on the way there does not end a flight: it is aimed anew
    let asked = turned || byHand ? null : (flying?.place ?? null);
    let near = !!asked && flying!.near;
    if (goTo && goTo.nonce !== went.current) {
      went.current = goTo.nonce;
      asked = goTo;
      near = isCloseBy(placeIn(layout, drawn.outline, goTo), next, stage);
    }
    // what was let go may land where one cannot see it, or behind the buttons at the foot
    const landed = byHand && !asked && layout.items.find((i) => byHand.ids.has(i.id));
    if (landed && !isInView({ ...landed, w: Math.min(landed.w, BEGINNING), h: Math.min(landed.h, BEGINNING) }, next, stage)) {
      asked = { kind: 'box', id: landed.id };
      near = true;
    }
    if (asked) {
      const spot = spotOf(root.current, drawn, asked, (stage.h - 2 * ROOM.top) / next.zoom);
      if (spot && (flying || !isInView(spot.seen, next, stage))) {
        const there = near ? next : viewportOn(view, spot.start, next, stage);
        const { x, y } = broughtIn(spot.seen, there, stage);
        const to = near ? { ...there, x, y } : view === 'read' ? { ...there, x } : there;
        target = within(to, extentOf(view, layout.bounds, stage, to.zoom), stage);
      }
    }
    // A flight only leads through what one has before one's eyes; into another view one is put right there.
    const jump = !before || before.drawn.view !== view;
    if (target && jump) next = target;
    if (way) trail.current = { ...way, viewport: next, picks: picks(drawn) };
    else if (trail.current && still) trail.current = { ...trail.current, viewport: next };

    keepTo(drawn, stage, next.zoom);
    if (flying || !alike(next, now)) void flow.setViewport(next);
    look(drawn, stage, next);
    aim.current = asked && target && !jump ? { place: asked, to: target, near } : null;
    if (target && !jump) {
      sent.current = null;
      keepTo(drawn, stage, target.zoom);
      void flow.setViewport(target, over(FLIGHT_MS));
    }
    if (!before) {
      opening.current = next;
      setPlaced(true);
    } else if (turned || before.drawn.opened !== drawn.opened || before.drawn.outline !== drawn.outline) {
      // what was let go is there already, the rest makes room for it
      const along = byHand && withAllIn(layout.items, byHand.ids);
      const steps = stepsOf(before.drawn, now, drawn, next, stage).map((s) => (along?.has(s.id) ? { ...s, from: { x: 0, y: 0 }, fresh: true } : s));
      const lines = otherLines(before.drawn, drawn);
      // the pieces themselves are drawn before the next frame, after this effect
      requestAnimationFrame(() => root.current && slide(root.current, steps, lines));
    }
  }, [drawn, stage, goTo, flow, root, keepTo, look, remember, put]);

  const onMove = useCallback(
    (event: unknown, v: FlowViewport) => {
      if (!shown.current) return;
      const { drawn: d, stage: s } = shown.current;
      keepTo(d, s, v.zoom);
      look(d, s, v);
      if (!event) return;
      aim.current = null;
      sent.current = null;
      letGo(d, windowOf(v, s));
    },
    [keepTo, look],
  );

  const onMoveEnd = useCallback(
    (event: unknown, v: FlowViewport) => {
      // React Flow tells of it a moment later: meanwhile the window may have gone somewhere else
      if (!shown.current || !alike(v, flow.getViewport())) return;
      const { drawn: d, stage: s } = shown.current;
      if (event || (aim.current && alike(v, aim.current.to))) aim.current = null;
      const inside = within(v, extentOf(d.view, d.layout.bounds, s, v.zoom), s);
      if (!alike(inside, v)) {
        void flow.setViewport(inside, over(GLIDE_MS));
        return;
      }
      remember(d.view, v);
    },
    [flow, remember],
  );

  /** Moves the content by so many pixels of the window, as far as there is something to see. */
  const pan = useCallback(
    (x: number, y: number, duration?: number) => {
      if (!shown.current) return;
      const { drawn: d, stage: s } = shown.current;
      // a key that is pressed on the way somewhere goes on from there
      const going = duration ? (aim.current?.to ?? (sent.current && performance.now() < sent.current.until ? sent.current.to : null)) : null;
      const now = going ?? flow.getViewport();
      const to = within({ x: now.x + x, y: now.y + y, zoom: now.zoom }, extentOf(d.view, d.layout.bounds, s, now.zoom), s);
      if (alike(to, now)) return;
      aim.current = null;
      sent.current = duration ? { to, until: performance.now() + duration } : null;
      void flow.setViewport(to, duration ? over(duration) : undefined);
      letGo(d, windowOf(to, s));
    },
    [flow],
  );

  return { placed, onMove, onMoveEnd, pan };
}
