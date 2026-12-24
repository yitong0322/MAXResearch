// Which page of the file the window is on; pressed, it takes a number to go to.
import { useState } from 'react';
import { useSight } from '../../store/sight';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { GlassPillButton } from '../panels/controls';
import { GlassSurface } from '../ui/GlassSurface';
import './viewBar.css';

export function PageCounter() {
  const page = useSight((s) => s.page);
  const source = useWorkspaceStore((s) => s.snapshot?.sources.find((x) => x.id === page?.sourceId));
  const [draft, setDraft] = useState<string | null>(null);
  if (!page || !source?.pageCount) return null;
  const total = source.pageCount;

  if (draft === null) {
    return (
      <div style={{ pointerEvents: 'auto' }}>
        <GlassPillButton
          className="mx-counter"
          aria-label={`第 ${page.page} 页，共 ${total} 页`}
          title={`${source.title}　点一下，输入要去的页`}
          onClick={() => setDraft('')}
          style={{ gap: 5, color: 'var(--sk-ink)' }}
        >
          P.{page.page} <span>/ {total}</span>
        </GlassPillButton>
      </div>
    );
  }
  const go = () => {
    const to = Math.round(Number(draft));
    setDraft(null);
    if (draft.trim() && Number.isFinite(to)) useWorkspaceStore.getState().goTo({ kind: 'page', sourceId: source.id, page: Math.max(1, Math.min(total, to)) });
  };
  return (
    <GlassSurface radius="pill" shadow="pill" style={{ pointerEvents: 'auto' }}>
      <form
        className="mx-counter-form"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        P.
        <input
          autoFocus
          inputMode="numeric"
          aria-label="到第几页"
          placeholder={String(page.page)}
          value={draft}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => e.key === 'Escape' && setDraft(null)}
        />
        / {total}
      </form>
    </GlassSurface>
  );
}
