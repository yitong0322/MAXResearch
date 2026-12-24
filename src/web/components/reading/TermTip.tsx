// Domain-term popover: the plain-language intuition, this paper's role for it, and its mastery.
// Marking it 「已掌握」 hides its first-occurrence micro note in this and every later paper.
import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { MASTERY_LABELS, type MasteryStatus } from '../../../shared/types';
import { findEntry, useKnowledgeStore } from '../../store/knowledgeStore';
import { useWorkspaceStore, type InfoTip } from '../../store/workspaceStore';
import { SegmentedPills } from '../ui/SegmentedPills';
import { errorText, pillButton, tagStyle } from './styles';

const MASTERY_OPTIONS = (['new', 'learning', 'mastered'] as const).map((value: MasteryStatus) => ({ value, label: MASTERY_LABELS[value] }));

export function TermTip({ tip }: { tip: Extract<InfoTip, { kind: 'term' }> }) {
  const entry = useKnowledgeStore((s) => findEntry(s, tip.entryId));
  const workspaceId = useWorkspaceStore((s) => s.snapshot?.workspace.id);
  const [error, setError] = useState<string | null>(null);

  if (!entry || entry.kind === 'math_symbol') {
    return <div style={{ color: 'var(--sk-ink3)', fontSize: 'var(--sk-font-caption)' }}>词典里还没有这个词条。</div>;
  }
  const title = entry.kind === 'domain_term' ? entry.canonicalTerm : entry.lemma;
  const meaning = entry.kind === 'domain_term' ? entry.intuitionZh : entry.contextualMeaningZh;
  const role = entry.kind === 'domain_term' ? entry.paperRoles.find((r) => r.workspaceId === workspaceId)?.roleZh : null;

  const setMastery = async (m: MasteryStatus) => {
    setError(null);
    try {
      await useKnowledgeStore.getState().setMastery(entry.id, m);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={tagStyle(entry.kind === 'domain_term' ? 'teal' : 'yellow')}>{entry.kind === 'domain_term' ? '专业术语' : '语言生词'}</span>
        <span style={{ fontSize: 'var(--sk-font-body)', fontWeight: 'var(--sk-weight-tag)', color: 'var(--sk-ink)' }}>{title}</span>
        {entry.kind === 'domain_term' && entry.aliases.length ? (
          <span style={{ fontSize: 'var(--sk-font-mini)', color: 'var(--sk-ink3)' }}>{entry.aliases.join(' · ')}</span>
        ) : null}
      </div>
      <div style={{ fontSize: 'var(--sk-font-caption)', color: 'var(--sk-ink)', lineHeight: 'var(--sk-line-body)' }}>{meaning || '（还没有解释）'}</div>
      {role ? <div style={{ fontSize: 'var(--sk-font-tag)', color: 'var(--sk-ink2)' }}>在本文里：{role}</div> : null}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <SegmentedPills ariaLabel="掌握程度" size="compact" options={MASTERY_OPTIONS} value={entry.masteryStatus} onChange={(m) => void setMastery(m)} />
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="sk-pressable"
          style={pillButton('blue')}
          onClick={() => {
            const s = useWorkspaceStore.getState();
            s.openDictionaryDrawer({ scope: 'paper', tab: entry.kind, entryId: entry.id });
            s.closeInfoTip(tip.id);
          }}
        >
          <BookOpen size={12} aria-hidden />
          词典
        </button>
      </div>
      {error ? <div style={{ color: 'var(--sk-danger)', fontSize: 'var(--sk-font-tag)' }}>没改成：{error}</div> : null}
    </div>
  );
}
