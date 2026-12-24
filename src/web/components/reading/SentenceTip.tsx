// 档位 A: Chinese assist for one sentence, opened by the sentence's ✦ mark. Uses the stored translation when the
// box already has one, else asks /assist/sentence (domain terms stay in English).
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { findBox, useWorkspaceStore, type InfoTip } from '../../store/workspaceStore';
import { sentencesOf } from '../../../shared/cardText';
import { errorText, pillButton, tagStyle } from './styles';
import { MathText } from './WikiMarkdown';

const cache = new Map<string, Promise<string>>();
export function resetSentenceCache() {
  cache.clear();
}

export function SentenceTip({ tip }: { tip: Extract<InfoTip, { kind: 'sentence' }> }) {
  const box = useWorkspaceStore((s) => findBox(s, tip.boxId, 'fold'));
  const para = box?.payload.paragraphs[tip.paragraphIndex];
  const sentence = para ? sentencesOf(para)[tip.sentenceIndex] : undefined;
  const [state, setState] = useState<{ phase: 'loading' } | { phase: 'ready'; text: string } | { phase: 'error'; message: string }>(
    sentence?.zhAssist ? { phase: 'ready', text: sentence.zhAssist } : { phase: 'loading' },
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!box || !para || !sentence) return;
    if (sentence.zhAssist) {
      setState({ phase: 'ready', text: sentence.zhAssist });
      return;
    }
    let alive = true;
    const key = `${box.id}|${tip.paragraphIndex}|${sentence.en}`;
    let p = cache.get(key);
    if (!p) {
      p = api.sentenceAssist(box.workspaceId, { sentence: sentence.en.slice(0, 4000), contextText: para.text.slice(0, 4000) }).then((r) => r.zhAssist);
      cache.set(key, p);
      p.catch(() => cache.delete(key));
    }
    setState({ phase: 'loading' });
    p.then((text) => alive && setState({ phase: 'ready', text })).catch((e) => alive && setState({ phase: 'error', message: errorText(e) }));
    return () => {
      alive = false;
    };
  }, [box?.id, tip.id, sentence?.en, sentence?.zhAssist, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!sentence) return <div style={{ color: 'var(--sk-ink3)' }}>这一句已经不在卡片里了。</div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={tagStyle('purple')}>✦ 单句助读</span>
      <div style={{ fontSize: 'var(--sk-font-tag)', color: 'var(--sk-ink2)', lineHeight: 1.45 }}>
        <MathText text={sentence.en} />
      </div>
      <div aria-live="polite" style={{ fontSize: 'var(--sk-font-caption)', color: 'var(--sk-ink)', lineHeight: 'var(--sk-line-body)', whiteSpace: 'pre-wrap' }}>
        {state.phase === 'loading' ? <span className="mx-shimmer" style={{ color: 'var(--sk-ink3)' }}>正在助读…</span> : null}
        {state.phase === 'ready' ? <MathText text={state.text} /> : null}
        {state.phase === 'error' ? (
          <span style={{ color: 'var(--sk-danger)' }}>
            没有生成出来：{state.message}{' '}
            <button type="button" className="sk-pressable" style={{ ...pillButton('red'), height: 22 }} onClick={() => setAttempt((n) => n + 1)}>
              重试
            </button>
          </span>
        ) : null}
      </div>
    </div>
  );
}
