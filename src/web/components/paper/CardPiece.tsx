// A card: what one section of the paper says. Beside the pages it speaks about it has its title and a sentence: the text
// itself is there, and with the key points of four or five cards to a page the next page would be pushed out of sight.
// They open in place. Among the boxes it has as much as the view shows, with the figures it speaks of until those stand
// there themselves.
import { ChevronDown, Sparkles } from 'lucide-react';
import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type SyntheticEvent } from 'react';
import { written } from '../../../shared/cardText';
import type { OutlineCard } from '../../../shared/outline';
import type { ExtraBox, FigureTableBox, FoldBox, PaperView } from '../../../shared/types';
import { api, ApiClientError } from '../../api/client';
import { deliver, inBox } from '../../store/fromServer';
import { useIngestRunning } from '../../store/ingestActivity';
import { useIsPicked } from '../../store/sidebarUi';
import { pickBoxes, pickLink } from '../../store/picked';
import { goToPage } from '../../store/uncover';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { stopEditing, useCardEditing } from '../../store/writing';
import { LINK_STYLES, type Tag } from '../../views/links';
import { GrowingText } from '../boxes/GrowingText';
import { generateInteractiveBox } from '../boxes/InteractiveBlock';
import { giveUp, spawnInteractive } from '../shared/boxActions';
import { familyVar } from '../shared/colors';
import { writeCard } from '../shared/frameworkActions';
import { MarkdownView } from '../shared/MarkdownView';
import { PlainButton, PrimaryButton } from '../panels/controls';
import { ContextMenu } from '../ui/ContextMenu';
import { CardGrip } from './CardGrip';
import { Figures } from './Figures';
import { pressLink } from './LineLayer';
import { markedWith, MarkLines, MarkSigns } from './Marks';
import { useNear } from './near';
import { pickMark } from './PageMarks';
import { WrittenMarks, writtenMarksAt } from './WrittenMarks';
import type { PieceProps } from './piece';
import { useMeasured } from './sizes';
import { pagesText } from './words';

const store = () => useWorkspaceStore.getState();
/** A press on marked words of what a card says picks the mark with the fewest of them, as in the original. */
function pressWritten(e: MouseEvent, cardId: string): void {
  if (!window.getSelection()?.isCollapsed && window.getSelection()?.rangeCount) return;
  const at = caretAt(e.clientX, e.clientY);
  const [mark] = at ? writtenMarksAt(cardId, ...at) : [];
  if (!mark) return;
  e.stopPropagation();
  pickMark(mark);
}

/** The letter a place in the window is at. */
function caretAt(x: number, y: number): [Node, number] | null {
  const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const position = d.caretPositionFromPoint?.(x, y);
  if (position) return [position.offsetNode, position.offset];
  const range = document.caretRangeFromPoint?.(x, y);
  return range ? [range.startContainer, range.startOffset] : null;
}

const PADDING = { read: 16, nested: 14, tree: 14 } as const;
/** Figures fill the card across; only a tall one stops at this height. */
const FIGURE_HEIGHT = 240;
export const isFigure = (box: ExtraBox): box is FigureTableBox => box.type === 'figure_table';

export function CardPiece({ data, width = 0, height = 0, positionAbsoluteX, positionAbsoluteY, selected }: PieceProps<'card'>) {
  const { card, node, chapter, view, opened, tags } = data;
  const { box } = card;
  const { title, levels, status, interactiveSuggestion } = box.payload;
  const level = opened ? 'full' : view === 'read' ? 'takeaway' : data.level;
  const points = levels.key.length;
  const folds = (view === 'read' || opened) && points > 0 && levels.takeaway !== '';
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const near = useNear(positionAbsoluteX, positionAbsoluteY, width, height);
  const editing = useCardEditing((s) => s.id === box.id);
  // A section that has a box of its own here is picked by that; so has every stage.
  const boxed = view === 'nested' && node !== null && (node.depth === 0 || node.kids.length > 0);
  const picked = useIsPicked(boxed ? null : node);
  /** Its figures are not on the canvas themselves (nestedLayout.ts): it has them on it. */
  const holds = view === 'nested' && data.level !== 'full';
  // The box around a section's own card says its name already.
  const named = boxed && node.title === title;
  const pages = <PagesLink card={card} view={view} />;

  return (
    <div className="mx-piece">
      <article ref={ref} className="mx-card" data-view={view} data-box-type="fold" data-box-id={box.id} data-selected={selected} data-picked={picked} aria-label={title}>
        {chapter ? <span className="mx-card-chapter" style={{ color: familyVar(chapter.color, 'text') }}>{chapter.title}</span> : null}
        {editing ? null : (
          <header className="mx-card-head" data-named={named}>
            {named ? null : <h3><MarkdownView inline source={title || '未命名卡片'} /></h3>}
            {level === 'topic' ? <MarkSigns cards={[card]} /> : null}
            {pages}
          </header>
        )}
        <Writing box={box} />
        {editing ? (
          <CardEditor box={box} pages={pages} />
        ) : level === 'topic' ? null : (
          <div
            className={selected ? 'mx-card-text nodrag nopan' : 'mx-card-text'}
            data-readable={selected}
            data-written=""
            onClick={(e) => pressWritten(e, box.id)}
            onDoubleClick={(e) => status === 'ready' && useCardEditing.setState({ id: box.id, at: (e.target as Element).closest('ul') ? 'key' : 'takeaway' })}
          >
            {levels.takeaway ? <MarkdownView source={levels.takeaway} data-part={0} /> : null}
            {folds ? (
              <button
                type="button"
                className="mx-points nodrag"
                aria-expanded={opened}
                onClick={(e) => {
                  e.stopPropagation();
                  store().toggleOpened(box.id);
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                要点 {points}
                <ChevronDown size={14} aria-hidden className="mx-chevron" />
              </button>
            ) : null}
            {points && (level === 'full' || !levels.takeaway) ? <ul>{levels.key.map((k, i) => <li key={i} data-part={i + 1}><MarkdownView inline source={k} /></li>)}</ul> : null}
            <WrittenMarks cardId={box.id} />
          </div>
        )}
        {holds && level !== 'topic' ? <Figures figures={card.extras.filter(isFigure)} width={width - 2 * PADDING[view]} row={FIGURE_HEIGHT} near={near} /> : null}
        {level !== 'topic' && interactiveSuggestion && status === 'ready' ? (
          <button
            type="button"
            className="mx-hard nodrag sk-pressable"
            title={`难点：${interactiveSuggestion.reason}`}
            onClick={(e) => {
              e.stopPropagation();
              const { prompt, sourceFormulaOrText } = interactiveSuggestion;
              const made = spawnInteractive(box, { title: title ? `${title} · 互动演示` : '互动演示', prompt, sourceFormulaOrText });
              generateInteractiveBox(made.id).catch(() => {}); // the block itself shows what went wrong
            }}
          >
            <Sparkles size={12} aria-hidden />
            难点 · 生成互动演示
          </button>
        ) : null}
        {view === 'read' || level === 'topic' ? null : <MarkLines of={holds ? card.highlights : markedWith(card, null)} />}
        <LinkTags tags={tags} on={box.id} />
      </article>
      {view === 'nested' ? <CardGrip id={box.id} width={width} /> : null}
    </div>
  );
}

/** The pages a card speaks about: beside the pages it leads to the first of them, elsewhere it opens the original. */
function PagesLink({ card, view }: { card: OutlineCard; view: PaperView }) {
  const { sourceId } = card.box.payload;
  if (!card.pages) return null;
  const [page] = card.pages;
  return (
    <button
      type="button"
      className="mx-range mx-range-link nodrag"
      disabled={!sourceId}
      aria-label={`查看原文 ${pagesText(card.pages)}`}
      title={view === 'read' ? `回到第 ${page} 页` : `在右侧查看原文第 ${page} 页`}
      onClick={(e) => {
        e.stopPropagation();
        if (sourceId) goToPage(sourceId, page);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {pagesText(card.pages)}
    </button>
  );
}

const WAY = { to: '→', from: '←' } as const;

/** The links of a card or a figure `on` that are not drawn as lines, a row for each kind. The kind leads to what the link
 * means, to say something else (where there are several, after one says which); a name leads to what it names. The names
 * run on like the words of a sentence, which a <button>, a box of its own, cannot do. */
export function LinkTags({ tags, on }: { tags: Tag[]; on: string }) {
  const picked = useWorkspaceStore((s) => s.ui.link?.id);
  const [asking, setAsking] = useState<{ x: number; y: number; tag: Tag } | null>(null);
  if (!tags.length) return null;
  const go = (e: SyntheticEvent, boxId: string) => {
    e.stopPropagation();
    pickBoxes([boxId]);
    store().focusBox(boxId);
  };
  return (
    <div className="mx-tags" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {tags.map((tag) => {
        const { kind, label, way, cards, ends } = tag;
        const one = ends.length === 1 ? ends[0].linkId : null;
        return (
          <div key={`${kind} ${label} ${way} ${cards}`} className="mx-tag" data-links={ends.map((e) => e.linkId).join('\n')} data-on={ends.some((e) => e.linkId === picked)} style={{ color: LINK_STYLES[kind].text }}>
            <button
              type="button"
              className="mx-tag-kind nodrag"
              title={one ? '改这条连线' : '改其中一条连线'}
              onClick={(e) => {
                if (one) return pressLink(one, on)(e);
                const at = e.currentTarget.getBoundingClientRect();
                setAsking({ x: at.left, y: at.bottom + 4, tag });
              }}
            >
              {label}
            </button>
            {` ${WAY[way]} `}
            {ends.map(({ linkId, boxId, title }, i) => (
              <Fragment key={linkId}>
                <span
                  role="button"
                  tabIndex={0}
                  className="nodrag"
                  onClick={(e) => go(e, boxId)}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    e.preventDefault();
                    go(e, boxId);
                  }}
                >
                  {title}
                </span>
                {i < ends.length - 1 ? '、' : null}
              </Fragment>
            ))}
          </div>
        );
      })}
      {asking ? (
        <ContextMenu
          x={asking.x}
          y={asking.y}
          onClose={() => setAsking(null)}
          items={asking.tag.ends.map(({ linkId, title }) => ({ label: `${WAY[asking.tag.way]} ${title}`, onSelect: () => pickLink(linkId, on) }))}
        />
      ) : null}
    </div>
  );
}

type Retry = { phase: 'idle' | 'busy' | 'confirm' } | { phase: 'failed'; message: string };

/** What there is to say about a card or a figure that is not written: it is being written, the import stopped before it, it
 * failed. */
export function Writing({ box }: { box: FoldBox | FigureTableBox }) {
  const { status, errorMessage } = box.payload;
  const running = useIngestRunning(box.workspaceId);
  const [retry, setRetry] = useState<Retry>({ phase: 'idle' });
  const unwritten = status === 'pending' && !running;

  const write = async (over: boolean) => {
    setRetry({ phase: 'busy' });
    try {
      await store().flushSave();
      const { writing } = await api.regenerateBox(box.workspaceId, box.id, over ? { forceOverwrite: true } : {});
      deliver(box.workspaceId, inBox(box.id, (b) => written(b, writing)));
      setRetry({ phase: 'idle' });
    } catch (e) {
      if (e instanceof ApiClientError && e.code === 'USER_EDITED_PROTECTED') setRetry({ phase: 'confirm' });
      else setRetry({ phase: 'failed', message: e instanceof Error ? e.message : String(e) });
    }
  };

  if (status === 'pending' && running) return <div className="mx-writing" role="status" aria-label="生成中"><span /><span /><span /></div>;
  if (retry.phase === 'confirm') {
    return (
      <div className="mx-problem nodrag" role="alert" data-tone="red">
        <span>这张卡你手动改过，重新生成会覆盖你的修改。</span>
        <PrimaryButton onClick={() => void write(true)}>覆盖重新生成</PrimaryButton>
        <PlainButton onClick={() => setRetry({ phase: 'idle' })}>取消</PlainButton>
      </div>
    );
  }
  if (status !== 'error' && !unwritten && retry.phase !== 'failed') return null;
  const failed = status === 'error' || retry.phase === 'failed';
  return (
    <div className="mx-problem nodrag" role={failed ? 'alert' : 'status'} data-tone={failed ? 'red' : 'orange'}>
      <span>
        {retry.phase === 'failed' ? `生成失败：${retry.message}` : unwritten ? '导入中断，这张卡还没生成' : `生成失败${errorMessage ? `：${errorMessage}` : ''}`}
      </span>
      <PrimaryButton disabled={retry.phase === 'busy'} onClick={() => void write(false)}>
        {retry.phase === 'busy' ? '重试中…' : '一键重试'}
      </PrimaryButton>
    </div>
  );
}

/** The title, the sentence and the points of a card, changed by hand. */
function CardEditor({ box, pages }: { box: FoldBox; pages: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState(box.payload.title);
  const [takeaway, setTakeaway] = useState(box.payload.levels.takeaway);
  const [key, setKey] = useState(box.payload.levels.key.join('\n'));
  const field = (n: 0 | 1 | 2) => root.current!.querySelectorAll('textarea')[n];
  useLayoutEffect(() => {
    const { at } = useCardEditing.getState();
    const first = field(at === 'title' ? 0 : at === 'takeaway' ? 1 : 2);
    first.focus({ preventScroll: true });
    if (at === 'title') first.select();
  }, []);
  const save = () => {
    stopEditing();
    writeCard(box.id, { title, takeaway, key: key.split('\n').map((k) => k.trim()).filter(Boolean) });
  };
  const cancel = () => {
    const { isNew } = useCardEditing.getState();
    stopEditing();
    if (isNew) giveUp(box.id);
  };
  const onTitleKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.metaKey || e.ctrlKey) return;
    e.preventDefault(); // a title is one line: on to the sentence
    field(1).focus();
  };
  return (
    <div
      ref={root}
      className="mx-editor nodrag nopan"
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) save();
      }}
    >
      <div className="mx-editor-head">
        <GrowingText aria-label="这张卡的标题" value={title} placeholder={box.payload.title} onChange={setTitle} onKeyDown={onTitleKey} onCancel={cancel} onDone={save} />
        {pages}
      </div>
      <GrowingText aria-label="这张卡的一句话" value={takeaway} placeholder="一句话说清它" onChange={setTakeaway} onCancel={cancel} onDone={save} />
      <GrowingText aria-label="这张卡的要点" value={key} placeholder="要点，一行一个" onChange={setKey} onCancel={cancel} onDone={save} />
      <div className="mx-editor-buttons">
        <PlainButton onClick={cancel}>取消</PlainButton>
        <PrimaryButton onClick={save}>保存</PrimaryButton>
      </div>
    </div>
  );
}
