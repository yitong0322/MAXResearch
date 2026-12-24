// 问 AI in search (⌘K): what is typed, asked of the AI about the paper or the part 只看 shows; first of what is found
// where it is a question (utils/question.ts), and where it is words to look for that are found nowhere, after saying so.
// Before anything is typed, the questions asked before (问答记录), where there are some.
import { BotMessageSquare, History } from 'lucide-react';
import { askAi, canAsk, openAsk, partOf } from '../../store/askAi';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { isQuestion } from '../../utils/question';

export type AskChoice = { kind: 'ask'; question: string; part: string; first: boolean } | { kind: 'records'; count: number; last: string; first: true };

/** `found`: whether search finds what is typed. */
export function useAskChoice(query: string, found: boolean): AskChoice | null {
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const branchId = useWorkspaceStore((s) => s.ui.branchId);
  if (!snapshot || !canAsk(snapshot)) return null;
  const question = query.trim();
  if (!question) {
    const asked = snapshot.asked ?? [];
    return asked.length ? { kind: 'records', count: asked.length, last: asked.at(-1)!.question, first: true } : null;
  }
  const first = isQuestion(question);
  if (!first && found) return null;
  return { kind: 'ask', question, part: partOf(snapshot, branchId), first };
}

/** Whether the paper that is open has anything to ask about. */
export const useCanAsk = (): boolean => useWorkspaceStore((s) => canAsk(s.snapshot));

export function chooseAsk(choice: AskChoice): void {
  if (choice.kind === 'ask') askAi(choice.question);
  else openAsk();
}

/** One option of the list of search, as a hit is. */
export function AskOption({ choice, index, active, onHover, onChoose }: { choice: AskChoice; index: number; active: boolean; onHover: () => void; onChoose: () => void }) {
  const Icon = choice.kind === 'ask' ? BotMessageSquare : History;
  return (
    <li
      id={`mx-hit-${index}`}
      data-index={index}
      role="option"
      aria-selected={active}
      onMouseEnter={onHover}
      onClick={onChoose}
      style={{ padding: '10px 12px', borderRadius: 'var(--sk-radius-input)', cursor: 'pointer', background: active ? 'var(--sk-blue-surface)' : 'transparent' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
        <Icon size={16} color="var(--sk-blue-text)" aria-hidden style={{ flex: 'none' }} />
        <span className="sk-text-tag" style={{ color: 'var(--sk-ink)' }}>
          {choice.kind === 'ask' ? '问 AI' : '问答记录'}
        </span>
        {/* the name of a section may be cut short: it is the reader's, and whole on hover */}
        <span
          className="sk-text-mini"
          title={choice.kind === 'ask' ? choice.part : undefined}
          style={{ padding: '1px 6px', borderRadius: 'var(--sk-radius-pill)', background: 'var(--sk-fill)', color: 'var(--sk-ink2)', flex: 'none', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          {choice.kind === 'ask' ? choice.part : `${choice.count} 个问题`}
        </span>
      </div>
      <div className="sk-text-caption" style={{ color: 'var(--sk-ink2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {choice.kind === 'ask' ? choice.question : `上一个：${choice.last}`}
      </div>
    </li>
  );
}
