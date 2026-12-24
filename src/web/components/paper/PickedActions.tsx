// What can be done with the one card, block, section or link that is picked, or with words that are selected or marked,
// in a small row beside it; and the keys that do the same.
import { useReactFlow } from '@xyflow/react';
import { BookOpen, Maximize2, MessageCircleQuestion, Pencil, PencilLine, Route, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { isOnPage, isWritten } from '../../../shared/cardText';
import { COLOR_FAMILIES, type ExtraBox, type FoldBox, type HighlightBox, type PaperView, type XY } from '../../../shared/types';
import { canLink, startLinking } from '../../store/linking';
import { pickBoxes, pickSection } from '../../store/picked';
import { selectNothing, useSelected, type Selected } from '../../store/selected';
import { useSidebarUi } from '../../store/sidebarUi';
import { findBox, useWorkspaceStore, type AnchorRect } from '../../store/workspaceStore';
import { useCardEditing, useNaming } from '../../store/writing';
import { idOf, isStage, pageId, type Item, type Rect, type ViewLayout } from '../../views/layout';
import { linkEnd, type Line } from '../../views/links';
import { sectionPiece, wordsOn } from '../../views/places';
import { ACTIONS } from '../../views/stage';
import { nameBeside } from '../../views/treeLayout';
import { addNote, spawnInteractive, spawnQaBranch } from '../shared/boxActions';
import { remove, whatIsIn } from '../shared/frameworkActions';
import { ContextMenu } from '../ui/ContextMenu';
import { ActionButton, useActionKeys, type Action } from './Action';
import { Beside } from './Beside';
import { ColorDots } from './ColorDots';
import { ForLink } from './ForLink';
import { pieceOf } from './measure';
import { anotherName, makingsIn, namesAt, toThePages } from './sectionActions';
import { annotating, DELETE, removal, WordTools } from './WordTools';
import { writtenRanges } from './WrittenMarks';

const store = () => useWorkspaceStore.getState();

interface PickedActionsProps { root: RefObject<HTMLElement | null>; view: PaperView; layout: ViewLayout }

/** Whether one works with the keys just now, and not with the pointer. */
function useAtTheKeys(): boolean {
  const [at, setAt] = useState(false);
  useEffect(() => {
    const [keys, pointer] = [() => setAt(true), () => setAt(false)];
    const on = [['keydown', keys], ['pointermove', pointer], ['pointerdown', pointer]] as const;
    for (const [type, set] of on) window.addEventListener(type, set, { capture: true });
    return () => {
      for (const [type, set] of on) window.removeEventListener(type, set, { capture: true });
    };
  }, []);
  return at;
}

export function PickedActions({ lines, ...props }: PickedActionsProps & { lines: readonly Line[] }) {
  const { root, layout } = props;
  const words = useSelected((s) => s.now);
  const link = useWorkspaceStore((s) => s.ui.link);
  const highlight = useWorkspaceStore((s) => {
    const box = s.ui.selectedBoxIds.length === 1 ? findBox(s, s.ui.selectedBoxIds[0]) : undefined;
    return box?.type === 'highlight' ? box : null;
  });
  if (words) return words.done ? <ForWords layout={layout} words={words} /> : null;
  if (link) return <ForLink key={link.id} root={root} layout={layout} lines={lines} link={link} />;
  return highlight ? <ForHighlight key={highlight.id} root={root} layout={layout} box={highlight} /> : <ForPiece {...props} />;
}

/** Where a place on the canvas is in the window. */
function useInWindow(): (rect: Rect) => AnchorRect {
  const flow = useReactFlow();
  return ({ x, y, w, h }) => {
    const zoom = flow.getZoom();
    return { ...flow.flowToScreenPosition({ x, y }), w: w * zoom, h: h * zoom };
  };
}

function ForWords({ layout, words: { piece, at, quote } }: { layout: ViewLayout; words: Selected }) {
  const inWindow = useInWindow();
  const on = layout.items.find((i) => i.id === piece);
  if (!on) return null;
  const rect = { ...at, x: on.x + at.x, y: on.y + at.y };
  return (
    <Beside at={rect} label="选中的字">
      <WordTools quote={quote} about={{ layout }} at={() => inWindow(rect)} onDone={selectNothing} />
    </Beside>
  );
}

/** Where marked words of a file without pages stand: they are part of a text. */
function inText(root: HTMLElement | null, item: Item | undefined, id: string): Rect | null {
  const words = item && root?.querySelector<HTMLElement>(`[data-id="${CSS.escape(item.id)}"] [data-marks~="${CSS.escape(id)}"]`);
  return words ? { x: item.x + words.offsetLeft, y: item.y + words.offsetTop, w: words.offsetWidth, h: words.offsetHeight } : null;
}

/** Where marked words of what a card says stand, or else the line under the card that lists them. */
function inCard(root: HTMLElement | null, item: Item | undefined, id: string): Rect | null {
  const el = item && root?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(item.id)}"] .mx-piece`);
  if (!el) return null;
  const ranges = writtenRanges(idOf(item)!, id);
  const line = el.querySelector(`[data-mark-line="${CSS.escape(id)}"]`);
  const rects = (ranges.length ? ranges.map((r) => r.getBoundingClientRect()) : line ? [line.getBoundingClientRect()] : []).filter((r) => r.width || r.height);
  if (!rects.length) return item; // where the browser has drawn nothing, beside the card
  const { left, top, zoom } = pieceOf(el);
  const [x, y] = [Math.min(...rects.map((r) => r.left)), Math.min(...rects.map((r) => r.top))];
  const [right, bottom] = [Math.max(...rects.map((r) => r.right)), Math.max(...rects.map((r) => r.bottom))];
  return { x: item.x + (x - left) / zoom, y: item.y + (y - top) / zoom, w: (right - x) / zoom, h: (bottom - y) / zoom };
}

function ForHighlight({ root, layout, box }: { root: RefObject<HTMLElement | null>; layout: ViewLayout; box: HighlightBox }) {
  const inWindow = useInWindow();
  const { quote } = box.payload;
  const piece = isOnPage(quote)
    ? pageId(quote.sourceId, quote.page)
    : isWritten(quote)
      ? (layout.items.find((i) => i.kind === 'card' && i.card.box.id === quote.boxId)?.id ?? quote.boxId)
      : `text:${quote.boxId}`;
  const item = layout.items.find((i) => i.id === piece);
  const at = wordsOn(layout, quote) ?? (isWritten(quote) ? inCard(root.current, item, box.id) : inText(root.current, item, box.id));
  const note = { ...annotating(quote, { layout, highlight: box }), keys: ['n', 'N'] };
  const takeAway = { ...removal(() => store().removeBoxes([box.id])), keys: DELETE };
  useActionKeys(root, piece, at ? [note, takeAway] : []);
  if (!at) return null;
  return (
    <Beside at={at} label={box.payload.style === 'underline' ? '这处下划线' : '这处高亮'}>
      <WordTools quote={quote} highlight={box} about={{ layout }} at={() => inWindow(at)} onDone={() => pickBoxes([])} />
    </Beside>
  );
}

function ForPiece({ root, view, layout }: PickedActionsProps) {
  const atTheKeys = useAtTheKeys();
  const boxId = useWorkspaceStore((s) => (s.ui.selectedBoxIds.length === 1 ? s.ui.selectedBoxIds[0] : null));
  const sectionId = useSidebarUi((s) => s.selectedTreeNodeId);
  const box = boxId === null ? undefined : layout.items.find((i) => i.id === boxId);
  // in 通读 the argument is not what one works on
  const item = box ?? (sectionId !== null && view !== 'read' ? sectionPiece(layout, sectionId) : null);
  const id = item && idOf(item);
  const editing = useCardEditing((s) => s.id === id);
  const naming = useNaming((s) => s.id === id);
  if (!item || editing || naming) return null;
  return (
    // in the tree there is a key for everything, and the names stand close: there the row would hide the last one written
    <Beside at={item} label={item === box ? '这张卡片' : '这一节'} quiet={view === 'tree' && atTheKeys}>
      {item.kind === 'card' ? <ForCard root={root} box={item.card.box} /> : item.kind === 'extra' ? <ForBlock root={root} box={item.box} /> : <ForSection key={id} {...{ root, view, layout, item }} />}
    </Beside>
  );
}

/** The words selected in a card, to ask about. */
function selectedIn(boxId: string): string {
  const selection = window.getSelection();
  const from = selection?.anchorNode instanceof Element ? selection.anchorNode : selection?.anchorNode?.parentElement;
  return from?.closest('[data-box-id]')?.getAttribute('data-box-id') === boxId ? selection!.toString().trim() : '';
}

/** Cards and blocks are nodes of the canvas, which has the keys for that itself. */
const Remove = ({ id }: { id: string }) => <ActionButton action={removal(() => store().removeBoxes([id]))} />;

/** To press another card or figure next. */
const linkFrom = (id: string): Action[] => (canLink(store()) ? [{ name: '连线', title: '连到另一张卡片或图表（L）', icon: Route, keys: ['l', 'L'], act: () => startLinking(id) }] : []);

function ForCard({ root, box }: { root: RefObject<HTMLElement | null>; box: FoldBox }) {
  const edit: Action = { name: '编辑', title: '编辑（F2，或双击卡片）', icon: Pencil, keys: ['F2'], bare: true, act: () => useCardEditing.setState({ id: box.id, at: 'title' }) };
  const link = linkFrom(box.id);
  useActionKeys(root, box.id, [edit, ...link]);
  return (
    <>
      {box.payload.paragraphs.length ? (
        <button type="button" title="打开这张卡的英文原文：对照、划线、查词" onClick={() => store().openBox(box.id)}><BookOpen size={15} aria-hidden />原文</button>
      ) : null}
      <button type="button" title="给这张卡写一条笔记" onClick={() => addNote(box.id)}><PencilLine size={15} aria-hidden />笔记</button>
      <button type="button" title="就选中的文字或这张卡提问" onClick={() => spawnQaBranch(box, selectedIn(box.id))}><MessageCircleQuestion size={15} aria-hidden />追问</button>
      <button type="button" title="让 AI 做一个可以操作的演示" onClick={() => spawnInteractive(box, { title: '', prompt: '', sourceFormulaOrText: '' })}><Sparkles size={15} aria-hidden />互动演示</button>
      {link.map((a) => <ActionButton key={a.name} action={a} />)}
      <hr />
      <ActionButton action={edit} />
      <Remove id={box.id} />
    </>
  );
}

/** A box among the boxes, a name in the tree. */
function ForSection({ root, view, layout, item }: PickedActionsProps & { item: Item }) {
  const id = idOf(item)!;
  const bin = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<XY | null>(null);
  const { sections, cards, written } = whatIsIn(id);

  const node = item.kind === 'frame' || item.kind === 'label' ? item.node : null; // null: the paper itself
  const card = linkEnd(view, item);
  const makings = !node ? [] : view === 'tree' ? [...namesAt(item), ...(card ? linkFrom(card) : []), toThePages(id)] : makingsIn(id, node.title);
  const rename = anotherName(id);
  const takeAway = {
    ...removal(() => {
      const at = bin.current!.getBoundingClientRect();
      if (sections) setAsking({ x: at.left, y: at.bottom + ACTIONS.gap });
      else remove(id);
    }),
    keys: DELETE,
  };
  // every paper has the five stages: one can go by another name, but it stays
  const others = !node || isStage(node) ? [rename] : [rename, takeAway];
  useActionKeys(root, item.id, [...makings, ...others], (key) => {
    const next = view === 'tree' ? nameBeside(layout, item, key) : null;
    if (!next) return false;
    pickSection(idOf(next));
    root.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(next.id)}"]`)?.focus({ preventScroll: true });
    store().goTo({ kind: 'box', id: next.id });
    return true;
  });
  return (
    <>
      {makings.map((a) => <ActionButton key={a.name} action={a} />)}
      {makings.length ? <hr /> : null}
      {others.map((a) => <ActionButton key={a.name} action={a} ref={a === takeAway ? bin : undefined} />)}
      {asking ? (
        <ContextMenu
          {...asking}
          onClose={() => setAsking(null)}
          items={[
            { label: '只去掉这一层', onSelect: () => remove(id, 'level') },
            { label: `连里面的 ${cards ? `${cards} 张卡片` : `${sections} 节`}一起删${written ? `，我加的 ${written} 条留下` : ''}`, danger: true, onSelect: () => remove(id) },
          ]}
        />
      ) : null}
    </>
  );
}

function ForBlock({ root, box }: { root: RefObject<HTMLElement | null>; box: ExtraBox }) {
  const ofPaper = box.type === 'figure_table' || box.type === 'citation';
  const link = box.type === 'figure_table' ? linkFrom(box.id) : [];
  useActionKeys(root, box.id, link);
  return (
    <>
      {box.type === 'note' ? (
        <>
          <ColorDots label="便签颜色" colors={COLOR_FAMILIES} value={box.payload.colorTheme} onPick={(colorTheme) => store().updateBoxPayload<'note'>(box.id, { colorTheme })} />
          <hr />
        </>
      ) : null}
      {ofPaper || box.type === 'interactive' ? (
        <button type="button" data-icon="true" aria-label="打开" title="打开" onClick={() => store().openBox(box.id)}><Maximize2 size={15} aria-hidden /></button>
      ) : null}
      {ofPaper ? (
        <>
          <button type="button" title="给它写一条笔记" onClick={() => addNote(box.id)}><PencilLine size={15} aria-hidden />笔记</button>
          <button type="button" title="就选中的文字或它本身提问" onClick={() => spawnQaBranch(box, selectedIn(box.id))}><MessageCircleQuestion size={15} aria-hidden />追问</button>
          {link.map((a) => <ActionButton key={a.name} action={a} />)}
          <hr />
        </>
      ) : null}
      <Remove id={box.id} />
    </>
  );
}
