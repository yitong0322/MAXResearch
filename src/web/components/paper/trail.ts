// Looking at the paper another way and coming back: in another view, with less text, only a part of it. As long as one
// neither moves nor picks anything meanwhile one has not gone anywhere, and comes back to exactly where one was.
import type { Viewport } from '../../../shared/types';
import type { Place } from '../../store/workspaceStore';
import { alike, type Stage } from '../../views/stage';
import type { Drawn } from './useDrawn';

/** What was shown, and its window, as one left them. */
interface Left { drawn: Drawn; stage: Stage; viewport: Viewport }

export interface Trail {
  /** Where one went last by one's own doing. */
  place: Place | null;
  /** The other ways one has looked at it since. */
  left: Left[];
  /** The window one was given on arriving here, and what was picked and opened then. */
  viewport: Viewport;
  picks: string;
}

/** Something is left; `here` says which place one is on, if one has gone somewhere since the last time. */
export function leave(trail: Trail | null, from: Left, picks: string, here: () => Place | null): Pick<Trail, 'place' | 'left'> {
  const still = trail && trail.picks === picks && alike(trail.viewport, from.viewport) ? trail : null;
  return { place: still ? still.place : here(), left: [...(still?.left ?? []).filter((l) => l.drawn.look !== from.drawn.look), from] };
}

/** The window one had, as long as the same is shown as then. */
export function comingBack({ left }: Pick<Trail, 'left'>, to: Drawn, stage: Stage): Viewport | null {
  const same = ({ drawn: d, stage: s }: Left) =>
    d.look === to.look && d.outline === to.outline && d.opened.size === to.opened.size && [...d.opened].every((id) => to.opened.has(id))
    && s.w === stage.w && s.h === stage.h && s.cover === stage.cover;
  return left.find(same)?.viewport ?? null;
}
