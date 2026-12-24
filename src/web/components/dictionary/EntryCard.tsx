// One dictionary entry: name, meaning (editable), mastery (未掌握 / 学习中 / 已掌握), vocab ⇄ term reclassification
// and "跳到首次出现". Shared by the paper drawer and the global dictionary view.
import { useEffect, useState } from 'react';
import katex from 'katex';
import { ArrowUpRight, Check, Pencil, X } from 'lucide-react';
import { MASTERY_LABELS } from '../../../shared/types';
import type { DictionaryEntry, DictionaryKind, MasteryStatus, PaperAnchor, PaperDictionaryItem } from '../../../shared/types';
import { SegmentedPills } from '../ui/SegmentedPills';
import { IconButton, PlainButton, Tag, inputStyle } from '../panels/controls';

export const KIND_LABELS: Record<DictionaryKind, string> = {
  language_vocab: '语言生词',
  domain_term: '专业术语',
  math_symbol: '数学符号',
};

export { MASTERY_LABELS };
const MASTERY_FAMILY: Record<MasteryStatus, string> = { new: 'orange', learning: 'blue', mastered: 'green' };

export function entryName(e: DictionaryEntry): string {
  return e.kind === 'language_vocab' ? e.lemma : e.kind === 'domain_term' ? e.canonicalTerm : e.latexSymbol;
}

export function entryMeaning(e: DictionaryEntry): string {
  return e.kind === 'language_vocab' ? e.contextualMeaningZh : e.kind === 'domain_term' ? e.intuitionZh : e.meaningZh;
}

/** The patch that changes an entry's Chinese meaning. */
export function meaningPatch(e: DictionaryEntry, text: string): Partial<DictionaryEntry> {
  if (e.kind === 'language_vocab') return { contextualMeaningZh: text };
  if (e.kind === 'domain_term') return { intuitionZh: text };
  return { meaningZh: text };
}

/** First occurrence: in this paper (link) first, else the entry's own anchor. */
export function firstAnchorOf(item: PaperDictionaryItem): PaperAnchor | null {
  const e = item.entry;
  return item.link?.firstAnchor ?? (e.kind === 'domain_term' ? e.firstAnchor : e.kind === 'math_symbol' ? e.definedAtAnchor : null);
}

export function MathSymbol({ latex }: { latex: string }) {
  const html = katex.renderToString(latex, { throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' });
  return <span className="mx-math" dangerouslySetInnerHTML={{ __html: html }} />;
}

export interface EntryCardProps {
  item: PaperDictionaryItem;
  highlighted?: boolean;
  /** Extra content under the meaning (e.g. examples grouped by paper in the global view). */
  children?: React.ReactNode;
  onSetMastery(mastery: MasteryStatus): void;
  onChangeKind(kind: 'language_vocab' | 'domain_term'): void;
  onSaveMeaning(text: string): void;
  onJump?: (anchor: PaperAnchor) => void;
  busy?: boolean;
}

export function EntryCard({ item, highlighted, children, onSetMastery, onChangeKind, onSaveMeaning, onJump, busy }: EntryCardProps) {
  const e = item.entry;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entryMeaning(e));
  useEffect(() => setDraft(entryMeaning(e)), [e]);
  const anchor = firstAnchorOf(item);

  return (
    <article
      data-entry-id={e.id}
      aria-label={entryName(e)}
      style={{
        padding: 14,
        borderRadius: 'var(--sk-radius-info)',
        background: 'var(--sk-card)',
        boxShadow: highlighted ? '0 0 0 2px var(--sk-blue-solid)' : 'var(--sk-shadow-list)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        transition: 'box-shadow var(--sk-duration-press) var(--sk-ease)',
      }}
    >
      <header style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <span className="sk-text-number" style={{ color: 'var(--sk-ink)', fontSize: 'var(--sk-font-tag)' }}>
          {e.kind === 'math_symbol' ? <MathSymbol latex={e.latexSymbol} /> : entryName(e)}
        </span>
        {e.kind === 'language_vocab' && e.phonetic ? (
          <span className="sk-text-caption" style={{ color: 'var(--sk-ink3)' }}>
            {e.phonetic}
          </span>
        ) : null}
        {e.kind === 'domain_term' && e.aliases.length ? (
          <span className="sk-text-caption" style={{ color: 'var(--sk-ink3)' }}>
            {e.aliases.join(' / ')}
          </span>
        ) : null}
        {e.kind !== 'math_symbol' ? <Tag family={MASTERY_FAMILY[e.masteryStatus]}>{MASTERY_LABELS[e.masteryStatus]}</Tag> : null}
        {item.link?.addedBy === 'user' ? <Tag>手动收录</Tag> : null}
      </header>

      {editing ? (
        <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
          <textarea
            aria-label="编辑释义"
            value={draft}
            onChange={(ev) => setDraft(ev.target.value)}
            rows={3}
            autoFocus
            style={{ ...inputStyle, flex: 1, resize: 'vertical' }}
          />
          <IconButton
            label="保存释义"
            disabled={busy || !draft.trim()}
            onClick={() => {
              onSaveMeaning(draft.trim());
              setEditing(false);
            }}
          >
            <Check size={16} />
          </IconButton>
          <IconButton
            label="取消编辑"
            onClick={() => {
              setDraft(entryMeaning(e));
              setEditing(false);
            }}
          >
            <X size={16} />
          </IconButton>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
          <p className="sk-text-body" style={{ margin: 0, flex: 1, color: 'var(--sk-ink)' }}>
            {entryMeaning(e)}
          </p>
          <IconButton label="编辑释义" onClick={() => setEditing(true)}>
            <Pencil size={14} />
          </IconButton>
        </div>
      )}

      {e.kind === 'math_symbol' && e.dimensionsOrType ? (
        <div className="sk-text-caption" style={{ color: 'var(--sk-ink2)' }}>
          维度 / 类型：<MathSymbol latex={e.dimensionsOrType} />
        </div>
      ) : null}
      {e.kind === 'language_vocab' && e.collocations.length ? (
        <div className="sk-text-caption" style={{ color: 'var(--sk-ink2)' }}>
          搭配：{e.collocations.join('；')}
        </div>
      ) : null}

      {children}

      <footer style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {e.kind !== 'math_symbol' ? (
          <>
            <SegmentedPills<MasteryStatus>
              size="compact"
              ariaLabel={`${entryName(e)} 掌握程度`}
              value={e.masteryStatus}
              onChange={onSetMastery}
              options={(['new', 'learning', 'mastered'] as const).map((m) => ({ value: m, label: MASTERY_LABELS[m] }))}
            />
            <PlainButton
              disabled={busy}
              title={e.kind === 'language_vocab' ? '这其实是一个专业术语' : '这其实只是一个普通生词'}
              onClick={() => onChangeKind(e.kind === 'language_vocab' ? 'domain_term' : 'language_vocab')}
            >
              改为{e.kind === 'language_vocab' ? '专业术语' : '语言生词'}
            </PlainButton>
          </>
        ) : null}
        {anchor && onJump ? (
          <PlainButton onClick={() => onJump(anchor)} title={anchor.quote ?? undefined}>
            <ArrowUpRight size={14} />
            跳到首次出现
          </PlainButton>
        ) : null}
      </footer>
    </article>
  );
}
