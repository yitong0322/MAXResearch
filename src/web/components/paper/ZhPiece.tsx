// 双语对照 in 通读: beside a page, the Chinese of what a card says there, sentence by sentence. Pointing at a sentence lights
// it in English on the page as well, and pointing at it there lights it here (PageWords.tsx). The Chinese of a card is asked
// for once, when the card is near the window.
import { memo, useEffect } from 'react';
import type { FoldBox, FoldParagraph } from '../../../shared/types';
import { say, saidNow, sentenceKey, useIsSaid } from '../../store/selected';
import { Notice, PlainButton } from '../panels/controls';
import { MathText } from '../reading/WikiMarkdown';
import { useTranslation } from '../shared/translations';
import { useNear } from './near';
import type { PieceProps } from './piece';
import { useMeasured } from './sizes';

export function ZhPiece({ data, width = 0, height = 0, positionAbsoluteX, positionAbsoluteY }: PieceProps<'zh'>) {
  const { card, page } = data;
  const { box } = card;
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const near = useNear(positionAbsoluteX, positionAbsoluteY, width, height);
  const { failed, left, retry } = useTranslation(box, near);
  // gone from under the pointer, as when 双语对照 is turned off with the keyboard: nothing of it is lit any more
  useEffect(() => () => {
    if (saidNow()?.startsWith(`${box.id}/`)) say(null);
  }, [box.id]);
  return (
    <div className="mx-piece">
      <div ref={ref} className="mx-zh" lang="zh" data-box-id={box.id} aria-label={`${box.payload.title || '未命名卡片'} 的译文`}>
        {failed ? <Notice tone="warning" action={<PlainButton onClick={retry}>重试翻译</PlainButton>}>译文没取到：{failed}</Notice> : null}
        {/* what is said here can be selected and copied; pressed beside it, the canvas moves */}
        <div className="mx-zh-text nodrag nopan" data-readable="true">
          {box.payload.paragraphs.map((p, i) => (p.kind === 'text' && p.pageNumber === page ? <Paragraph key={i} box={box} paragraph={p} index={i} left={left} /> : null))}
        </div>
      </div>
    </div>
  );
}

interface ParagraphProps { box: FoldBox; paragraph: FoldParagraph; index: number; left: boolean }

/** `left`: what is not there is not coming. */
const Missing = ({ left }: { left: boolean }) => <span className={left ? 'mx-quiet' : 'mx-quiet mx-shimmer'}>{left ? '（未翻译）' : '翻译中…'}</span>;

const Paragraph = memo(function Paragraph({ box, paragraph, index, left }: ParagraphProps) {
  return (
    <p data-zh-paragraph={index}>
      {/* a paragraph none of which is there yet says so once */}
      {paragraph.sentences.some((s) => s.zhAssist)
        ? paragraph.sentences.map((s, j) => <Sentence key={j} said={sentenceKey(box.id, index, j)} index={j} text={s.zhAssist} left={left} />)
        : <Missing left={left} />}
    </p>
  );
});

function Sentence({ said, index, text, left }: { said: string; index: number; text: string | null; left: boolean }) {
  const lit = useIsSaid(said);
  return (
    // while one selects, only what is selected shows, as on the page
    <span className="mx-sentence" data-zh-sentence={index} data-sync={lit ? 'on' : undefined} onPointerEnter={(e) => say(e.buttons ? null : said)} onPointerLeave={() => say(null)}>
      {text ? <MathText text={text} /> : <Missing left={left} />}
    </span>
  );
}
