// When the same paper is shown another way (more or less text, another view, a row opened), what stays goes from where
// it stood to where it stands now, and what is new comes up in its place. Nothing jumps, so one keeps the thread.
import type { Viewport, XY } from '../../../shared/types';
import { placeOf } from '../../views/follow';
import type { Item, Rect } from '../../views/layout';
import { placeIn } from '../../views/places';
import type { Stage } from '../../views/stage';
import { citeName } from './LineLayer';
import type { Drawn } from './useDrawn';

export interface Step { id: string; /** Where it comes from, seen from where it is now. */ from: XY; /** It was not there itself. */ fresh: boolean }

const onScreen = (r: Rect, v: Viewport): Rect => ({ x: r.x * v.zoom + v.x, y: r.y * v.zoom + v.y, w: r.w * v.zoom, h: r.h * v.zoom });
const seen = (r: Rect, stage: Stage) => r.x < stage.w && r.x + r.w > 0 && r.y < stage.h && r.y + r.h > 0;

/** The way of each piece that is in the window now. Canvas units, as the pieces are inside what the zoom enlarges. */
export function stepsOf(before: Drawn, from: Viewport, after: Drawn, to: Viewport, stage: Stage): Step[] {
  const was = new Map(before.layout.items.map((i) => [i.id, i]));
  return after.layout.items.flatMap((item): Step[] => {
    const now = onScreen(item, to);
    if (!seen(now, stage)) return [];
    const self = was.get(item.id);
    const origin = self ?? standIn(before, item);
    if (!origin) return [{ id: item.id, from: { x: 0, y: 0 }, fresh: true }];
    const then = onScreen(origin, from);
    // what was far outside the window comes in from its edge
    const near = (by: number, size: number) => Math.max(-size / 2, Math.min(size / 2, by));
    return [{ id: item.id, from: { x: near(then.x - now.x, stage.w) / to.zoom, y: near(then.y - now.y, stage.h) / to.zoom }, fresh: !self || !seen(then, stage) }];
  });
}

/** What showed the same place before: the pages of a row, the row of a card. A box is only drawn round what is in it. */
function standIn(before: Drawn, item: Item): Item | null {
  const place = item.kind === 'frame' ? null : placeOf(item);
  return place && placeIn(before.layout, before.outline, place);
}

const linesIn = ({ layout, scene }: Drawn): Map<string, string> =>
  new Map([
    ...(layout.trunk ?? []).map((d): [string, string] => [d, d]),
    ...scene.cites.map(({ cardId, bar, d }): [string, string] => [citeName(cardId), `${bar.y} ${bar.h} ${d}`]),
    ...scene.lines.map(({ id, d }): [string, string] => [id, d]),
  ]);

/** The lines that were not there, or took another way. */
export function otherLines(before: Drawn, after: Drawn): Set<string> {
  const was = linesIn(before);
  return new Set([...linesIn(after)].flatMap(([name, way]) => (was.get(name) === way ? [] : [name])));
}

/** The system is set to move as little as possible. */
export const wantsStill = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** A time of the design in milliseconds; the build writes 350ms as .35s. */
const msOf = (time: string): number => parseFloat(time) * (/\ds$/.test(time.trim()) ? 1000 : 1);

/** Moves the pieces as `steps` say. A line does not bend on the way: one of `lines` comes up where it is now. */
export function slide(root: HTMLElement, steps: Step[], lines: ReadonlySet<string>): void {
  if (typeof root.animate !== 'function' || wantsStill()) return;
  const tokens = getComputedStyle(root);
  const timing = {
    duration: msOf(tokens.getPropertyValue('--sk-duration-in-page')) || 350,
    easing: tokens.getPropertyValue('--sk-ease').trim() || 'ease-out',
  };
  for (const { id, from, fresh } of steps) {
    if (!fresh && !from.x && !from.y) continue;
    const piece = root.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"] > .mx-piece`);
    piece?.animate([{ transform: `translate(${from.x}px, ${from.y}px)`, ...(fresh ? { opacity: 0 } : {}) }, { transform: 'none', ...(fresh ? { opacity: 1 } : {}) }], timing);
  }
  for (const line of root.querySelectorAll<HTMLElement | SVGElement>('.mx-lines [data-line]')) {
    if (lines.has(line.dataset.line!)) line.animate([{ opacity: 0 }, { opacity: 1 }], timing);
  }
}
