// The lines that are drawn just now: those of the view, and those that go far from what is picked, a name in the tree with
// its cards, or from the link that is picked. Never across the whole file.
import { useMemo } from 'react';
import { useSidebarUi } from '../../store/sidebarUi';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { Item } from '../../views/layout';
import { drawLinks, piecesOf, type CardLink, type Line } from '../../views/links';
import { sectionPiece } from '../../views/places';
import type { Drawn } from './useDrawn';

const NONE: Line[] = [];

export interface Lines {
  lines: Line[];
  /** The cards and pieces that are picked. */
  picked: ReadonlySet<string>;
  /** Whether one of its two ends is picked, a figure also with the card it is told on, or the link itself. */
  isLit(link: CardLink): boolean;
  /** The pieces of its two ends that are not picked themselves. */
  endsOf(link: CardLink): Item[];
}

export function useLines(drawn: Drawn | null, selected: ReadonlySet<string>): Lines {
  const linkId = useWorkspaceStore((s) => s.ui.link?.id ?? null);
  const sectionId = useSidebarUi((s) => s.selectedTreeNodeId);
  return useMemo(() => {
    const name = drawn?.view === 'tree' && sectionId !== null ? sectionPiece(drawn.layout, sectionId) : null;
    const picked = name?.kind === 'label' ? new Set([...selected, ...name.node.cards.map((c) => c.box.id)]) : selected;
    if (!drawn) return { lines: NONE, picked, isLit: () => false, endsOf: () => [] };
    const { view, layout, scene } = drawn;
    const at = piecesOf(layout);
    const isPicked = (i: Item | undefined) => i !== undefined && (picked.has(i.id) || (i.kind === 'label' && i.node.cards.some((c) => picked.has(c.box.id))));
    const isLit = (l: CardLink) => l.id === linkId || [l.from, l.to].some((id) => picked.has(id) || isPicked(at.get(id)));
    const endsOf = (l: CardLink) => [at.get(l.from), at.get(l.to)].filter((i) => i !== undefined && !isPicked(i)) as Item[];
    return { lines: picked.size || linkId ? drawLinks(view, layout, scene.links, picked, linkId) : scene.lines, picked, isLit, endsOf };
  }, [drawn, selected, linkId, sectionId]);
}
