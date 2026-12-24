// What the user marked and wrote stays where the rest is folded: in a line each under a sentence, a card or a figure, as
// small signs on a line of contents.
import { BookOpen, Highlighter, Image, MessageCircleQuestion, PencilLine, Route, Sparkles, TriangleAlert, Underline, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { isLost, isOnPage, isWritten, saidIn } from '../../../shared/cardText';
import { MARKS, marksOf, type Mark, type OutlineCard } from '../../../shared/outline';
import { HIGHLIGHT_SEMANTIC_COLORS, type ColorFamily, type ExtraBox, type HighlightBox, type HighlightSemantic, type MarkStyle, type Quote } from '../../../shared/types';
import { goToWords } from '../../store/uncover';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { QuoteWords } from '../boxes/QuoteLine';
import { WikiMarkdown } from '../reading/WikiMarkdown';
import { familyVar, highlighted, SEMANTIC_LABELS, underlined } from '../shared/colors';
import { MarkdownView } from '../shared/MarkdownView';
import { pickMark } from './PageMarks';
import { firstLine, nameOfBlock } from './words';

interface Sign { label: string; icon: LucideIcon; color: ColorFamily }
const marked = (semantic: HighlightSemantic): Sign => ({ label: SEMANTIC_LABELS[semantic], icon: Highlighter, color: HIGHLIGHT_SEMANTIC_COLORS[semantic] });

export const MARK_SIGNS: Record<Mark, Sign> = {
  claim: marked('claim'),
  method: marked('method'),
  evidence: marked('evidence'),
  critique: marked('critique'),
  highlight: { label: '高亮', icon: Highlighter, color: 'pink' },
  underline: { label: '下划线', icon: Underline, color: 'blue' },
  annotation: { label: '批注', icon: PencilLine, color: 'orange' },
  note: { label: '笔记', icon: PencilLine, color: 'yellow' },
  qa: { label: '追问', icon: MessageCircleQuestion, color: 'pink' },
  interactive: { label: '互动演示', icon: Sparkles, color: 'purple' },
  citation: { label: '文献', icon: BookOpen, color: 'teal' },
  figure: { label: '图表', icon: Image, color: 'green' },
  unproven: { label: '仅作者假设', icon: TriangleAlert, color: 'orange' },
};

/** `mark`: what marks the words; `lost`: they are no longer in what the card says. */
interface Line { key: string; icon?: LucideIcon; color?: ColorFamily; body: ReactNode; words?: Quote; mark?: string; lost?: boolean }

/** Marked words in their colour, highlighted or with a line under them. */
const inColour = (id: string, words: Quote, color: ColorFamily, style: MarkStyle = 'highlight'): Line => ({
  key: `${id} words`, words, mark: id, body: <span className="mx-marked" style={style === 'underline' ? underlined(color) : highlighted(color)}>{isOnPage(words) && words.region ? '框出的一块' : <QuoteWords quote={words} />}</span>,
});

function linesOf(box: ExtraBox | HighlightBox): Line[] {
  switch (box.type) {
    case 'highlight':
      return [inColour(box.id, box.payload.quote, box.payload.color, box.payload.style)];
    case 'note': {
      const { quote, colorTheme: color, markdownContent } = box.payload;
      const text = firstLine(markdownContent) || (quote ? '空白批注' : '空白笔记');
      return [...(quote ? [inColour(box.id, quote, color)] : []), { key: box.id, icon: PencilLine, color, body: <WikiMarkdown inline source={text} /> }];
    }
    case 'qa': {
      const { messages } = box.payload;
      const asked = messages.find((m) => m.role === 'user')?.content;
      const answer = messages.find((m) => m.role === 'assistant')?.content;
      return [{
        key: box.id, ...MARK_SIGNS.qa,
        body: <><strong>{asked ?? '还没提问'}</strong>{answer ? <MarkdownView inline className="mx-mark-answer" source={firstLine(answer)} /> : null}</>,
      }];
    }
    case 'figure_table':
      return []; // it is there as a picture
    default:
      return [{ key: box.id, ...MARK_SIGNS[box.type], body: nameOfBlock(box) }];
  }
}

/** Each of them in a line. Marked words lead to where they stand. */
export function MarkLines({ of }: { of: Array<ExtraBox | HighlightBox> }) {
  useWorkspaceStore((s) => s.snapshot?.boxes); // what the cards say now
  const lines = of.flatMap((box) => linesOf(box).map((line) => (box.type === 'highlight' ? { ...line, lost: isLostIn(box) } : line)));
  if (!lines.length) return null;
  return (
    <ul className="mx-marks" aria-label="我的标记">
      {lines.map(({ key, icon: Icon, color, body, words, mark, lost }) => (
        <li key={key} data-mark-line={mark} data-lost={lost || undefined} title={lost ? '卡片改过，这几个字已不在卡片里' : undefined}>
          {Icon ? <Icon size={13} aria-hidden style={{ color: familyVar(color!, 'text') }} /> : null}
          {words ? (
            <button
              type="button"
              className="mx-mark-link nodrag"
              onClick={(e) => {
                e.stopPropagation();
                // the words of what a card says are right there: their mark is picked, to change it
                if (isWritten(words) && mark) pickMark(mark);
                else goToWords(words);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <span className="mx-mark-words">{body}</span>
              {isOnPage(words) ? <span className="mx-mark-page">P.{words.page}</span> : null}
            </button>
          ) : (
            <span className="mx-mark-words" style={color !== 'gray' ? { color: familyVar(color!, 'text') } : undefined}>{body}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Whether marked words of what a card says are no longer in it. */
function isLostIn({ payload: { quote } }: HighlightBox): boolean {
  if (!isWritten(quote)) return false;
  const card = findBox(useWorkspaceStore.getState(), quote.boxId);
  return card?.type === 'fold' && isLost(card.payload.levels, quote);
}

/** What is marked with a card, apart: in the caption of one of its figures (by its id), or in the words of the paper. */
export function markedWith(card: OutlineCard, figureId: string | null): HighlightBox[] {
  const inCaption = ({ payload: { quote } }: HighlightBox): string | null => {
    const box = isOnPage(quote) ? saidIn([card.box, ...card.extras], quote) : card.extras.find((e) => e.id === quote.boxId);
    return box?.type === 'figure_table' ? box.id : null;
  };
  return card.highlights.filter((h) => inCaption(h) === figureId);
}

/** A sign for each kind of thing the cards have; `far`: and for a link from one of them to a card of another stage. */
export function MarkSigns({ cards, far = false }: { cards: OutlineCard[]; far?: boolean }) {
  const has = cards.map(marksOf);
  const kinds = MARKS.filter((m) => has.some((s) => s.has(m)));
  if (!kinds.length && !far) return null;
  return (
    <span className="mx-signs">
      {kinds.map((m) => {
        const { label, icon: Icon, color } = MARK_SIGNS[m];
        return <Icon key={m} size={13} role="img" aria-label={label} style={{ color: familyVar(color, 'text') }} />;
      })}
      {far ? <Route size={13} role="img" aria-label="连到别的阶段" style={{ color: 'var(--sk-ink2)' }} /> : null}
    </span>
  );
}
