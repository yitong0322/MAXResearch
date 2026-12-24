// What floats along the bottom of the canvas: the read-next list at the left, the three views and how
// much text they show in the middle, and 双语对照 at the right. While the backend cannot be reached, the left slot says that
// nothing is saved instead. Shown while a document is open. All of it is opaque: under it are pages.
//
// The two sides share what the bar leaves, so the bar stays in the middle of the canvas area (layout). The
// offline note wraps inside its side; where that side is too narrow for it, the note is on a line of its own above
// the bar. The right side never gives up room its button needs.
import type { CSSProperties } from 'react';
import { Languages } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { GROUP_GAP } from '../../utils/chromeLayout';
import { useElementWidth } from '../../utils/canvasAreaLayout';
import { ViewBar } from '../paper/ViewBar';
import { GlassPillButton, Notice } from './controls';
import { ReadNextBar } from './ReadNextBar';

/** A side of the row: an equal share of what the bar leaves, so the bar is in the middle. The left side's note wraps
 * inside it; the right side never gets narrower than its button. */
const side = (justifyContent: 'flex-start' | 'flex-end'): CSSProperties => ({
  flex: '1 1 0px',
  minWidth: justifyContent === 'flex-start' ? 0 : 'max-content',
  display: 'flex',
  alignItems: 'flex-end',
  justifyContent,
});

/** The least the note needs beside the bar (a little over two lines of it); with less it goes above it. */
const NOTE_BESIDE_MIN = 240;

export interface CanvasBottomBarProps {
  /** Why nothing is being saved (the backend cannot be reached), or null. */
  offline: string | null;
}

export function CanvasBottomBar({ offline }: CanvasBottomBarProps) {
  const bilingual = useWorkspaceStore((s) => s.snapshot?.workspace.bilingualGlobal ?? false);
  const [lineRef, lineWidth] = useElementWidth<HTMLDivElement>();
  const [barRef, barWidth] = useElementWidth<HTMLDivElement>();
  const note = offline ? <OfflineNote cause={offline} /> : null;
  /** What the bar leaves at either side of it. */
  const beside = lineWidth > 0 ? (lineWidth - barWidth) / 2 - GROUP_GAP : Infinity;
  const noteAbove = note !== null && beside < NOTE_BESIDE_MIN;
  return (
    // only the pieces take the pointer: the canvas under the empty parts of the row can still be dragged
    // the note above is a second line of the row: GROUP_GAP between them, as between any two lines of it
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: GROUP_GAP, pointerEvents: 'none' }}>
      {noteAbove ? note : null}
      {/* on the bottom line: a note two lines high makes the row higher, never moves the bar up */}
      <div
        data-testid="bottom-line"
        ref={lineRef}
        style={{ alignSelf: 'stretch', display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: GROUP_GAP, pointerEvents: 'none' }}
      >
        <div style={side('flex-start')}>{note ? (noteAbove ? null : note) : <ReadNextBar room={beside} />}</div>
        <div data-testid="view-bar" ref={barRef} style={{ flex: 'none', pointerEvents: 'auto' }}>
          <ViewBar />
        </div>
        <div style={side('flex-end')}>
          <div style={{ pointerEvents: 'auto' }}>
            <GlassPillButton
              solid
              active={bilingual}
              title="双语对照：通读时每一页旁边逐句写出这一页的中文，点开的原文也中英对照"
              onClick={() => useWorkspaceStore.getState().setBilingualGlobal(!bilingual)}
            >
              <Languages size={16} />
              双语对照
            </GlassPillButton>
          </div>
        </div>
      </div>
    </div>
  );
}

/** In place of the read-next list while the backend cannot be reached: the canvas on screen is not being saved. */
function OfflineNote({ cause }: { cause: string }) {
  return (
    <div style={{ maxWidth: 420, minWidth: 0, pointerEvents: 'auto' }}>
      <Notice tone="warning">连不上本地服务，当前画布不会保存：{cause}</Notice>
    </div>
  );
}
