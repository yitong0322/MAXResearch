// What floats along the top of the canvas: which page of the paper one is on, between what the shell puts at either end
// (the button of a hidden documents sidebar; the tools). The three views are in the bottom row (CanvasBottomBar).
import type { ReactNode } from 'react';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { GROUP_GAP } from '../../utils/chromeLayout';
import { PageCounter } from '../paper/PageCounter';

export function TopNavOverlay({ leading, trailing }: { leading?: ReactNode; trailing?: ReactNode }) {
  const loaded = useWorkspaceStore((s) => s.snapshot !== null);
  return (
    // only the pieces take the pointer: the canvas under the empty parts of the row can still be moved
    <div role="toolbar" aria-label="工作台导航" style={{ display: 'flex', alignItems: 'center', gap: GROUP_GAP, flexWrap: 'wrap', pointerEvents: 'none' }}>
      {leading ? <div style={{ pointerEvents: 'auto' }}>{leading}</div> : null}
      {loaded ? <PageCounter /> : null}
      {trailing ? <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8, pointerEvents: 'auto', flexWrap: 'wrap' }}>{trailing}</div> : null}
    </div>
  );
}
