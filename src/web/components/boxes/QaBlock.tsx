// Questions about words of the paper: the words, the question, the answer of the model, and more questions after it.
import { MessageCircleQuestion } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { AskScope } from '../../../shared/ask';
import type { QABox, QAMessage, Quote } from '../../../shared/types';
import { ask, keepQuestion, useAsking } from '../../store/asking';
import { useIsLit } from '../../store/selected';
import { AskAnswerView } from '../shared/AskAnswerView';
import { forkQaBox, giveUp, takeFresh } from '../shared/boxActions';
import { familyVar } from '../shared/colors';
import { MarkdownView } from '../shared/MarkdownView';
import { GrowingText } from './GrowingText';
import { QuoteLine } from './QuoteLine';
import './blocks.css';

/** An answer longer than this shows its beginning, until it is opened. */
const LONG = 260;

export function QaBlock({ box, selected, says }: { box: QABox; selected: boolean; says?: Quote }) {
  const { messages, quote, parentQABoxId, foldSummary, status, errorMessage, draft: kept = '' } = box.payload;
  const lit = useIsLit(box.id);
  const [fresh] = useState(() => takeFresh(box.id));
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? kept;
  const { answer, error } = useAsking(box.id);
  const asking = answer !== null;
  const problem = asking ? null : (error ?? (status === 'error' ? errorMessage || '这条追问出错了' : null));
  const about = quote ? '针对引用内容' : box.page ? `就第 ${box.page.page} 页` : '';

  const send = () => {
    if (!asking) setDraft(null);
    void ask(box, text.trim());
  };
  const leave = () => {
    if (draft !== null && !asking) keepQuestion(box.id, draft);
    setDraft(null);
  };

  const escape = () => {
    (document.activeElement as HTMLElement).blur();
    if (!text.trim() && !messages.length) giveUp(box.id);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };

  return (
    <div className="mx-block" data-box-type="qa" data-box-id={box.id} data-selected={selected} data-lit={lit} style={{ '--mx-lit': familyVar('pink', 'solid') } as CSSProperties}>
      <div className="mx-block-head" style={{ color: familyVar('pink', 'text') }}>
        <MessageCircleQuestion size={13} aria-hidden />
        <span>追问</span>
        {parentQABoxId ? <span className="mx-block-tag" style={{ background: familyVar('pink', 'surface') }}>分支</span> : null}
        {selected && messages.length ? (
          <button type="button" className="mx-block-action nodrag" title="从这里分叉出一条平行的追问" onClick={() => forkQaBox(box)}>
            分叉
          </button>
        ) : null}
      </div>
      {says ? <QuoteLine quote={says} color="pink" /> : null}
      {foldSummary ? <p className="mx-summary">小结：{foldSummary}</p> : null}
      <div className={selected ? 'mx-thread nodrag nopan' : 'mx-thread'} data-readable={selected} aria-live="polite">
        {messages.map((m) => (m.role === 'user' ? <p key={m.id} className="mx-question">{m.content}</p> : <Answer key={m.id}>{said(box, m)}</Answer>))}
        {asking ? (
          <>
            <p className="mx-question">{kept}</p>
            <div className={answer ? 'mx-answer' : 'mx-answer mx-quiet'}>{answer || '思考中…'}</div>
          </>
        ) : null}
      </div>
      {problem ? <div role="alert" className="mx-error">{problem}</div> : null}
      {selected || fresh || text || !messages.length ? (
        <div className="mx-composer nodrag">
          <GrowingText value={asking ? '' : text} placeholder={messages.length ? '继续追问…' : `${about}提个问题吧`} aria-label="追问内容" autoFocus={fresh} disabled={asking} onChange={setDraft} onBlur={leave} onCancel={escape} onKeyDown={onKeyDown} />
          <button type="button" className="mx-send sk-pressable" disabled={asking || !text.trim()} onClick={send}>
            发送
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** An answer; one of 问 AI pinned to the canvas sentence by sentence, with the pages it comes from. */
function said(box: QABox, { content, asked }: QAMessage): ReactNode {
  if (!asked) return <MarkdownView source={content} />;
  const scope: AskScope = { documentIds: [...new Set([box.workspaceId, ...asked.excerpts.map((e) => e.documentId)])], sectionId: null };
  return <AskAnswerView answer={asked} scope={scope} />;
}

function Answer({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => setLong((ref.current?.scrollHeight ?? 0) > LONG + 40), [children]);
  return (
    <>
      <div ref={ref} className="mx-answer" data-cut={long && !open} style={long && !open ? { maxHeight: LONG } : undefined}>{children}</div>
      {long ? (
        <button
          type="button"
          className="mx-more nodrag"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          {open ? '收起' : '展开全文'}
        </button>
      ) : null}
    </>
  );
}
