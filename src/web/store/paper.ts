// The outline of the open document, worked out once for everything that is drawn from it (the canvas, the framework in
// the sidebar, the export), and the part of it that is shown: all of it, one branch, or without the kinds of marks the filter hides.
import { isOnPage, markedIn, type Marked } from '../../shared/cardText';
import { branchOf, filterOutline, outlineOf, shownBoxes, type FilterKind, type Outline } from '../../shared/outline';
import type { ArgumentTreeNode, CanvasBox, CanvasEdge, PageQuote, SourceDocument } from '../../shared/types';
import type { WorkspaceState } from './workspaceStore';

/** Makes it anew only when one of the things it is made from is another one. */
function once<From extends readonly unknown[], T>(make: (...from: From) => T) {
  let last: { from: From; made: T } | null = null;
  return (...from: From): T => {
    if (!last || from.some((f, i) => f !== last!.from[i])) last = { from, made: make(...from) };
    return last.made;
  };
}

const whole = once((boxes: CanvasBox[], treeNodes: ArgumentTreeNode[], edges: CanvasEdge[], sources: SourceDocument[], id: string, title: string) =>
  outlineOf({ boxes, treeNodes, edges, sources, workspace: { id, title } }),
);
const part = once((outline: Outline, branchId: string | null, hidden: FilterKind[]) => filterOutline(branchId ? branchOf(outline, branchId) : outline, hidden));
const painted = once((boxes: CanvasBox[], hidden: FilterKind[]) => shownBoxes(boxes, hidden));

export const outlineIn = ({ snapshot }: Pick<WorkspaceState, 'snapshot'>): Outline | null =>
  snapshot && whole(snapshot.boxes, snapshot.treeNodes, snapshot.edges, snapshot.sources, snapshot.workspace.id, snapshot.workspace.title);

/** What the canvas shows of it. */
export function shownOutlineIn(state: Pick<WorkspaceState, 'snapshot' | 'ui'>): Outline | null {
  const outline = outlineIn(state);
  return outline && part(outline, state.ui.branchId, state.ui.hidden);
}

/** Whether a branch or a filter leaves some of it out. */
export const isNarrowed = ({ ui }: Pick<WorkspaceState, 'ui'>): boolean => ui.branchId !== null || ui.hidden.length > 0;

/** The boxes whose marks are painted on words: without those of a kind the filter hides. */
export const paintedBoxesIn = ({ snapshot, ui }: Pick<WorkspaceState, 'snapshot' | 'ui'>): CanvasBox[] | undefined =>
  snapshot ? painted(snapshot.boxes, ui.hidden) : undefined;

export type PageMark = Marked & { quote: PageQuote };
const NONE: readonly PageMark[] = [];
const same = (a: readonly PageMark[], b: readonly PageMark[]) => a.length === b.length && a.every((m, i) => m.id === b[i].id && m.quote === b[i].quote && m.color === b[i].color && m.style === b[i].style);
let marks: { of: CanvasBox[] | null; pages: Map<string, PageMark[]> } = { of: null, pages: new Map() };

/** What is marked on a page of the PDF, also on cards a filter leaves out, but not of a kind it hides; the very same
 * list until that changes. */
export function marksOnPage(state: Pick<WorkspaceState, 'snapshot' | 'ui'>, sourceId: string, page: number): readonly PageMark[] {
  const boxes = paintedBoxesIn(state);
  if (!boxes) return NONE;
  if (marks.of !== boxes) {
    const pages = new Map<string, PageMark[]>();
    for (const mark of markedIn(boxes)) {
      if (!isOnPage(mark.quote)) continue;
      const key = `${mark.quote.page} ${mark.quote.sourceId}`;
      pages.set(key, [...(pages.get(key) ?? []), mark as PageMark]);
    }
    for (const [key, now] of pages) {
      const before = marks.pages.get(key);
      if (before && same(before, now)) pages.set(key, before);
    }
    marks = { of: boxes, pages };
  }
  return marks.pages.get(`${page} ${sourceId}`) ?? NONE;
}
