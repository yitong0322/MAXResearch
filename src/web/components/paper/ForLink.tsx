// What one can do with the link that is picked, beside its name on the line or where it is written: say what it means, turn
// it round, take it away.
import { ArrowRightLeft, Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { CanvasEdge } from '../../../shared/types';
import { findBox, useWorkspaceStore, type PickedLink } from '../../store/workspaceStore';
import type { Rect, ViewLayout } from '../../views/layout';
import { LABEL, LINK_STYLES, nameWidth, piecesOf, type Line } from '../../views/links';
import { LINK_KINDS, nameLink, sayKind, turnRound } from '../shared/linkActions';
import { ActionButton, useActionKeys, type Action } from './Action';
import { Beside } from './Beside';
import { DELETE } from './WordTools';

interface ForLinkProps { root: RefObject<HTMLElement | null>; layout: ViewLayout; lines: readonly Line[]; link: PickedLink }

const nameOf = ({ label: { x, y }, link }: Line): Rect => ((w) => ({ x: x - w / 2, y: y - LABEL.h / 2, w, h: LABEL.h }))(nameWidth(link.label));

/** Where a link without a line is written: on the card or figure `on`, or else on the piece that shows it. That may come to
 * write it a moment later. */
function useWritten(root: RefObject<HTMLElement | null>, layout: ViewLayout, id: string, on: string | null): Rect | null {
  const [at, setAt] = useState<Rect | null>(null);
  useLayoutEffect(() => {
    const look = () => {
      const piece = on === null ? undefined : piecesOf(layout).get(on);
      const shown = piece && root.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(piece.id)}"]`);
      const tag = shown && [...shown.querySelectorAll<HTMLElement>('[data-links]')].find((t) => t.dataset.links!.split('\n').includes(id));
      const found = piece ? (tag ? { x: piece.x + tag.offsetLeft, y: piece.y + tag.offsetTop, w: tag.offsetWidth, h: tag.offsetHeight } : { x: piece.x, y: piece.y, w: piece.w, h: piece.h }) : null;
      setAt((was) => (JSON.stringify(was) === JSON.stringify(found) ? was : found));
    };
    look();
    const frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  });
  return at;
}

export function ForLink({ root, layout, lines, link: { id, on } }: ForLinkProps) {
  const edge = useWorkspaceStore((s) => s.snapshot?.edges.find((e) => e.id === id));
  const line = lines.find((l) => l.id === id);
  const written = useWritten(root, layout, id, on ?? edge?.targetBoxId ?? null);
  const at = line ? nameOf(line) : written;
  const takeAway: Action = { name: '删除', title: '删除（⌫）', icon: Trash2, bare: true, keys: DELETE, act: () => useWorkspaceStore.getState().removeEdges([id]) };
  useActionKeys(root, '', edge && at ? [takeAway] : []);
  return edge && at ? <Beside at={at} label="这条连线"><Kinds root={root} edge={edge} /><ActionButton action={takeAway} /></Beside> : null;
}

function Kinds({ root, edge }: { root: RefObject<HTMLElement | null>; edge: CanvasEdge }) {
  const { id, relationType, sourceBoxId, targetBoxId } = edge;
  const ref = useRef<HTMLDivElement>(null);
  // from a figure a line only goes to the card it bears on
  const cards = useWorkspaceStore((s) => [sourceBoxId, targetBoxId].every((b) => findBox(s, b)?.type === 'fold'));
  // got at with the keyboard, one goes on with it
  useEffect(() => {
    const kinds = [...ref.current!.querySelectorAll('button')];
    if (root.current?.contains(document.activeElement)) (kinds.find((k) => k.ariaChecked === 'true') ?? kinds[0]).focus();
  }, [root]);
  return (
    <>
      <div ref={ref} role="radiogroup" aria-label="连线的种类" className="mx-kinds">
        {LINK_KINDS.map((kind) => (
          <button key={kind} type="button" role="radio" aria-checked={kind === relationType} title={LINK_STYLES[kind].means} style={{ color: LINK_STYLES[kind].text }} onClick={() => kind !== relationType && sayKind(id, kind)}>
            {LINK_STYLES[kind].label}
          </button>
        ))}
      </div>
      <OwnName edge={edge} />
      <hr />
      {cards ? <ActionButton action={{ name: '调换方向', title: '调换方向', icon: ArrowRightLeft, bare: true, act: () => turnRound(edge) }} /> : null}
    </>
  );
}

function OwnName({ edge: { id, relationType, label } }: { edge: CanvasEdge }) {
  const given = relationType === 'custom' ? (label ?? '') : '';
  const [text, setText] = useState(given);
  useEffect(() => setText(given), [given]);
  /** What one typed and has not kept yet: Enter keeps it, and so does leaving the field; Escape takes it back. */
  const typed = useRef<string | null>(null);
  const keep = () => {
    const name = typed.current?.trim();
    typed.current = null;
    if (name && name !== given) nameLink(id, name);
    else setText(given);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    e.stopPropagation();
    if (e.key === 'Enter') keep();
    else {
      typed.current = null;
      setText(given);
    }
    e.currentTarget.blur();
  };
  return (
    <input
      className="mx-own-name"
      aria-label="自己起名"
      placeholder="自己起名"
      data-named={given !== ''}
      maxLength={40}
      value={text}
      onChange={(e) => {
        typed.current = e.target.value;
        setText(e.target.value);
      }}
      onBlur={keep}
      onKeyDown={onKeyDown}
    />
  );
}
