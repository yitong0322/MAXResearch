// Minimal micro card: 1–2 sentence black-box explanation of a citation marker or a side concept.
// Citations show the verification badge from the scholarly lookup (never invented: unverified ones say so).
// "+ 读后拓展" queues it silently (knowledgeStore.addReadNext) and closes the card; the viewport does not move.
import { useEffect, useState } from 'react';
import { BadgeCheck, CircleAlert, LayoutPanelLeft, Plus } from 'lucide-react';
import type { MicroExplainResponse } from '../../../shared/api';
import type { PaperAnchor, VerifiedPaper } from '../../../shared/types';
import { api } from '../../api/client';
import { useKnowledgeStore } from '../../store/knowledgeStore';
import { findBox, useWorkspaceStore, type InfoTip } from '../../store/workspaceStore';
import { spawnCitationCard } from '../shared/boxActions';
import { errorText, inputStyle, pillButton, primaryButton, tagStyle } from './styles';

type MicroTip = Extract<InfoTip, { kind: 'citation' | 'concept' }>;

const cache = new Map<string, Promise<MicroExplainResponse>>();
export function resetMicroCache() {
  cache.clear();
}

function explain(workspaceId: string, tip: MicroTip, referenceIndex: number | null): Promise<MicroExplainResponse> {
  const key = tip.kind === 'citation' ? `${workspaceId}|cite|${referenceIndex}` : `${workspaceId}|concept|${tip.text}|${tip.contextText.slice(0, 200)}`;
  let p = cache.get(key);
  if (!p) {
    p =
      tip.kind === 'citation'
        ? api.microExplain(workspaceId, { kind: 'citation', referenceIndex: referenceIndex ?? 0, contextText: tip.contextText.slice(0, 4000) })
        : api.microExplain(workspaceId, { kind: 'concept', text: tip.text.slice(0, 300), contextText: tip.contextText.slice(0, 4000) });
    cache.set(key, p);
    p.catch(() => cache.delete(key));
  }
  return p;
}

export function VerificationBadge({ paper }: { paper: VerifiedPaper }) {
  if (paper.retracted) {
    return (
      <span style={tagStyle('red')} title={paper.correctionNotice ?? undefined}>
        <CircleAlert size={11} aria-hidden />
        已撤稿
      </span>
    );
  }
  return paper.verificationStatus === 'verified' ? (
    <span style={tagStyle('green')} title={paper.matchedBy ? `来源：${paper.matchedBy}` : undefined}>
      <BadgeCheck size={11} aria-hidden />
      已核验
    </span>
  ) : (
    <span style={tagStyle('orange')} title="只来自本文参考文献列表，没有在学术库中找到对应记录">
      <CircleAlert size={11} aria-hidden />
      外部元数据待联网核验
    </span>
  );
}

export function MicroCard({ tip }: { tip: MicroTip }) {
  const workspaceId = useWorkspaceStore((s) => s.snapshot?.workspace.id ?? '');
  const [refIndex, setRefIndex] = useState<number | null>(tip.kind === 'citation' ? (tip.referenceIndexes[0] ?? null) : null);
  const [state, setState] = useState<{ phase: 'loading' } | { phase: 'ready'; res: MicroExplainResponse } | { phase: 'error'; message: string }>({ phase: 'loading' });
  const [reason, setReason] = useState('');
  const [askReason, setAskReason] = useState(false);
  const [queueing, setQueueing] = useState(false);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    setState({ phase: 'loading' });
    explain(workspaceId, tip, refIndex)
      .then((res) => alive && setState({ phase: 'ready', res }))
      .catch((e) => alive && setState({ phase: 'error', message: errorText(e) }));
    return () => {
      alive = false;
    };
    // tip.id identifies the popover; refIndex switches between several references of one marker
  }, [workspaceId, tip.id, refIndex, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const citation = state.phase === 'ready' ? state.res.citation : null;
  const label =
    tip.kind === 'citation' ? (citation?.meta.title?.trim() || `参考文献 [${refIndex}]`) : tip.text.trim();

  const queue = async () => {
    setQueueing(true);
    setQueueError(null);
    const store = useWorkspaceStore.getState();
    const box = findBox(store, tip.boxId ?? '');
    const fold = box?.type === 'fold' ? box : null;
    const anchor: PaperAnchor = {
      workspaceId,
      boxId: tip.boxId,
      paragraphIndex: null,
      sourceParagraphIndex: null,
      pageNumber: (tip.kind === 'concept' ? tip.pageNumber : null) ?? fold?.payload.paragraphs.find((p) => p.text.includes(tip.contextText.slice(0, 40)))?.pageNumber ?? null,
      quote: tip.contextText.slice(0, 280) || null,
    };
    try {
      await useKnowledgeStore.getState().addReadNext({
        kind: tip.kind === 'citation' ? 'paper' : 'concept',
        label,
        reason: reason.trim() || null,
        referenceIndex: tip.kind === 'citation' ? refIndex : null,
        paper: tip.kind === 'citation' ? citation : null,
        conceptText: tip.kind === 'concept' ? tip.text : null,
        anchor,
      });
      store.closeInfoTip(tip.id);
    } catch (e) {
      setQueueError(errorText(e));
      setQueueing(false);
    }
  };

  const toCanvas = () => {
    const from = findBox(useWorkspaceStore.getState(), tip.boxId ?? '');
    if (!from || refIndex == null) return;
    spawnCitationCard(from, refIndex, citation ? { paper: citation, abstract: citation.meta.abstract } : undefined);
    useWorkspaceStore.getState().closeInfoTip(tip.id);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {tip.kind === 'citation' ? (
          tip.referenceIndexes.length > 1 ? (
            tip.referenceIndexes.map((r) => (
              <button
                key={r}
                type="button"
                className="sk-pressable"
                aria-pressed={r === refIndex}
                onClick={() => setRefIndex(r)}
                style={{ ...pillButton(r === refIndex ? 'blue' : 'gray'), height: 22 }}
              >
                [{r}]
              </button>
            ))
          ) : (
            <span style={tagStyle('blue')}>引用 [{refIndex}]</span>
          )
        ) : (
          <span style={tagStyle('purple')}>极简解释</span>
        )}
        {citation ? (
          <VerificationBadge paper={citation} />
        ) : tip.kind === 'citation' && state.phase === 'ready' ? (
          <span style={tagStyle('orange')} title="只来自本文参考文献列表，没有在学术库中找到对应记录">
            <CircleAlert size={11} aria-hidden />
            外部元数据待联网核验
          </span>
        ) : null}
      </div>

      {tip.kind === 'citation' && citation ? (
        <div style={{ fontSize: 'var(--sk-font-tag)', color: 'var(--sk-ink2)', lineHeight: 1.4 }}>
          <span style={{ fontWeight: 'var(--sk-weight-tag)', color: 'var(--sk-ink)' }}>{citation.meta.title || '（参考文献未给出标题）'}</span>
          {citation.meta.year ? ` · ${citation.meta.year}` : ''}
          {citation.meta.venue ? ` · ${citation.meta.venue}` : ''}
        </div>
      ) : tip.kind === 'concept' ? (
        <div style={{ fontSize: 'var(--sk-font-tag)', fontWeight: 'var(--sk-weight-tag)', color: 'var(--sk-ink)' }}>{tip.text}</div>
      ) : null}

      <div aria-live="polite" style={{ fontSize: 'var(--sk-font-caption)', color: 'var(--sk-ink)', lineHeight: 'var(--sk-line-body)' }}>
        {state.phase === 'loading' ? <span className="mx-shimmer" style={{ color: 'var(--sk-ink3)' }}>正在生成极简解释…</span> : null}
        {state.phase === 'ready' ? state.res.text : null}
        {state.phase === 'error' ? (
          <span style={{ color: 'var(--sk-danger)' }}>
            没有生成出来：{state.message}{' '}
            <button type="button" className="sk-pressable" style={{ ...pillButton('red'), height: 22 }} onClick={() => setAttempt((n) => n + 1)}>
              重试
            </button>
          </span>
        ) : null}
      </div>

      {askReason ? (
        <input
          aria-label="拓展原因"
          autoFocus
          value={reason}
          placeholder="一句话写下为什么想读（可不填）"
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void queue();
          }}
          style={{ ...inputStyle, padding: '5px 9px', fontSize: 'var(--sk-font-tag)' }}
        />
      ) : null}
      {queueError ? <div style={{ color: 'var(--sk-danger)', fontSize: 'var(--sk-font-tag)' }}>没加进去：{queueError}</div> : null}

      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button type="button" className="sk-pressable" style={{ ...primaryButton, height: 28 }} disabled={queueing} onClick={() => void queue()}>
          <Plus size={13} aria-hidden />
          读后拓展
        </button>
        {!askReason ? (
          <button type="button" className="sk-pressable" style={pillButton('gray')} onClick={() => setAskReason(true)}>
            写原因
          </button>
        ) : null}
        <span style={{ flex: 1 }} />
        {tip.kind === 'citation' ? (
          <button type="button" className="sk-pressable" style={pillButton('purple')} onClick={toCanvas} title="拉出引用卡，对比本文与 Baseline">
            <LayoutPanelLeft size={12} aria-hidden />
            上画布
          </button>
        ) : null}
      </div>
    </div>
  );
}
