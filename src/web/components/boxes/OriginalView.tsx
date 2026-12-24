// The original words of a card, opened over the canvas to be read closely: the English of the paper with its terms and
// citations, the Chinese beside it when that is wanted, and everything one can mark. The English is never changed.
import { memo, useMemo, useState, type MouseEvent } from 'react';
import { markedIn, paragraphsOf, type MarkedParagraph, type MarkedSentence, type TextToken } from '../../../shared/cardText';
import { newId } from '../../../shared/factories';
import { shouldShowTermNote } from '../../../shared/text';
import type { FoldBox, TermOccurrence } from '../../../shared/types';
import { findEntry, masteryOf, useKnowledgeStore } from '../../store/knowledgeStore';
import { getEffectiveBilingual, useWorkspaceStore } from '../../store/workspaceStore';
import { elementAnchor, isSelecting } from '../../utils/selection';
import { Notice, PlainButton } from '../panels/controls';
import { PageBadge } from '../reading/PageBadge';
import { MathText } from '../reading/WikiMarkdown';
import { useTranslation } from '../shared/translations';
import { SegmentedPills } from '../ui/SegmentedPills';
import { AnnotationRow } from './AnnotationRow';
import { MarkedBlock, PickMark, Token } from './MarkedWords';
import { useAnnotations, useMarking } from './useMarking';
import './blocks.css';

const store = () => useWorkspaceStore.getState();
const BILINGUAL = [{ value: 'en_only', label: '纯英' }, { value: 'compare', label: '对照' }] as const;

export function OriginalView({ box }: { box: FoldBox }) {
  const { sourceId } = box.payload;
  const everywhere = useWorkspaceStore((s) => s.snapshot?.workspace.bilingualGlobal ?? false);
  const compare = getEffectiveBilingual(box, everywhere);
  const boxes = useWorkspaceStore((s) => s.snapshot?.boxes);
  const paragraphs = useMemo(() => paragraphsOf(box, markedIn(boxes ?? [])), [box, boxes]);
  const annotations = useAnnotations(box);
  const { failed, left, retry } = useTranslation(box, compare);
  const { root, onMouseUp, onMark, tools } = useMarking(box);
  /** The sentence under the pointer, in either language. */
  const [lit, setLit] = useState<string | null>(null);

  return (
    <div className="mx-open">
      <div className="mx-open-head">
        <span title={everywhere ? '整篇都开着双语对照' : undefined}>
          <SegmentedPills ariaLabel="纯英或对照" size="compact" options={BILINGUAL} value={compare ? 'compare' : 'en_only'} onChange={(bilingualMode) => store().updateBoxPayload<'fold'>(box.id, { bilingualMode })} />
        </span>
      </div>
      {failed ? <Notice tone="warning" action={<PlainButton onClick={retry}>重试翻译</PlainButton>}>译文没取到：{failed}</Notice> : null}
      <PickMark.Provider value={onMark}>
        <div ref={root} className="mx-passage" onMouseUp={onMouseUp}>
          {paragraphs.map((x, i) => (
            <section key={x.index} className="mx-paragraph">
              <div className={compare && x.kind === 'text' ? 'mx-compare' : undefined}>
                <MarkedBlock paragraph={x} sentence={(s) => <Sentence boxId={box.id} paragraph={x} sentence={s} lit={lit === `${x.index}:${s.index}`} onPointer={compare ? setLit : undefined} />} />
                {compare && x.kind === 'text' ? <Chinese paragraph={x} lit={lit} onPointer={setLit} left={left} /> : null}
              </div>
              <div className="mx-paragraph-side">
                {sourceId && x.pageNumber !== null && x.pageNumber !== paragraphs[i - 1]?.pageNumber ? <PageBadge sourceId={sourceId} page={x.pageNumber} /> : null}
              </div>
              {annotations.get(x.index)?.map((note) => <AnnotationRow key={note.id} box={note} />)}
            </section>
          ))}
          {tools}
        </div>
      </PickMark.Provider>
    </div>
  );
}

interface SentenceProps { boxId: string; paragraph: MarkedParagraph; sentence: MarkedSentence; lit: boolean; onPointer?(key: string | null): void }

const underPointer = (key: string, lit: boolean, onPointer?: (key: string | null) => void) =>
  onPointer && { 'data-sync': lit ? 'on' : undefined, onMouseEnter: () => onPointer(key), onMouseLeave: () => onPointer(null) };

const Sentence = memo(function Sentence({ boxId, paragraph, sentence: s, lit, onPointer }: SentenceProps) {
  const explained = useWorkspaceStore(({ ui: { infoTip: t } }) => t?.kind === 'sentence' && t.boxId === boxId && t.paragraphIndex === paragraph.index && t.sentenceIndex === s.index);
  return (
    <span className="mx-sentence" data-sentence-index={s.index} {...underPointer(`${paragraph.index}:${s.index}`, lit, onPointer)}>
      {s.tokens.map((t) => <Word key={t.start} boxId={boxId} token={t} sentence={s} />)}
      {paragraph.kind === 'text' ? (
        <button
          type="button"
          className="mx-assist-mark"
          data-infotip-trigger=""
          aria-label={`第 ${s.index + 1} 句助读`}
          aria-expanded={explained}
          onClick={(e) => store().openInfoTip({ kind: 'sentence', id: newId('tip'), anchor: elementAnchor(e.currentTarget.parentElement), boxId, paragraphIndex: paragraph.index, sentenceIndex: s.index })}
        >
          ✦
        </button>
      ) : null}
    </span>
  );
});

function Chinese({ paragraph, lit, onPointer, left }: { paragraph: MarkedParagraph; lit: string | null; onPointer(key: string | null): void; left: boolean }) {
  return (
    <p data-zh-paragraph={paragraph.index} lang="zh">
      {paragraph.sentences.map((s) => {
        const key = `${paragraph.index}:${s.index}`;
        return (
          <span key={s.index} className="mx-sentence" data-zh-sentence={s.index} {...underPointer(key, lit === key, onPointer)}>
            {s.zhAssist ? <MathText text={s.zhAssist} /> : <span className={left ? 'mx-quiet' : 'mx-quiet mx-shimmer'}>{left ? '（未翻译）' : '翻译中…'}</span>}
          </span>
        );
      })}
    </p>
  );
}

/** Something is marked that has no other words than these: a press on them is for that, and not for what they mean. */
const isMarkedAlone = ({ marks, text }: TextToken): boolean => marks.some((m) => m.quote.text.length <= text.length);

/** What a press on a term or a citation does; not when the press ended a selection. */
const opens = (tip: (at: Element) => void) => ({
  'data-infotip-trigger': '',
  onClick: (e: MouseEvent<HTMLElement>) => {
    if (isSelecting()) return;
    e.stopPropagation();
    tip(e.currentTarget);
  },
});

function Word({ boxId, token, sentence }: { boxId: string; token: TextToken; sentence: MarkedSentence }) {
  if (token.citation) {
    const { referenceIndexes } = token.citation;
    const tip = opens((at) => store().openInfoTip({ kind: 'citation', id: newId('tip'), anchor: elementAnchor(at), boxId, referenceIndexes, contextText: sentence.en }));
    return <Token token={token} className="mx-citation" {...{ 'data-citation': referenceIndexes.join(',') }} {...(isMarkedAlone(token) ? {} : tip)} />;
  }
  return token.term ? <Term boxId={boxId} token={token} term={token.term} /> : <Token token={token} />;
}

/** A term of the dictionary: where it first comes up in the paper it has a note of what it means, until one has it. */
function Term({ boxId, token, term }: { boxId: string; token: TextToken; term: TermOccurrence }) {
  const { entryId } = term;
  const entry = useKnowledgeStore((s) => findEntry(s, entryId));
  const noted = shouldShowTermNote(term, useKnowledgeStore((s) => masteryOf(s, entryId)));
  const note = entry?.kind === 'domain_term' ? entry.intuitionZh : entry?.kind === 'language_vocab' ? entry.contextualMeaningZh : '';
  const tip = opens((at) => store().openInfoTip({ kind: 'term', id: newId('tip'), anchor: elementAnchor(at), boxId, entryId }));
  return (
    <>
      <Token token={token} className={noted ? undefined : 'mx-term'} {...{ 'data-term-entry': entryId }} {...(isMarkedAlone(token) ? {} : tip)} />
      {noted && token.termEnd ? (
        <button type="button" className="mx-term-note sk-pressable" data-term-note={entryId} title={note || '查看术语'} {...tip}>
          {note.length > SHORT ? `${note.slice(0, SHORT)}…` : note || '术语'}
        </button>
      ) : null}
    </>
  );
}
const SHORT = 16;
