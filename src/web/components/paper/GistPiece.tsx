// 通读 · Takeaway: one section in a sentence, with its main figures and all the user marked and wrote there. It is the
// pages folded, not instead of them: pressed, it opens to those pages and cards right where it stands.
import { ChevronDown } from 'lucide-react';
import type { OutlineCard, OutlineNode } from '../../../shared/outline';
import { useIsPicked } from '../../store/sidebarUi';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { COLUMN_WIDTH } from '../../views/readLayout';
import { MarkdownView } from '../shared/MarkdownView';
import { isFigure } from './CardPiece';
import { Figures } from './Figures';
import { MarkLines } from './Marks';
import { useNear } from './near';
import type { PieceProps } from './piece';
import { useMeasured } from './sizes';
import { pagesText } from './words';

const PADDING = 16;
/** Figures fill the row across; only a tall one stops at this height. */
const FIGURE_HEIGHT = 200;

/** A section in a sentence: its own, or else that of each of its cards; the title of one that is not written yet. */
export const sentencesOf = (node: OutlineNode, cards: OutlineCard[]): string[] =>
  node.takeaway ? [node.takeaway] : cards.map(({ box: { payload } }) => payload.levels.takeaway || payload.title);

export function GistPiece({ data, width = COLUMN_WIDTH, height = 0, positionAbsoluteX, positionAbsoluteY }: PieceProps<'gist'>) {
  const { node, cards, opened } = data;
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const near = useNear(positionAbsoluteX, positionAbsoluteY, width, height);
  // opened, the cards are there to say theirs; a stage's name is above it already
  const name = opened ? node.depth > 0 : !node.takeaway && cards.length > 1;
  const sentences = sentencesOf(node, opened ? [] : cards);
  const picked = useIsPicked(node);
  const toggle = () => useWorkspaceStore.getState().toggleOpened(node.id);
  return (
    <div className="mx-piece">
      <div ref={ref} className="mx-gist" data-opened={opened} data-picked={picked} onClick={toggle}>
        <div className="mx-gist-head">
          <div className="mx-gist-text">
            {name ? <strong>{node.title}</strong> : null}
            {sentences.map((s, i) => <MarkdownView key={i} source={s} />)}
          </div>
          {node.pages ? <span className="mx-range">{pagesText(node.pages)}</span> : null}
          <button
            type="button"
            className="mx-fold"
            aria-expanded={opened}
            aria-label={`${opened ? '收起' : '展开'} ${node.title}`}
            onClick={(e) => {
              e.stopPropagation();
              toggle();
            }}
          >
            <ChevronDown size={14} aria-hidden className="mx-chevron" />
          </button>
        </div>
        {opened ? null : (
          <>
            <Figures figures={cards.flatMap((c) => c.extras.filter(isFigure))} width={width - 2 * PADDING} row={FIGURE_HEIGHT} near={near} />
            <MarkLines of={cards.flatMap((c) => [...c.highlights, ...c.extras])} />
          </>
        )}
      </div>
    </div>
  );
}
