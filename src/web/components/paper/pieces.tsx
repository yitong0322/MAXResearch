// The pieces that only show where something is in the paper: its pages, the names of its sections, the boxes around them.
import { ChevronDown, MessageCircleQuestion, PanelTop, PencilLine, Sparkles, SquareDashedMousePointer } from 'lucide-react';
import { useViewportStore } from '@xyflow/react';
import { useCallback, useContext, useMemo, useState, type CSSProperties, type HTMLAttributes } from 'react';
import { isOnPage, markedIn, paragraphsOf } from '../../../shared/cardText';
import { cardsUnder, type OutlineNode } from '../../../shared/outline';
import type { Quote } from '../../../shared/types';
import { pickSection } from '../../store/picked';
import { useIsPicked } from '../../store/sidebarUi';
import { paintedBoxesIn } from '../../store/paper';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { useNaming } from '../../store/writing';
import { ROOT_ID } from '../../views/layout';
import { besidePage } from '../../views/spots';
import { addForPage, addNote, spawnInteractive, spawnQaBranch } from '../shared/boxActions';
import { familyVar } from '../shared/colors';
import { addCardAt, addCardForPage, rename } from '../shared/frameworkActions';
import { MarkdownView } from '../shared/MarkdownView';
import { LED, MarkedBlock } from '../boxes/MarkedWords';
import { useSharpness } from '../shared/useSharpness';
import { NameField } from '../ui/NameField';
import { sentencesOf } from './GistPiece';
import { MarkSigns } from './Marks';
import { useNear } from './near';
import { useLedTo } from './PageMarks';
import { PageWords, usePageMarks } from './PageWords';
import type { PieceProps } from './piece';
import { Plus } from './Plus';
import { makingsIn } from './sectionActions';
import { useMeasured } from './sizes';
import { DrawnContext } from './useDrawn';
import { pagesText } from './words';

const store = () => useWorkspaceStore.getState();

/** The colours of a section's chapter, for the styles in paper.css. */
const toneOf = ({ color }: OutlineNode) =>
  ({ '--mx-tone': familyVar(color, 'solid'), '--mx-tone-text': familyVar(color, 'text'), '--mx-tone-surface': familyVar(color, 'surface') }) as CSSProperties;

/** The name of a section, or of the paper itself; a field while one gives it another. */
function Name({ id, title, style, ...rest }: { id: string; title: string } & HTMLAttributes<HTMLSpanElement>) {
  const naming = useNaming((s) => s.id === id);
  if (!naming) return <span style={style} {...rest}>{title}</span>;
  const end = () => useNaming.setState({ id: null });
  return (
    <NameField
      initial={title}
      preventScroll
      onCancel={end}
      onCommit={(value) => {
        end();
        rename(id, value);
      }}
      // as wide as what is in it, and its words where the name stood
      style={{ flex: '0 1 auto', fieldSizing: 'content', minWidth: 56, height: 'auto', margin: '0 -7px', font: 'inherit', ...style }}
    />
  );
}
/** A click on a name picks what it is the name of, a double click is for another name. */
const asName = (id: string) => ({ onClick: () => pickSection(id), onDoubleClick: () => useNaming.setState({ id }) });

const PAGE_STYLE: CSSProperties = { borderRadius: 'inherit', boxShadow: 'none' };

export function PagePiece({ id, data, width = 0, height = 0, positionAbsoluteX, positionAbsoluteY }: PieceProps<'page'>) {
  const { sourceId, page } = data;
  const [framing, setFraming] = useState(false);
  const onFramed = useCallback(() => setFraming(false), []);
  const near = useNear(positionAbsoluteX, positionAbsoluteY, width, height);
  const sharpness = useSharpness(near);
  const drawn = useContext(DrawnContext);
  const make = (type: 'note' | 'qa' | 'interactive') => () => {
    const beside = drawn.current && besidePage(drawn.current.layout, sourceId, page);
    if (beside) addForPage(type, beside);
  };
  return (
    <div className="mx-piece mx-page" data-page={page} {...usePageMarks(sourceId, page)}>
      {near ? <PageWords piece={id} style={PAGE_STYLE} {...{ sourceId, page, width, height, sharpness, framing, onFramed }} /> : null}
      <span className="mx-page-no">P.{page}</span>
      {near ? (
        <Plus
          label={`给第 ${page} 页新建`}
          makings={[
            { name: '笔记', title: '给这一页写一条笔记（N）', icon: PencilLine, act: make('note') },
            { name: '追问', title: '就这一页提问', icon: MessageCircleQuestion, act: make('qa') },
            { name: '互动演示', title: '让 AI 按这一页做一个可以操作的演示', icon: Sparkles, act: make('interactive') },
            { name: '卡片', title: '给这一页写一张自己的卡片，它也进论证脉络', icon: PanelTop, act: () => addCardForPage(sourceId, page) },
            { name: '框选', title: '框住这一页的公式或图表，再高亮、批注或提问', icon: SquareDashedMousePointer, act: () => setFraming(true) },
          ]}
        />
      ) : null}
    </div>
  );
}

/** The original words of a card, where the original has no pages. */
export function TextPiece({ data }: PieceProps<'text'>) {
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const { box } = data.card;
  const boxes = useWorkspaceStore(paintedBoxesIn);
  const led = useLedTo(useCallback((quote: Quote) => !isOnPage(quote) && !quote.written && quote.boxId === box.id, [box.id]));
  const paragraphs = useMemo(() => paragraphsOf(box, [...markedIn(boxes ?? []), ...(led ? [{ id: LED, quote: led.quote, color: null }] : [])]), [box, boxes, led]);
  return (
    <div className="mx-piece">
      <Plus
        label={`给「${box.payload.title}」新建`}
        makings={[
          { name: '笔记', title: '给这一段写一条笔记', icon: PencilLine, act: () => void addNote(box.id) },
          { name: '追问', title: '就这一段提问', icon: MessageCircleQuestion, act: () => void spawnQaBranch(box, '') },
          { name: '互动演示', title: '让 AI 按这一段做一个可以操作的演示', icon: Sparkles, act: () => void spawnInteractive(box, { title: '', prompt: '', sourceFormulaOrText: '' }) },
          { name: '卡片', title: '在这张卡后面写一张自己的卡片，它也进论证脉络', icon: PanelTop, act: () => addCardAt({ side: 'after', id: box.id }) },
        ]}
      />
      <div ref={ref} className="mx-original" data-words="">
        {paragraphs.map((p) => <MarkedBlock key={p.index} className="nopan" paragraph={p} />)}
      </div>
    </div>
  );
}

export function HeadingPiece({ data }: PieceProps<'heading'>) {
  const { node, level, opened } = data;
  const folds = level === 'topic';
  const Tag = folds ? 'button' : 'div';
  return (
    <div className="mx-piece" style={toneOf(node)}>
      <Tag
        className="mx-heading"
        data-level={level}
        {...(folds ? { type: 'button' as const, 'aria-expanded': opened, onClick: () => store().toggleOpened(node.id) } : {})}
      >
        <span className="mx-dot" />
        <span className="mx-heading-name">{node.title}</span>
        {node.pages ? <span className="mx-range">{pagesText(node.pages)}</span> : null}
        {folds ? <ChevronDown size={14} aria-hidden className="mx-chevron" /> : null}
      </Tag>
    </div>
  );
}

/** What the plus at the corner of a box takes of the row with its name. */
const PLUS_ROOM = 26;
/** How wide a text is, in its own font size: Chinese characters are square, others about half of that. */
const widthOf = (text: string) => [...text].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e7f ? 1 : 0.6), 0);

export function FramePiece({ data, width = 0 }: PieceProps<'frame'>) {
  const { node } = data;
  const zoom = useViewportStore((s) => Math.round(s.transform[2] * 50) / 50);
  // Read from afar a name grows, as long as its row and its box have room for it; one that is too long is cut.
  const [own, onScreen] = node.depth === 0 ? [15, 13] : [13, 11.5];
  const room = width - 32 - PLUS_ROOM;
  const size = Math.max(own, Math.min(24, onScreen / zoom, room / widthOf(node.title)));
  const pages = node.pages && pagesText(node.pages);
  const small = Math.max(12, size * 0.75);
  const picked = useIsPicked(node);
  const fits = pages && widthOf(node.title) * size + 8 + widthOf(pages) * small <= room;
  return (
    <div className="mx-piece mx-frame" data-depth={node.depth} data-picked={picked} style={toneOf(node)}>
      <div className="mx-frame-name" title={pages ? `${node.title}　${pages}` : node.title} {...asName(node.id)}>
        <Name id={node.id} title={node.title} style={{ fontSize: size }} />
        {fits ? <span className="mx-range" style={{ fontSize: small }}>{pages}</span> : null}
      </div>
      <Plus label={`给「${node.title}」新建`} makings={makingsIn(node.id, node.title)} />
    </div>
  );
}

/** A section without anything in it, among the boxes: a small one, to be filled. */
function EmptyFrame({ node, sizeKey }: { node: OutlineNode; sizeKey: string }) {
  const ref = useMeasured<HTMLDivElement>(sizeKey);
  const picked = useIsPicked(node);
  return (
    <div className="mx-piece" style={toneOf(node)}>
      <div ref={ref} className="mx-frame mx-empty" data-depth={node.depth} data-picked={picked} {...asName(node.id)}>
        <div className="mx-frame-name" title={node.title}><Name id={node.id} title={node.title} /></div>
        <Plus label={`给「${node.title}」新建`} makings={makingsIn(node.id, node.title)} />
      </div>
    </div>
  );
}

/** A section by its name: a line of the contents, a name in the tree. */
export function LabelPiece({ data }: PieceProps<'label'>) {
  const { node, view, level, opened } = data;
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const picked = useIsPicked(node);
  const pages = node.pages ? <span className="mx-range">{pagesText(node.pages)}</span> : null;

  if (view === 'read') {
    return (
      <div className="mx-piece">
        <button type="button" className="mx-line" data-inner={node.kids.length > 0} data-picked={picked} aria-expanded={opened} onClick={() => store().toggleOpened(node.id)}>
          <span className="mx-line-name">{node.title}</span>
          <MarkSigns cards={opened ? [] : cardsUnder(node)} />
          <span className="mx-line-rest" />
          {pages}
          <ChevronDown size={14} aria-hidden className="mx-chevron" />
        </button>
      </div>
    );
  }
  if (view === 'nested') return <EmptyFrame node={node} sizeKey={data.sizeKey} />;
  const shows = opened ? 'full' : level;
  const sentences = shows === 'topic' ? [] : sentencesOf(node, node.cards);
  const points = shows === 'full' ? node.cards.flatMap((c) => c.box.payload.levels.key) : [];
  return (
    <div className="mx-piece" style={toneOf(node)}>
      <div
        ref={ref}
        className="mx-label"
        data-depth={node.depth}
        data-inner={node.kids.length > 0}
        data-picked={picked}
        data-long={sentences.length + points.length > 0}
        {...asName(node.id)}
      >
        <div className="mx-label-head">
          <Name id={node.id} title={node.title} className="mx-label-name" />
          {pages}
          <MarkSigns cards={node.cards} far={data.tags.some((t) => t.cards)} />
          {level !== 'full' && node.cards.length ? (
            <button
              type="button"
              className="mx-fold nodrag"
              aria-label={opened ? '收起' : '展开'}
              aria-expanded={opened}
              onClick={(e) => {
                e.stopPropagation();
                store().toggleOpened(node.id);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <ChevronDown size={14} aria-hidden className="mx-chevron" />
            </button>
          ) : null}
        </div>
        {sentences.map((s, i) => <MarkdownView key={i} source={s} />)}
        {points.length ? <ul>{points.map((k, i) => <li key={i}><MarkdownView inline source={k} /></li>)}</ul> : null}
      </div>
    </div>
  );
}

const PAPER = { id: ROOT_ID };

export function RootPiece({ data }: PieceProps<'root'>) {
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const picked = useIsPicked(PAPER);
  const pages = useWorkspaceStore((s) => s.snapshot?.sources.reduce((n, x) => n + (x.pageCount ?? 0), 0) ?? 0);
  return (
    <div className="mx-piece">
      <div ref={ref} className="mx-label" data-root="true" data-picked={picked} {...asName(ROOT_ID)}>
        <div className="mx-label-head">
          <Name id={ROOT_ID} title={data.title} className="mx-label-name" />
          {pages ? <span className="mx-range">{pages} 页</span> : null}
        </div>
      </div>
    </div>
  );
}
