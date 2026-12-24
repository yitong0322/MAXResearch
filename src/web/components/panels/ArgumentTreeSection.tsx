// The argument tree of the open document, as the content of the sidebar on the right (see ArgumentTreeSidebar): the
// stages of the argument (问题 → 主张 → 方法 → 证据 → 局限) and what is in them, as deep as the paper goes. The section the
// window is on is lit; picking another one leads there, in whichever view is open, and the picked one can be looked at
// alone. Among the boxes and in the tree it is picked there as well, to be changed; beside its pages one reads about it.
//
// The sidebar can be hidden, so nothing that has to last is kept in here: see store/sidebarUi (folded sections, the
// picked one).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { branchOf, cardsUnder, sectionsOf, type Outline, type OutlineNode } from '../../../shared/outline';
import { outlineIn } from '../../store/paper';
import { pickSection } from '../../store/picked';
import { useSidebarUi } from '../../store/sidebarUi';
import { useSight } from '../../store/sight';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { familyVar } from '../shared/colors';

/** One level in, as in the list of documents. */
const INDENT = 16;
const store = () => useWorkspaceStore.getState();

/** A section as one line of the tree, in the order the lines are shown. */
interface Row {
  node: OutlineNode;
  depth: number;
  parentId: string | null;
  open: boolean;
  index: number;
  siblingCount: number;
}

/** The lines that are showing: every section whose ancestors are all open, parents before children. */
export function showingRows(chapters: OutlineNode[], closedIds: readonly string[]): Row[] {
  const closed = new Set(closedIds);
  const walk = (list: OutlineNode[], depth: number, parentId: string | null): Row[] =>
    list.flatMap((node, index) => {
      const open = !closed.has(node.id);
      return [{ node, depth, parentId, open, index, siblingCount: list.length }, ...(open ? walk(node.kids, depth + 1, node.id) : [])];
    });
  return walk(chapters, 0, null);
}

/** The line a section is on: its own, or that of what it is folded away in. */
function lineOf(outline: Outline, rows: Row[], id: string | null): string | null {
  if (id === null) return null;
  const path = (list: OutlineNode[]): string[] | null => {
    for (const n of list) {
      const below = n.id === id ? [] : path(n.kids);
      if (below) return [n.id, ...below];
    }
    return null;
  };
  const showing = new Set(rows.map((r) => r.node.id));
  return path(outline.chapters)?.filter((x) => showing.has(x)).pop() ?? null;
}

export function ArgumentTreeSection() {
  const outline = useWorkspaceStore(outlineIn);
  const branchId = useWorkspaceStore((s) => s.ui.branchId);
  const closedIds = useSidebarUi((s) => s.closedTreeNodeIds);
  const pickedId = useSidebarUi((s) => s.selectedTreeNodeId);
  const sightId = useSight((s) => s.sectionId);
  /** The row the keyboard is on. */
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const rowElements = useRef(new Map<string, HTMLDivElement>());

  const rows = useMemo(() => showingRows(outline?.chapters ?? [], closedIds), [outline, closedIds]);
  const litId = outline && (lineOf(outline, rows, pickedId) ?? lineOf(outline, rows, sightId));
  const branch = outline && branchId ? sectionsOf(outline).find((n) => n.id === branchId) : undefined;

  // the lit line stays in sight while one reads on
  useEffect(() => {
    if (litId) rowElements.current.get(litId)?.scrollIntoView?.({ block: 'nearest' });
  }, [litId, branchId]);

  // One stop for the Tab key: where the keyboard was, else the lit row, else the first one.
  const showing = (id: string | null): id is string => id !== null && rows.some((r) => r.node.id === id);
  const tabStopId = showing(focusedId) ? focusedId : (litId ?? rows[0]?.node.id ?? null);

  const pick = (node: OutlineNode) => {
    const { ui, snapshot, setBranch, goTo } = store();
    if (snapshot?.workspace.view === 'read') useSidebarUi.getState().setSelectedTreeNodeId(node.id);
    else pickSection(node.id);
    // while one section is looked at alone, picking another one looks at that
    if (outline && ui.branchId && !sectionsOf(branchOf(outline, ui.branchId)).some((n) => n.id === node.id)) setBranch(node.id);
    goTo({ kind: 'section', id: node.id });
  };
  const toggleOpen = (id: string) => useSidebarUi.getState().toggleTreeNodeClosed(id);
  const focusRow = (id: string | undefined) => (id ? rowElements.current.get(id)?.focus() : undefined);

  const onRowKeyDown = (e: KeyboardEvent<HTMLDivElement>, { node, open, parentId }: Row, at: number) => {
    if (e.target !== e.currentTarget) return;
    const inner = node.kids.length > 0;
    if (e.key === 'Enter' || e.key === ' ') pick(node);
    else if (e.key === 'ArrowDown') focusRow(rows[at + 1]?.node.id);
    else if (e.key === 'ArrowUp') focusRow(rows[at - 1]?.node.id);
    else if (e.key === 'Home') focusRow(rows[0]?.node.id);
    else if (e.key === 'End') focusRow(rows[rows.length - 1]?.node.id);
    else if (e.key === 'ArrowRight') {
      if (inner && !open) toggleOpen(node.id);
      else if (inner) focusRow(rows[at + 1]?.node.id);
    } else if (e.key === 'ArrowLeft') {
      if (inner && open) toggleOpen(node.id);
      else if (parentId) focusRow(parentId);
    } else return;
    e.preventDefault(); // handled here: no scrolling, and the canvas shortcuts skip it
  };

  return (
    // all of the sidebar under its title; the tree scrolls inside it
    <nav aria-label="论证脉络树" className="lib-section" style={{ flex: '1 1 0', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {branch ? (
        <div className="mx-only-now">
          <span title={branch.title}>只看 {branch.title}</span>
          <button type="button" aria-label="看全部" title="看全部" onClick={() => store().setBranch(null)}>
            <X size={14} aria-hidden />
          </button>
        </div>
      ) : null}
      {rows.length === 0 ? (
        <p className="sk-text-caption" style={{ margin: 0, padding: '2px 16px 16px', color: 'var(--sk-ink2)' }}>
          导入论文后，这里是它的论证脉络：研究问题、核心主张、方法、实验证据、局限。
        </p>
      ) : (
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 8px 12px' }}>
          {/* its keys are no keys of the canvas (React Flow's own name for that) */}
          <div role="tree" aria-label="论证脉络" className="nokey">
            {rows.map((row, at) => {
              const { node, depth, open } = row;
              const { id, title } = node;
              const inner = node.kids.length > 0;
              return (
                <div
                  key={id}
                  ref={(el) => {
                    if (el) rowElements.current.set(id, el);
                    else rowElements.current.delete(id);
                  }}
                  role="treeitem"
                  aria-selected={id === litId}
                  aria-expanded={inner ? open : undefined}
                  aria-level={depth + 1}
                  aria-posinset={row.index + 1}
                  aria-setsize={row.siblingCount}
                  tabIndex={id === tabStopId ? 0 : -1}
                  className="lib-row mx-tree-row"
                  data-strong={(depth === 0 && cardsUnder(node).length > 0) || id === pickedId}
                  style={{ paddingLeft: 6 + depth * INDENT }}
                  onClick={() => pick(node)}
                  onFocus={() => setFocusedId(id)}
                  onKeyDown={(e) => onRowKeyDown(e, row, at)}
                >
                  <span
                    aria-hidden
                    data-part="fold"
                    className="mx-tree-fold"
                    onClick={(e) => {
                      if (!inner) return; // nothing to fold: a click here picks the row like any other
                      e.stopPropagation();
                      toggleOpen(id);
                    }}
                  >
                    {inner ? open ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}
                  </span>
                  {depth === 0 ? (
                    <span data-dot aria-hidden style={{ width: 8, height: 8, flex: 'none', borderRadius: 'var(--sk-radius-pill)', background: familyVar(node.color, 'solid') }} />
                  ) : null}
                  <span className="mx-tree-name" title={title}>{title}</span>
                  {id === pickedId && id !== branchId ? (
                    <button
                      type="button"
                      className="mx-only"
                      title="只看这一支"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation();
                        store().setBranch(id);
                      }}
                    >
                      只看
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </nav>
  );
}
