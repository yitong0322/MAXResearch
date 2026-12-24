// The words of the paper with what was marked in them. Every span says where in the text it begins, so that a selection
// can be told as a place in the text (utils/selection.ts); a formula is one piece.
import { createContext, Fragment, useContext, type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import type { Marked, MarkedParagraph, MarkedSentence, TextToken } from '../../../shared/cardText';
import { asPointed, useIsLit, useSelected } from '../../store/selected';
import { asButton, pickMark } from '../paper/PageMarks';
import { renderDisplayMath, renderMathToken } from '../reading/WikiMarkdown';
import { familyVar, highlighted, underlined } from '../shared/colors';
import '../reading/reading.css';

/** Words one is led to, among those that are marked. */
export const LED = 'led';

/** What a press on marked words does. On the canvas it picks what they belong to, unless it was the end of selecting. */
export const PickMark = createContext<(id: string, at: Element) => void>((id) => {
  if (!useSelected.getState().now) pickMark(id);
});

/** Words in the colour of what was marked there last, and with a line under them in that of the last line; a press on them
 * is for the shortest of what is. */
function useMarked(marks: readonly Marked[]): ComponentProps<'span'> {
  const pick = useContext(PickMark);
  const color = marks.findLast((m) => m.color && m.style !== 'underline')?.color;
  const under = marks.findLast((m) => m.color && m.style === 'underline')?.color;
  const pressable = marks.filter((m) => m.id !== LED).sort((a, b) => a.quote.text.length - b.quote.text.length);
  const lit = useIsLit(...pressable.map((m) => m.id));
  const [mark] = pressable;
  const names = [...(pressable.some((m) => !m.color) ? ['mx-asked'] : []), ...(marks.length > pressable.length ? ['mx-flash'] : [])];
  return {
    ...(names.length ? { className: names.join(' ') } : {}),
    ...(mark
      ? {
          ...asButton(mark, pick),
          ...asPointed(mark.id),
          ...{ 'data-marks': pressable.map((m) => m.id).join(' '), 'data-lit': lit },
          style: { ...(color ? highlighted(color) : {}), ...(under ? underlined(under) : {}), '--mx-lit': familyVar(color ?? under ?? 'pink', 'solid') } as CSSProperties,
          onClick: (e) => pick(mark.id, e.currentTarget),
        }
      : {}),
  };
}

export function Token({ token: t, className, ...rest }: { token: TextToken } & ComponentProps<'span'>) {
  const marked = useMarked(t.marks);
  const all = { ...marked, ...rest, 'data-src-start': t.start, className: [className, marked.className].filter(Boolean).join(' ') || undefined };
  return t.math ? <span {...all} data-src-end={t.end} data-atomic="" dangerouslySetInnerHTML={{ __html: renderMathToken(t.text) }} /> : <span {...all}>{t.text}</span>;
}

const plain = ({ tokens }: MarkedSentence): ReactNode => tokens.map((t) => <Token key={t.start} token={t} />);

/** The sentences of a paragraph, each as `sentence` draws it, with what is between them. */
export function MarkedWords({ paragraph: { text, sentences }, sentence = plain }: { paragraph: MarkedParagraph; sentence?(s: MarkedSentence): ReactNode }) {
  return sentences.map((s, i) => {
    const from = i ? sentences[i - 1].end : s.start;
    return (
      <Fragment key={s.start}>
        {from < s.start ? <span data-src-start={from}>{text.slice(from, s.start)}</span> : null}
        {sentence(s)}
      </Fragment>
    );
  });
}

/** A formula that stands on its own: it is marked as a whole. */
function Equation({ paragraph: p }: { paragraph: MarkedParagraph }) {
  const marks = p.sentences.flatMap((s) => s.tokens.flatMap((t) => t.marks));
  const latex = p.latex ?? p.text.replace(/^\$+|\$+$/g, '');
  return (
    <span
      {...useMarked(marks.filter((m, i) => marks.findIndex(({ id }) => id === m.id) === i))}
      data-src-start={0}
      data-src-end={p.text.length}
      data-atomic=""
      dangerouslySetInnerHTML={{ __html: renderDisplayMath(latex) }}
    />
  );
}

/** A paragraph of the original. */
export function MarkedBlock({ paragraph: p, sentence, className }: { paragraph: MarkedParagraph; sentence?(s: MarkedSentence): ReactNode; className?: string }) {
  const all = { className, 'data-paragraph-index': p.index, 'data-kind': p.kind };
  return p.kind === 'equation' ? <div {...all}><Equation paragraph={p} /></div> : <p {...all}><MarkedWords paragraph={p} sentence={sentence} /></p>;
}
