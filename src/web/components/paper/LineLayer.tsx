// The lines of a view, over its boxes and under its cards: the tree itself, from the pages to the card about them, from
// card to card, and from a figure to what it bears on. A press on one of those, or on its name, is for saying what it means
// (ForLink).
//
// Among the boxes and in the tree a line from card to card is faint and without its name, so that many of them do not
// crowd the view: but for those of the card that is picked, of the line that is picked and of the one the pointer is on.
// The cards at their other ends are ringed in their colour. In the whole file there are only lines between neighbours,
// and they are all clear.
import { ViewportPortal } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { pickLink } from '../../store/picked';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { Item } from '../../views/layout';
import { LINK_STYLES, type Line } from '../../views/links';
import { freeKeys } from './useCanvasKeys';
import type { Drawn } from './useDrawn';
import type { Lines } from './useLines';

/** Every line bears its name for slide.ts. */
export const citeName = (cardId: string) => `cite ${cardId}`;

/** A press on a link, or on its name wherever that is written: on the line, or on the card or figure `on`. */
export const pressLink = (id: string, on?: string) => (e: MouseEvent) => {
  if (e.detail) freeKeys(); // with the keyboard one goes on in its row (ForLink)
  pickLink(id, on);
};

/** How long a line stays clear after the pointer left it, on its way to the name, say. */
const GRACE = 300;
/** How far a ring stands off its card. */
const RING = 3;

/** The line the pointer is on, a moment longer than it is. */
function usePointed(): [string | null, (id: string | null) => void] {
  const [pointed, setPointed] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const point = (id: string | null) => {
    clearTimeout(timer.current);
    if (id) setPointed(id);
    else timer.current = setTimeout(() => setPointed(null), GRACE);
  };
  return [pointed, point];
}

export function LineLayer({ drawn: { layout, scene, view }, lines: { lines, picked, isLit, endsOf } }: { drawn: Drawn; lines: Lines }) {
  const linkId = useWorkspaceStore((s) => s.ui.link?.id);
  // cards about the same pages share a bar: that of a picked one lies over the others
  const cites = useMemo(() => [...scene.cites].sort((a, b) => Number(picked.has(a.cardId)) - Number(picked.has(b.cardId))), [scene.cites, picked]);
  const [pointed, point] = usePointed();
  const lit = (l: Line) => isLit(l.link) || l.id === pointed;
  const clear = (l: Line) => view === 'read' || lit(l);
  const rings = new Map<string, { item: Item; color: string }>();
  if (view !== 'read') for (const l of lines.filter(lit)) for (const item of endsOf(l.link)) if (!rings.has(item.id)) rings.set(item.id, { item, color: LINK_STYLES[l.link.kind].color });
  const pointing = (id: string) => ({ onPointerEnter: () => point(id), onPointerLeave: () => point(null) });
  return (
    <ViewportPortal>
      <div className="mx-lines">
        <svg width={1} height={1} aria-hidden>
          {layout.trunk?.map((d) => <path key={d} data-line={d} className="mx-trunk" d={d} />)}
          {cites.map(({ cardId, bar, d }) => (
            <g key={cardId} data-line={citeName(cardId)} className="mx-cite" data-on={picked.has(cardId)}>
              <rect x={bar.x} y={bar.y} width={bar.w} height={bar.h} rx={bar.w / 2} />
              <path d={d} strokeDasharray="2 4" strokeWidth={1.5} />
            </g>
          ))}
          {[...rings.values()].map(({ item, color }) => (
            <rect key={item.id} className="mx-end" data-end={item.id} x={item.x - RING} y={item.y - RING} width={item.w + 2 * RING} height={item.h + 2 * RING} style={{ color }} />
          ))}
          {lines.map((line) => {
            const { id, link, d, head } = line;
            const { color, dash, width } = LINK_STYLES[link.kind];
            return (
              <g key={id} data-line={id} className="mx-link" data-lit={clear(line)} style={{ color }}>
                <path d={d} strokeDasharray={dash} strokeWidth={lit(line) ? width + 1 : width} />
                <polygon points={head} />
                <path className="mx-link-hit" d={d} onClick={pressLink(id)} {...pointing(id)} />
              </g>
            );
          })}
        </svg>
        {lines.filter(clear).map(({ id, link, label }) => (
          <button key={id} type="button" data-line={id} data-on={id === linkId} className="mx-link-name" title={link.label} style={{ left: label.x, top: label.y, color: LINK_STYLES[link.kind].text }} onClick={pressLink(id)} {...pointing(id)}>
            <span>{link.label}</span>
          </button>
        ))}
      </div>
    </ViewportPortal>
  );
}
