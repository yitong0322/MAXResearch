// The single InfoTip popover: renders ui.infoTip — Minimal micro card (citation / concept), domain-term
// tip, or sentence assist — next to its viewport anchor. Opening another one replaces it (store rule); Escape, a
// click outside, or the × closes it. Mount once, anywhere (it positions itself with position: fixed).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useWorkspaceStore, type AnchorRect } from '../../store/workspaceStore';
import { GlassSurface } from '../ui/GlassSurface';
import { MicroCard } from './MicroCard';
import { SentenceTip } from './SentenceTip';
import { TermTip } from './TermTip';
import './reading.css';

const TIP_WIDTH = 320;
const MARGIN = 8;

function placement(anchor: AnchorRect, height: number) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = Math.max(MARGIN, Math.min(anchor.x + anchor.w / 2 - TIP_WIDTH / 2, vw - TIP_WIDTH - MARGIN));
  const below = anchor.y + anchor.h + 8;
  const above = anchor.y - 8 - height;
  const top = below + height > vh - MARGIN && above > MARGIN ? above : Math.min(below, Math.max(MARGIN, vh - height - MARGIN));
  return { left, top };
}

export function InfoTipLayer() {
  const tip = useWorkspaceStore((s) => s.ui.infoTip);
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(160);

  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight;
    if (h && Math.abs(h - height) > 4) setHeight(h);
  });

  useEffect(() => {
    if (!tip) return;
    const id = tip.id;
    // before a dialog under it hears of it: that closes only with the next one
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      useWorkspaceStore.getState().closeInfoTip(id);
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || ref.current?.contains(t)) return;
      if (t.closest?.('[data-infotip-trigger], .mx-actions-at')) return;
      useWorkspaceStore.getState().closeInfoTip(id);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown);
    };
  }, [tip]);

  if (!tip) return null;
  const { left, top } = placement(tip.anchor, height);
  const label = tip.kind === 'citation' ? '引用微卡' : tip.kind === 'concept' ? '极简解释' : tip.kind === 'term' ? '术语微注' : '单句助读';

  return (
    <div ref={ref} key={tip.id} style={{ position: 'fixed', left, top, width: TIP_WIDTH, zIndex: 60 }}>
    <GlassSurface
      solid
      role="dialog"
      aria-label={label}
      data-infotip={tip.kind}
      radius="info"
      shadow="pill"
      className="mx-pop-in"
      style={{ position: 'relative', boxSizing: 'border-box', padding: '12px 14px', color: 'var(--sk-ink)', fontFamily: 'var(--sk-font-family)' }}
    >
      <button
        type="button"
        aria-label="关闭"
        className="sk-pressable"
        onClick={() => useWorkspaceStore.getState().closeInfoTip(tip.id)}
        style={{
          position: 'absolute',
          top: 8,
          right: 8,
          width: 22,
          height: 22,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 0,
          border: 'none',
          borderRadius: 'var(--sk-radius-pill)',
          background: 'transparent',
          color: 'var(--sk-ink3)',
          cursor: 'pointer',
        }}
      >
        <X size={13} aria-hidden />
      </button>
      <div style={{ paddingRight: 18 }}>
        {tip.kind === 'citation' || tip.kind === 'concept' ? <MicroCard tip={tip} /> : null}
        {tip.kind === 'term' ? <TermTip tip={tip} /> : null}
        {tip.kind === 'sentence' ? <SentenceTip tip={tip} /> : null}
      </div>
    </GlassSurface>
    </div>
  );
}
