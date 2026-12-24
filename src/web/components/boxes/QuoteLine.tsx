// The words of the paper a note or a question is about, where they cannot be seen themselves; they lead to them.
import { asWritten, isOnPage } from '../../../shared/cardText';
import type { ColorFamily, Quote } from '../../../shared/types';
import { goToWords } from '../../store/uncover';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { MathText } from '../reading/WikiMarkdown';
import { familyVar } from '../shared/colors';

/** Words as they are in the original, with its formulas. */
export function QuoteWords({ quote }: { quote: Quote }) {
  const words = useWorkspaceStore((s) => (s.snapshot ? asWritten(s.snapshot.boxes, quote) : quote.text));
  return <MathText text={words} />;
}

export function QuoteLine({ quote, color }: { quote: Quote; color: ColorFamily }) {
  const framed = isOnPage(quote) && quote.region;
  return (
    <button
      type="button"
      className="mx-quote nodrag"
      style={{ borderColor: familyVar(color, 'mid') }}
      title={isOnPage(quote) ? `到第 ${quote.page} 页的${framed ? '这一块' : '这几个字'}` : '到这几个字'}
      onClick={(e) => {
        e.stopPropagation();
        goToWords(quote);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {framed ? `第 ${quote.page} 页上框出的一块` : <QuoteWords quote={quote} />}
    </button>
  );
}
