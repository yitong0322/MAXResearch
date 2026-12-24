// 连线: after it one presses a card or a figure and then another, and they are linked; or one has the model look for links.
import { Route, Sparkles } from 'lucide-react';
import { useRef } from 'react';
import { findLinks, useFindingLinks } from '../../store/findingLinks';
import { useIngestRunning } from '../../store/ingestActivity';
import { canLink, startLinking, stopLinking, useLinking } from '../../store/linking';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { POPOVER_TOP } from '../../utils/chromeLayout';
import { usePanelShift } from '../../utils/usePanelShift';
import { GlassSurface } from '../ui/GlassSurface';
import { GlassPillButton, PlainButton } from './controls';

const PANEL_WIDTH = 240; // the sentence on one line

/** `offline`: the local service, which asks the model, cannot be reached. */
export function LinkingButton({ offline = false }: { offline?: boolean }) {
  const { on, from } = useLinking();
  const enough = useWorkspaceStore(canLink);
  const id = useWorkspaceStore((s) => s.snapshot?.workspace.id ?? '');
  const isImporting = useIngestRunning(id); // links the cards itself once they are written
  const isFinding = useFindingLinks((all) => all[id]?.isRunning ?? false);
  const ref = useRef<HTMLDivElement>(null);
  const open = on && from === null;
  const shift = usePanelShift(ref, open, PANEL_WIDTH);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <GlassPillButton iconOnly aria-label="连线" title="连线（L）" active={on} disabled={!enough} onClick={() => (on ? stopLinking() : startLinking())}>
        <Route size={18} />
      </GlassPillButton>
      {open ? (
        <GlassSurface
          solid
          radius="info"
          style={{
            position: 'absolute', right: -shift, top: POPOVER_TOP, width: PANEL_WIDTH, boxSizing: 'border-box', padding: '12px 16px 16px', zIndex: 30,
            display: 'flex', flexDirection: 'column', gap: 12,
          }}
        >
          <span role="status" className="sk-text-caption" style={{ color: 'var(--sk-ink)' }}>先点一张卡片或图表，再点另一张</span>
          <PlainButton title="AI 读所有的卡片，把有关系的连起来" disabled={offline || isImporting || isFinding} onClick={() => void findLinks()} style={{ justifyContent: 'center' }}>
            <Sparkles size={14} aria-hidden />让 AI 找联系
          </PlainButton>
        </GlassSurface>
      ) : null}
    </div>
  );
}
