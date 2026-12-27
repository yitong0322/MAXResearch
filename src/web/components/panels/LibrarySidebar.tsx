// The document sidebar: every document (one paper's reading canvas) and folder, in the order the user arranged them
// (like the file list of a notes app). Click a document to open it; create, rename in place and delete from the
// buttons, the menu of a row or the keyboard. Its width and which folders are closed are remembered on this computer.
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { ChevronDown, ChevronRight, Ellipsis, FilePlus, FileText, Folder, FolderOpen, FolderPlus, PanelLeftClose, Settings, X } from 'lucide-react';
import { canMove, documentIds, findNode, moveNode, placementFor, type DropWhere, type Placement } from '../../../shared/library';
import { TRASH_DAYS } from '../../../shared/safety';
import type { LibraryNode } from '../../../shared/types';
import {
  UnsavedChangesError,
  createAndOpenDocument,
  deleteDocument,
  deleteFolder,
  openDocument,
  renameDocument,
  startSession,
  type LeaveOptions,
} from '../../store/documents';
import { isIngestRunning } from '../../store/ingestActivity';
import { useLibraryStore } from '../../store/libraryStore';
import { useSidebarPrefs } from '../../store/sidebarPrefs';
import { useSidebarUi } from '../../store/sidebarUi';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { ancestorIds, dropWhere, flattenVisible, type VisibleRow } from '../../utils/libraryTree';
import { readCanvasChrome, readSidebarLimits, useCanvasChrome, useSidebarLimits } from '../../utils/useCanvasChrome';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';
import { NameField } from '../ui/NameField';
import { IconButton, Notice, PlainButton } from './controls';
import { useSaveLabel } from './saveStatus';
import { SidebarEdge } from './SidebarEdge';
import { TrashButton } from './TrashPanel';
import { withKeys } from '../../utils/platform';

const INDENT = 16;
/** Marks a drag as a row of this list. Not text: dropping a row on a text field elsewhere must not type its name. */
const ROW_DRAG_TYPE = 'application/x-maxresearch-library-node';
const HOVER_OPENS_FOLDER_MS = 600;
const END = Number.MAX_SAFE_INTEGER;

const nameOf = (node: LibraryNode) => (node.kind === 'folder' ? node.name : node.title);
/** The stores already tell the user what went wrong (the message at the top of the list). */
const alreadyReported = () => undefined;

interface Question {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger: boolean;
  onConfirm(): void;
}

/** Where the dragged row would land. `targetId` null with `end`: the empty part below the list. */
interface DropAt {
  targetId: string | null;
  where: DropWhere | 'end';
  to: Placement;
}

interface MenuAt {
  x: number;
  y: number;
  /** null: the empty part of the list. */
  targetId: string | null;
}

export interface LibrarySidebarProps {
  /** Opens the settings of the whole app: their button is a gear at the foot of the sidebar, where Obsidian has it. */
  onOpenSettings?: () => void;
  /** The settings cannot be reached now (the local service is not answering): the gear is switched off. */
  settingsDisabled?: boolean;
}

export function LibrarySidebar({ onOpenSettings, settingsDisabled = false }: LibrarySidebarProps = {}) {
  const nodes = useLibraryStore((s) => s.nodes);
  const status = useLibraryStore((s) => s.status);
  const error = useLibraryStore((s) => s.error);
  const openId = useWorkspaceStore((s) => s.snapshot?.workspace.id ?? null);
  const collapsedFolderIds = useSidebarPrefs((s) => s.collapsedFolderIds);
  const setFolderCollapsed = useSidebarPrefs((s) => s.setFolderCollapsed);
  const setWidth = useSidebarPrefs((s) => s.setWidth);
  const setOpen = useSidebarPrefs((s) => s.setOpen);
  const saveLabel = useSaveLabel();
  const saveFailed = useWorkspaceStore((s) => s.saveStatus === 'error');
  // The canvas keeps its 880, with the argument tree on the right giving way first: in a narrow window the sidebar is
  // drawn narrower than the width the user set, which stays stored for when there is room again.
  const width = useCanvasChrome().sidebarWidth;
  const maxWidth = useSidebarLimits().documents;

  // which row has its name being typed: shared, so a document made elsewhere in the window can be named here at once
  const renamingId = useSidebarUi((s) => s.renamingId);
  const setRenamingId = useSidebarUi((s) => s.setRenamingId);

  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropAt | null>(null);
  const [, redraw] = useState(0);

  const treeRef = useRef<HTMLDivElement>(null);
  const wantFocus = useRef<string | null>(null);
  /** The open document the folders were last settled for; undefined until the first one has been seen. */
  const revealedFor = useRef<string | undefined>(undefined);
  const scrolledFor = useRef<string | null>(null);
  const hover = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);

  const collapsed = useMemo(() => new Set(collapsedFolderIds), [collapsedFolderIds]);
  const rows = useMemo(() => flattenVisible(nodes, collapsed), [nodes, collapsed]);
  const shown = (id: string | null) => id !== null && rows.some((r) => r.node.id === id);
  /** The one row Tab lands on: where the keyboard was last, else the open document, else the first row. */
  const tabStopId = shown(focusedId) ? focusedId : shown(openId) ? openId : (rows[0]?.node.id ?? null);

  const rowElement = (id: string): HTMLElement | null => {
    for (const el of treeRef.current?.querySelectorAll<HTMLElement>('[data-row-id]') ?? []) if (el.dataset.rowId === id) return el;
    return null;
  };

  /** Put the keyboard on a row, also one that is only drawn after the next render. */
  const focusRow = (id: string | null) => {
    if (!id) return;
    wantFocus.current = id;
    setFocusedId(id);
    redraw((n) => n + 1);
  };

  useEffect(() => {
    const id = wantFocus.current;
    if (!id) return;
    const el = rowElement(id);
    if (el) el.focus();
    if (el || !findNode(nodes, id)) wantFocus.current = null; // else: its folder is still opening, try after the next render
  });

  // When another document is opened, open the folders around it so its row can be seen. Only then: afterwards the
  // user may close those folders again. And not for the first document this sidebar sees, which is the one the app
  // opens at start or the one already open when the sidebar is shown again: the folders stay as the user left them.
  useEffect(() => {
    if (!openId || revealedFor.current === openId || !findNode(nodes, openId)) return;
    const first = revealedFor.current === undefined;
    revealedFor.current = openId;
    if (first) return;
    for (const id of ancestorIds(nodes, openId)) if (collapsed.has(id)) setFolderCollapsed(id, false);
  }, [openId, nodes, collapsed, setFolderCollapsed]);

  useEffect(() => {
    if (!openId || scrolledFor.current === openId) return;
    const el = rowElement(openId);
    if (!el) return;
    scrolledFor.current = openId;
    el.scrollIntoView?.({ block: 'nearest' });
  });

  useEffect(
    () => () => {
      if (hover.current) clearTimeout(hover.current.timer);
      useSidebarUi.getState().setRenamingId(null);
    },
    [],
  );

  // ---- actions ----------------------------------------------------------------------------------------------

  /**
   * Run something that takes the open document off the canvas. When its changes could not be saved, the run stops
   * before anything happens: ask, and only then run it again, dropping them. (A paper that is being taken apart in
   * the document is no reason to ask: it goes on in the background.)
   */
  const leavingSaved = <T,>(run: (options?: LeaveOptions) => Promise<T>, then?: (value: T) => void) => {
    const attempt = (options?: LeaveOptions): void =>
      void run(options).then(then, (e: unknown) => {
        if (!(e instanceof UnsavedChangesError)) return; // anything else is already shown in the sidebar
        setQuestion({
          title: `「${e.title}」有改动没能保存`,
          message: '现在切换，这些改动会丢失。可以先留下，等保存成功后再切换。',
          confirmLabel: '放弃改动并切换',
          cancelLabel: '留下',
          danger: true,
          onConfirm: () => attempt({ discardUnsaved: true }),
        });
      });
    attempt();
  };

  /** Also for the document that is open: nothing happens to it, but the click calls off a switch that is still loading. */
  const requestOpen = (id: string) => leavingSaved((options) => openDocument(id, options));

  const activate = (row: VisibleRow) => {
    if (row.node.kind === 'folder') setFolderCollapsed(row.node.id, row.expanded);
    else requestOpen(row.node.id);
  };

  const newDocument = (parentFolderId: string | null) => {
    if (parentFolderId) setFolderCollapsed(parentFolderId, false);
    leavingSaved((options) => createAndOpenDocument(parentFolderId, options), setRenamingId);
  };

  const newFolder = (parentFolderId: string | null) => {
    if (parentFolderId) setFolderCollapsed(parentFolderId, false);
    setRenamingId(useLibraryStore.getState().createFolder(parentFolderId));
  };

  /** `name` null: the user gave up (Esc). */
  const endRename = (id: string, name: string | null, backToRow: boolean) => {
    setRenamingId(null);
    if (backToRow) focusRow(id);
    const node = findNode(nodes, id)?.node;
    const trimmed = name?.trim();
    if (!node || !trimmed || trimmed === nameOf(node)) return;
    if (node.kind === 'folder') useLibraryStore.getState().renameFolder(id, trimmed);
    else void renameDocument(id, trimmed).catch(alreadyReported);
  };

  /** The row that will sit where `id` is once it (and what is inside it) is gone; the one above when it is last. */
  const rowAfterRemoving = (id: string): string | null => {
    const at = rows.findIndex((r) => r.node.id === id);
    if (at < 0) return null;
    let end = at + 1;
    while (end < rows.length && rows[end].depth > rows[at].depth) end += 1;
    return rows[end]?.node.id ?? rows[at - 1]?.node.id ?? null;
  };

  const remove = (node: LibraryNode) => {
    const next = rowAfterRemoving(node.id);
    const done = node.kind === 'folder' ? deleteFolder(node.id) : deleteDocument(node.id);
    void done.then(() => {
      // the row had the keyboard and is gone: hand it to its neighbour, unless the user has moved on meanwhile
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected) focusRow(next);
    }, alreadyReported);
  };

  const requestDelete = (id: string) => {
    const node = findNode(nodes, id)?.node;
    if (!node) return;
    const going = node.kind === 'folder' ? documentIds(node.children) : [node.id];
    if (going.length === 0) return remove(node); // a folder with no document in it: nothing is lost
    const running = going.some(isIngestRunning);
    setQuestion({
      title: node.kind === 'folder' ? `删除文件夹「${node.name}」？` : `删除文档「${node.title}」？`,
      message:
        node.kind === 'folder'
          ? `里面的 ${going.length} 份文档会一起放进回收站，${TRASH_DAYS} 天内可以在侧栏下方的回收站里恢复。${running ? '其中有论文正在拆解，删除后拆解会停止。' : ''}`
          : `文档会放进回收站，${TRASH_DAYS} 天内可以在侧栏下方的回收站里恢复。${running ? '这篇论文正在拆解，删除后拆解会停止。' : ''}`,
      confirmLabel: '删除',
      danger: true,
      onConfirm: () => remove(node),
    });
  };

  const menuItems = (targetId: string | null): ContextMenuItem[] => {
    const node = targetId ? findNode(nodes, targetId)?.node : undefined;
    if (!node) {
      return [
        { label: '新建文档', onSelect: () => newDocument(null) },
        { label: '新建文件夹', onSelect: () => newFolder(null) },
      ];
    }
    const both: ContextMenuItem[] = [
      { label: '重命名', onSelect: () => setRenamingId(node.id) },
      { label: '删除', danger: true, onSelect: () => requestDelete(node.id) },
    ];
    return node.kind === 'folder'
      ? [{ label: '新建文档', onSelect: () => newDocument(node.id) }, { label: '新建文件夹', onSelect: () => newFolder(node.id) }, ...both]
      : [{ label: '打开', onSelect: () => requestOpen(node.id) }, ...both];
  };

  // ---- dragging rows ------------------------------------------------------------------------------------------

  const forgetHover = () => {
    if (hover.current) clearTimeout(hover.current.timer);
    hover.current = null;
  };

  const endDrag = () => {
    forgetHover();
    setDraggingId(null);
    setDrop(null);
  };

  /** A row of this list is being dragged (not a file from the desktop, not a page of a PDF, not another window's row). */
  const draggedRow = (e: DragEvent) => (draggingId !== null && Array.from(e.dataTransfer.types).includes(ROW_DRAG_TYPE) ? draggingId : null);

  /** The row the pointer is on. Beside a row, in the side padding of the list, counts as that row. */
  const rowUnder = (e: DragEvent): { row: VisibleRow; el: HTMLElement } | null => {
    let el = (e.target as HTMLElement).closest<HTMLElement>('[data-row-id]');
    if (!el) {
      for (const candidate of treeRef.current?.querySelectorAll<HTMLElement>('[data-row-id]') ?? []) {
        const box = candidate.getBoundingClientRect();
        if (e.clientY >= box.top && e.clientY < box.bottom) {
          el = candidate;
          break;
        }
      }
    }
    const id = el?.dataset.rowId;
    const row = rows.find((r) => r.node.id === id);
    return el && row ? { row, el } : null;
  };

  /** Where `movingId` would land if let go here. Null: it cannot go there, or it is there already. */
  const dropAt = (e: DragEvent, movingId: string, under: ReturnType<typeof rowUnder>): DropAt | null => {
    let at: DropAt | null = { targetId: null, where: 'end', to: { parentId: null, index: END } };
    if (under) {
      const box = under.el.getBoundingClientRect();
      const where = dropWhere(e.clientY - box.top, box.height, under.row);
      const to = placementFor(nodes, movingId, under.row.node.id, where);
      at = to && { targetId: under.row.node.id, where, to };
    }
    return at && moveNode(nodes, movingId, at.to) !== nodes ? at : null;
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    const movingId = draggedRow(e);
    if (!movingId) return;
    const under = rowUnder(e);

    // held over a closed folder it could go into: open the folder after a moment
    const closed = under && under.row.node.kind === 'folder' && !under.row.expanded && canMove(nodes, movingId, under.row.node.id) ? under.row.node.id : null;
    if (hover.current?.id !== closed) {
      forgetHover();
      if (closed) {
        const timer = setTimeout(() => {
          hover.current = null;
          setFolderCollapsed(closed, false);
        }, HOVER_OPENS_FOLDER_MS);
        hover.current = { id: closed, timer };
      }
    }

    const at = dropAt(e, movingId, under);
    setDrop((was) => (was && at && was.targetId === at.targetId && was.where === at.where ? was : at));
    if (!at) return; // not accepted: the browser shows that the row cannot be let go here
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    const movingId = draggedRow(e);
    if (!movingId) return;
    e.preventDefault();
    e.stopPropagation();
    const at = dropAt(e, movingId, rowUnder(e));
    endDrag();
    if (at) useLibraryStore.getState().move(movingId, at.to);
  };

  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return; // from one row to the next
    forgetHover();
    setDrop(null);
  };

  // ---- events of the list -------------------------------------------------------------------------------------

  const onContextMenu = (e: ReactMouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('input')) return; // the name field keeps the system's own menu (copy, paste)
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, targetId: target.closest<HTMLElement>('[data-row-id]')?.dataset.rowId ?? null });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    if (el.getAttribute('role') !== 'treeitem' || e.nativeEvent.isComposing) return; // not the name field, not a button
    const at = rows.findIndex((r) => r.node.id === el.dataset.rowId);
    const row = rows[at];
    if (!row) return;
    const id = row.node.id;
    const go = (index: number) => rowElement(rows[Math.max(0, Math.min(rows.length - 1, index))].node.id)?.focus();
    const command = e.metaKey || e.ctrlKey;

    if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
      const box = el.getBoundingClientRect();
      setMenu({ x: box.left + 28, y: box.bottom, targetId: id });
    } else if (e.key === 'Backspace' && command) {
      requestDelete(id);
    } else if (e.altKey && !command && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      // the keyboard's way of dragging: one place up or down among the entries of the same folder
      const index = row.index + (e.key === 'ArrowDown' ? 1 : -1);
      const moved = index >= 0 && index < row.siblingCount && useLibraryStore.getState().move(id, { parentId: row.parentId, index });
      if (moved) focusRow(id); // the row is put elsewhere in the page, which can take the keyboard off it
    } else if (command || e.altKey || e.shiftKey) {
      return;
    } else if (e.key === 'ArrowDown') {
      go(at + 1);
    } else if (e.key === 'ArrowUp') {
      go(at - 1);
    } else if (e.key === 'Home') {
      go(0);
    } else if (e.key === 'End') {
      go(rows.length - 1);
    } else if (e.key === 'ArrowRight') {
      if (row.node.kind === 'folder' && !row.expanded) setFolderCollapsed(id, false);
      else if (row.hasChildren) go(at + 1);
    } else if (e.key === 'ArrowLeft') {
      if (row.node.kind === 'folder' && row.expanded) setFolderCollapsed(id, true);
      else if (row.parentId) rowElement(row.parentId)?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      activate(row);
    } else if (e.key === 'F2') {
      setRenamingId(id);
    } else if (e.key === 'Delete') {
      requestDelete(id);
    } else {
      return;
    }
    e.preventDefault(); // handled here: no scrolling, and the canvas shortcuts skip it
  };

  // ---- drawing ------------------------------------------------------------------------------------------------

  const openParent = openId ? (findNode(nodes, openId)?.parentId ?? null) : null;
  const trouble = error ?? (status === 'error' ? '读不到文档列表' : null);

  return (
    <aside
      aria-label="文档侧栏"
      className="nokey"
      style={{
        position: 'relative',
        zIndex: 1,
        flex: 'none',
        width,
        height: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--sk-card)',
        borderRight: '0.5px solid var(--sk-border)',
      }}
    >
      {/* 24 above: its 28-high buttons centre at 38, half a pixel above the 45-high controls over the canvas (16 + 22.5) */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '24px 8px 9px 14px' }}>
        <span className="sk-text-tag" style={{ flex: 'none', color: 'var(--sk-ink2)' }}>
          文档
        </span>
        <span style={{ flex: 1, minWidth: 0, display: 'flex', paddingLeft: 6 }}>
          {saveLabel !== null && (
            <span
              role="status"
              aria-label="保存状态"
              className="sk-text-mini"
              style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: saveFailed ? 'var(--sk-danger)' : 'var(--sk-ink3)' }}
            >
              {saveLabel}
            </span>
          )}
        </span>
        <button type="button" className="lib-icon-button" aria-label="新建文档" title="新建文档" onClick={() => newDocument(openParent)}>
          <FilePlus size={16} aria-hidden />
        </button>
        <button type="button" className="lib-icon-button" aria-label="新建文件夹" title="新建文件夹" onClick={() => newFolder(null)}>
          <FolderPlus size={16} aria-hidden />
        </button>
        <button type="button" className="lib-icon-button" aria-label="收起侧栏" title="收起侧栏" onClick={() => setOpen(false)}>
          <PanelLeftClose size={16} aria-hidden />
        </button>
      </div>

      {trouble && (
        <div style={{ margin: '0 8px 6px' }}>
          <Notice
            tone="error"
            action={
              status === 'error' ? (
                <PlainButton
                  onClick={() => {
                    // the list was never read, so nothing was opened either: trying again is starting again
                    useLibraryStore.getState().clearError();
                    void startSession().catch(alreadyReported);
                  }}
                >
                  重试
                </PlainButton>
              ) : (
                <IconButton label="关闭提示" onClick={() => useLibraryStore.getState().clearError()}>
                  <X size={16} aria-hidden />
                </IconButton>
              )
            }
          >
            {trouble}
          </Notice>
        </div>
      )}

      <div
        ref={treeRef}
        role="tree"
        aria-label="文档列表"
        className="lib-tree"
        data-drop={drop?.where === 'end' ? 'end' : undefined}
        data-drag-active={draggingId !== null || undefined}
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
        // A browser announces a new row with dragenter before the first dragover, and may hold that one back:
        // answer both, or the mark comes late and a row let go right after reaching another is refused.
        onDragEnter={onDragOver}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragLeave={onDragLeave}
        onDragEnd={endDrag}
        style={{
          minHeight: 0,
          overflowY: 'auto',
          padding: '0 8px 28px',
          flex: 1,
        }}
      >
        {rows.map((row) => {
          const { node, depth } = row;
          const id = node.id;
          const name = nameOf(node);
          const folder = node.kind === 'folder';
          const indent = 6 + depth * INDENT;
          return (
            <div
              key={id}
              role="treeitem"
              aria-label={name}
              aria-level={depth + 1}
              aria-posinset={row.index + 1}
              aria-setsize={row.siblingCount}
              aria-expanded={folder ? row.expanded : undefined}
              aria-current={id === openId ? 'page' : undefined}
              data-row-id={id}
              data-holds-open={(folder && !row.expanded && openId !== null && findNode(node.children, openId) !== null) || undefined}
              data-menu-open={menu?.targetId === id || undefined}
              data-dragging={draggingId === id || undefined}
              data-drop={drop?.targetId === id ? drop.where : undefined}
              draggable={renamingId !== id}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData(ROW_DRAG_TYPE, id);
                setDraggingId(id);
                setMenu(null);
              }}
              tabIndex={id === tabStopId ? 0 : -1}
              className="lib-row"
              style={{ paddingLeft: indent, ['--lib-indent' as string]: `${indent}px` }}
              onClick={() => activate(row)}
              onFocus={() => setFocusedId(id)}
            >
              <span aria-hidden style={{ flex: 'none', width: 14, display: 'inline-grid', placeItems: 'center', color: 'var(--sk-ink3)' }}>
                {folder ? row.expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} /> : null}
              </span>
              <span aria-hidden style={{ flex: 'none', display: 'inline-grid', placeItems: 'center', opacity: 0.75 }}>
                {folder ? row.expanded ? <FolderOpen size={15} /> : <Folder size={15} /> : <FileText size={15} />}
              </span>
              {renamingId === id ? (
                <NameField initial={name} onCommit={(value, how) => endRename(id, value, how === 'enter')} onCancel={() => endRename(id, null, true)} />
              ) : (
                <>
                  <span className="sk-text-caption" title={name} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {name}
                  </span>
                  <button
                    type="button"
                    className="lib-row-more"
                    aria-label="更多操作"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation(); // not a click on the row: nothing is opened
                      const box = e.currentTarget.getBoundingClientRect();
                      setMenu({ x: box.left, y: box.bottom + 4, targetId: id });
                    }}
                  >
                    <Ellipsis size={14} aria-hidden />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* at the foot, after the list that takes the rest of the height: the 28-high buttons centre 24 + 14 = 38 above
          the bottom, on the line of the capsule along the bottom of the canvas */}
      <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 2, padding: '9px 8px 24px' }}>
        {onOpenSettings ? (
          <button type="button" className="lib-icon-button" aria-label="设置" title={withKeys('设置（⌘,）')} disabled={settingsDisabled} onClick={onOpenSettings}>
            <Settings size={16} aria-hidden />
          </button>
        ) : null}
        <TrashButton />
      </div>

      <SidebarEdge
        side="right"
        label="调整侧栏宽度"
        width={width}
        maxWidth={maxWidth}
        readDrawn={() => readCanvasChrome().sidebarWidth}
        readLimit={() => readSidebarLimits().documents}
        setWidth={setWidth}
      />

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.targetId)} onClose={() => setMenu(null)} />}
      {question && (
        <ConfirmDialog
          title={question.title}
          message={question.message}
          confirmLabel={question.confirmLabel}
          cancelLabel={question.cancelLabel}
          danger={question.danger}
          onCancel={() => setQuestion(null)}
          onConfirm={() => {
            setQuestion(null);
            question.onConfirm();
          }}
        />
      )}
    </aside>
  );
}
