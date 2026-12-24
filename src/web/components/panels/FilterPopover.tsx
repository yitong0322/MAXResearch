// What of the user's is shown: every kind of mark and every meaning of a colour is on at first, and a press on one hides
// it from every card and the cards that had nothing else; 「没有标记的」 are the cards with none. The same is left in all
// three views.
import { useEffect, useRef, useState } from 'react';
import { Check, Funnel } from 'lucide-react';
import { FILTER_KINDS, type FilterKind } from '../../../shared/outline';
import { HIGHLIGHT_SEMANTICS, HIGHLIGHT_SEMANTIC_COLORS, type HighlightSemantic } from '../../../shared/types';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { POPOVER_TOP } from '../../utils/chromeLayout';
import { usePanelShift } from '../../utils/usePanelShift';
import { MARK_SIGNS } from '../paper/Marks';
import { familyVar } from '../shared/colors';
import { GlassSurface } from '../ui/GlassSurface';
import { GlassPillButton } from './controls';

/** The panel that drops from the button. */
const PANEL_WIDTH = 300;

/** What a highlight says has the colour it is marked in. */
const isSemantic = (k: FilterKind): k is FilterKind & HighlightSemantic => (HIGHLIGHT_SEMANTICS as readonly string[]).includes(k);

const labelOf = (kind: FilterKind) => (kind === 'unmarked' ? '没有标记的' : MARK_SIGNS[kind].label);

export function FilterPopover() {
  const hidden = useWorkspaceStore((s) => s.ui.hidden);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelShift = usePanelShift(rootRef, open, PANEL_WIDTH);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // in the order of the chips, whatever order they were pressed in
  const set = (next: FilterKind[]) => useWorkspaceStore.getState().setHidden(FILTER_KINDS.filter((k) => next.includes(k)));
  const name = hidden.length ? `筛选：不看${hidden.map(labelOf).join('、')}` : '筛选';

  return (
    <div ref={rootRef} style={{ position: 'relative' }}>
      <GlassPillButton iconOnly aria-label={name} title={name} aria-haspopup="dialog" aria-expanded={open} active={hidden.length > 0} onClick={() => setOpen((o) => !o)}>
        <Funnel size={18} />
      </GlassPillButton>

      {open ? (
        <GlassSurface
          solid
          role="dialog"
          aria-label="筛选"
          radius="info"
          style={{
            position: 'absolute',
            right: -panelShift, // right-aligned to the button, moved only to stay inside the line of controls
            top: POPOVER_TOP,
            width: PANEL_WIDTH,
            boxSizing: 'border-box',
            padding: '14px 16px 16px',
            zIndex: 30,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="sk-text-caption" style={{ color: 'var(--sk-ink)', fontWeight: 'var(--sk-weight-tag)' }}>显示</span>
            {hidden.length ? (
              <button type="button" className="mx-text-button sk-text-caption" onClick={() => set([])}>全部显示</button>
            ) : null}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {FILTER_KINDS.map((m) => {
              const on = !hidden.includes(m);
              return (
                <button key={m} type="button" className="mx-chip sk-pressable" aria-pressed={on} onClick={() => set(on ? [...hidden, m] : hidden.filter((x) => x !== m))}>
                  {on ? <Check size={14} aria-hidden /> : null}
                  {isSemantic(m) ? (
                    <span data-dot aria-hidden style={{ width: 8, height: 8, flex: 'none', borderRadius: 'var(--sk-radius-pill)', background: familyVar(HIGHLIGHT_SEMANTIC_COLORS[m], 'solid') }} />
                  ) : null}
                  {labelOf(m)}
                </button>
              );
            })}
          </div>
        </GlassSurface>
      ) : null}
    </div>
  );
}
