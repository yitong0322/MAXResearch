// One view of the paper, worked out: which pieces there are and where, the lines between the cards, and the tags for
// links whose other end is too far away for a line.
import type { Outline } from '../../shared/outline';
import type { Arrangement, CanvasEdge, PaperView, Size, SourceDocument, TextLevel } from '../../shared/types';
import { boundsOf, type ViewLayout } from './layout';
import { citeLines, drawLinks, LABEL, linksOf, nameWidth, tagsOf, type CardLink, type CiteLine, type Line, type Tag } from './links';
import { nestedLayout } from './nestedLayout';
import { openedCards, readLayout } from './readLayout';
import { treeLayout } from './treeLayout';

export interface SceneInput {
  outline: Outline;
  edges: readonly CanvasEdge[];
  sources: SourceDocument[];
  view: PaperView;
  level: TextLevel;
  opened: ReadonlySet<string>;
  onlyCited: boolean;
  /** 双语对照, in 通读. */
  compare?: boolean;
  sizeOf(id: string): Size;
  ratioOf(sourceId: string, page: number): number;
  /** How the boxes stood the last time, which they keep to. */
  before?: Arrangement;
  /** 嵌套框: the card whose corner is being dragged, drawn as wide as it is dragged to. */
  resizing?: { id: string; w: number };
}

/** `lines`: those that are drawn while nothing is picked. */
export interface Scene { layout: ViewLayout; links: CardLink[]; lines: Line[]; cites: CiteLine[]; tags: Map<string, Tag[]> }

export function sceneOf({ outline, edges, view, ...input }: SceneInput): Scene {
  const folded = view === 'read' && input.level !== 'full';
  const links = linksOf(outline, edges, view, folded ? openedCards(outline, input.level, input.opened) : undefined);
  const names = new Map(links.filter((l) => !l.far).flatMap((l) => [[`${l.from} ${l.to}`, l.label], [`${l.to} ${l.from}`, l.label]]));
  const linked = (a: string, b: string) => {
    const name = names.get(`${a} ${b}`);
    return name === undefined ? 0 : nameWidth(name);
  };
  const layout = view === 'read' ? readLayout(outline, { ...input, linked }) : view === 'nested' ? nestedLayout(outline, { ...input, linked }) : treeLayout(outline, { ...input, linked });
  const lines = drawLinks(view, layout, links);
  // a line may go round the outside of everything, so it counts for how large the view is
  const written = lines.map(({ label, link }) => ((w) => ({ x: label.x - w / 2, y: label.y - LABEL.h / 2, w, h: LABEL.h }))(nameWidth(link.label)));
  return { layout: { ...layout, bounds: boundsOf([...layout.items, ...written]) }, links, lines, cites: citeLines(layout), tags: tagsOf(links) };
}
