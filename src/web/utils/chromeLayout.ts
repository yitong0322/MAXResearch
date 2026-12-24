// How the window is shared out between the three sidebars (on the left the documents and the argument tree of the open
// document, on the right the chat with the AI), the canvas area between them, the two rows of controls that float over
// the canvas (the top row, and the bottom row with the read-next list and the three views), and the drawers on the right
// of the canvas area. Pure: everything follows from the
// window's width and what is open.
//
// The drawers lie between the two rows, so they never take room from them: the rows keep the whole width of the
// canvas area, and only what lies between them (what the window is led to, the read-next list) keeps clear of a drawer.
import { CHAT_WIDTH, DEFAULT_RECENT, SIDEBAR_WIDTH, type SidebarId } from '../store/sidebarPrefs';
import type { UiState } from '../store/workspaceStore';
import { CANVAS_MIN_WIDTH } from './sidebarLayout';

/** Between the edge of the canvas area and whatever floats over it. */
export const OVERLAY_GAP = 16;
/** Between a floating panel and what it lies beside (a drawer, a row of controls). */
export const PANEL_GAP = 12;
/** Between the groups on a row of controls. */
export const GROUP_GAP = 12;
/** The height of a glass button on the rows: 44 (`--sk-pills-height`) and its glass edge. Measured on the page at
 * 1440: the top row and each of its buttons 45 high. What lies under a row follows
 * its measured height; this is only for a row not measured yet. */
export const CONTROL_HEIGHT = 45;
/** Where a panel dropped from the top row (导入论文, 筛选) starts, from the top of its button: a PANEL_GAP under the
 * button's glass, which is the row's full height, so on the line where the drawers and the notices start
 *: 16 + 45 + 12 = 73. */
export const POPOVER_TOP = `calc(100% + ${PANEL_GAP}px)`;
/** The paper dictionary and the local relation graph: one of them at a time. */
export const SIDE_DRAWER_WIDTH = 420;
/** The original PDF. */
export const PDF_DRAWER_WIDTH = 540;
/** The top row's page counter and tools on one line at their worst: the counter 112 (P.888 / 888), a gap of 12, and the
 * tools 478 (导入论文 107, seven round buttons of 45 with their glass edge, gaps of 8); rounded up to the ten. One of the
 * seven is model settings, which is on this row only while the documents sidebar is hidden (after the button that stands in
 * for it, a gap of 8 before it) and otherwise at the sidebar's foot: with the sidebar shown the row has those 53 to spare. */
export const TOP_ROW_MIN = 610;
/** What the window is led to keeps clear of a drawer while that leaves at least this much of the canvas area beside it.
 * With less, fitting into what is left would shrink everything to nothing. */
export const FIT_BESIDE_DRAWER_MIN = 360;
/** The button that names the open document while the sidebar is hidden. */
export const TITLE_BUTTON = { max: 320, min: 96 } as const;
/** The read-next list, which opens above its pill at the left of the bottom row. */
export const READ_NEXT_LIST = { max: 720, min: 280 } as const;
/** The column of notices beside an open drawer is never narrower than this: in a window narrower than supported it
 * lies over the drawer's edge rather than squeeze the notices to a word a line. */
export const NOTICE_COLUMN_MIN = 280;
/** A notice card at the top right of the canvas area (the progress of an import, the links that were found). */
export const NOTICE_WIDTH = 320;
/** A round icon button on a row, with its glass edge. */
export const ICON_BUTTON = 45;
/** The button on the top row that brings the argument tree back while it is hidden or has no room, with the gap of the
 * tools before it. */
export const TREE_BUTTON = ICON_BUTTON + 8;
/** The same for the chat, at the end of the top row. */
export const CHAT_BUTTON = ICON_BUTTON + 8;
/** Where the sidebars at their narrowest would leave the canvas area less than this, the least important of them is not
 * drawn (its button comes to the top row): room for the widest drawer, the original PDF, with its gap on either side. */
export const CANVAS_FLOOR = PDF_DRAWER_WIDTH + 2 * OVERLAY_GAP;
/** The button at the start of the top row that stands in for the hidden documents sidebar, at its narrowest (only its
 * icon), with the gap after it. */
export const SIDEBAR_BUTTON_MIN = ICON_BUTTON + GROUP_GAP;

/** The argument tree or the chat: shown; hidden, with a button on the top row that brings it back; or none at all,
 * while no document is open. */
export type TreeSidebarState = 'shown' | 'hidden' | 'none';

export interface ChromeInput {
  viewportWidth: number;
  sidebarOpen: boolean;
  /** The stored width of the documents sidebar. */
  sidebarWidth: number;
  tree: TreeSidebarState;
  /** The stored width of the argument tree's sidebar. */
  treeWidth: number;
  /** The chat on the right; none when not given. */
  chat?: TreeSidebarState;
  chatWidth?: number;
  /** The sidebars, the one opened last first (sidebarPrefs). */
  recent?: readonly SidebarId[];
  /** The width of the drawer open on the right of the canvas area (see openDrawerWidth); 0 with none open. */
  drawerWidth: number;
}

type SidebarInput = Omit<ChromeInput, 'drawerWidth'>;
type Widths = Record<SidebarId, number>;

const SIZES: Record<SidebarId, { min: number; max: number; default: number }> = { documents: SIDEBAR_WIDTH, tree: SIDEBAR_WIDTH, chat: CHAT_WIDTH };

/** The sidebars that are asked for, the most important first. */
function wanted(input: SidebarInput): SidebarId[] {
  const open: Widths = { documents: Number(input.sidebarOpen), tree: Number(input.tree === 'shown'), chat: Number(input.chat === 'shown') };
  const order = [...new Set([...(input.recent ?? []), ...DEFAULT_RECENT])];
  return order.filter((id) => open[id]);
}

const storedWidth = (input: SidebarInput, id: SidebarId): number => {
  const w = { documents: input.sidebarWidth, tree: input.treeWidth, chat: input.chatWidth ?? CHAT_WIDTH.default }[id];
  return Math.min(SIZES[id].max, Math.max(SIZES[id].min, w));
};

/** The sidebars that are drawn, the most important first: the first one always; each other one only while all of them
 * at their narrowest leave the canvas area CANVAS_FLOOR. What was asked for is not forgotten: with the room it comes
 * back. */
function drawnSidebars(input: SidebarInput): SidebarId[] {
  const drawn: SidebarId[] = [];
  for (const id of wanted(input)) {
    const least = [...drawn, id].reduce((n, x) => n + SIZES[x].min, 0);
    if (!drawn.length || input.viewportWidth - least >= CANVAS_FLOOR) drawn.push(id);
  }
  return drawn;
}

/** A sidebar as drawn: one asked for that has no room gives way to its button on the top row, as if hidden. */
function stateOf(state: TreeSidebarState | undefined, id: SidebarId, drawn: readonly SidebarId[]): TreeSidebarState {
  return state === 'shown' && !drawn.includes(id) ? 'hidden' : (state ?? 'none');
}

/** What the top row holds besides its page counter and tools: the buttons of sidebars that are not drawn, at their
 * narrowest. */
function rowExtra(input: SidebarInput, drawn: readonly SidebarId[]): number {
  return (
    (stateOf(input.tree, 'tree', drawn) === 'hidden' ? TREE_BUTTON : 0) +
    (stateOf(input.chat, 'chat', drawn) === 'hidden' ? CHAT_BUTTON : 0) +
    (drawn.includes('documents') ? 0 : SIDEBAR_BUTTON_MIN)
  );
}

/** What the sidebars together may take while the canvas area keeps room for the top row on one line. */
const sidebarRoom = (input: SidebarInput, drawn: readonly SidebarId[]): number => input.viewportWidth - CANVAS_MIN_WIDTH - rowExtra(input, drawn);

/** The stored widths as they are drawn (0 for a sidebar that is not there). A window too small for all of them makes
 * the least important narrower first, then the next, none below its minimum; what was chosen is not forgotten. */
export function sidebarWidths(input: SidebarInput): Widths {
  const drawn = drawnSidebars(input);
  const widths: Widths = { documents: 0, tree: 0, chat: 0 };
  for (const id of drawn) widths[id] = storedWidth(input, id);
  let excess = drawn.reduce((n, id) => n + widths[id], 0) - sidebarRoom(input, drawn);
  for (const id of [...drawn].reverse()) {
    if (excess <= 0) break;
    const cut = Math.min(excess, widths[id] - SIZES[id].min);
    widths[id] -= cut;
    excess -= cut;
  }
  return widths;
}

/** The widest each sidebar may be dragged: as far as pushes those less important than it to their narrowest; those
 * more important stand as they are drawn. */
export function sidebarLimits(input: SidebarInput): Widths {
  const drawn = drawnSidebars(input);
  const widths = sidebarWidths(input);
  const room = sidebarRoom(input, drawn);
  const limit = (id: SidebarId): number => {
    const at = drawn.indexOf(id);
    const beside = drawn.reduce((n, x, i) => (x === id ? n : n + (i < at ? widths[x] : SIZES[x].min)), 0);
    return Math.min(SIZES[id].max, Math.max(SIZES[id].min, room - beside));
  };
  return { documents: limit('documents'), tree: limit('tree'), chat: limit('chat') };
}

export interface CanvasChrome {
  /** The argument tree as drawn: in a window too narrow for it beside the others, a shown tree gives way to its button. */
  tree: TreeSidebarState;
  /** The chat as drawn, the same way. */
  chat: TreeSidebarState;
  /** As drawn; 0 while the documents sidebar is hidden, or not drawn for want of room. */
  sidebarWidth: number;
  /** As drawn; 0 unless the argument tree is shown and has room. */
  treeWidth: number;
  /** As drawn; 0 unless the chat is shown and has room. */
  chatWidth: number;
  canvasWidth: number;
  /** The original PDF's drawer as it is drawn when open: never wider than the canvas area less a gap on either side (its
   * page is drawn to fit). */
  pdfWidth: number;
  /** How much of the canvas area's right side the open drawer hides, with the gap beside it; 0 with none open. */
  drawerCover: number;
  /** How much of the right side is left to the drawer when the window is led to something: all it hides, or nothing
   * where that leaves too little to fit into. */
  fitCover: number;
  /** The width the top and the bottom row have. */
  rowWidth: number;
  /** The widest the document-name button may be; null: only its icon. */
  titleMax: number | null;
  /** The read-next list: as wide as the canvas leaves it beside an open drawer, within READ_NEXT_LIST. */
  readNextWidth: number;
  /** Where the column of notices ends, from the right of the canvas area: a panel's gap short of an open drawer, but
   * leaving the column at least NOTICE_COLUMN_MIN. */
  noticesRight: number;
}

export function canvasChrome(input: ChromeInput): CanvasChrome {
  const { viewportWidth, drawerWidth } = input;
  const drawn = drawnSidebars(input);
  const tree = stateOf(input.tree, 'tree', drawn);
  const chat = stateOf(input.chat, 'chat', drawn);
  const { documents: sidebarWidth, tree: treeWidth, chat: chatWidth } = sidebarWidths(input);
  const canvasWidth = viewportWidth - sidebarWidth - treeWidth - chatWidth;
  const rowWidth = canvasWidth - 2 * OVERLAY_GAP;
  const pdfWidth = Math.min(PDF_DRAWER_WIDTH, rowWidth);
  const drawerCover = drawerWidth === PDF_DRAWER_WIDTH ? OVERLAY_GAP + pdfWidth : drawerWidth ? OVERLAY_GAP + drawerWidth : 0;
  const fitCover = drawerCover && rowWidth - drawerCover >= FIT_BESIDE_DRAWER_MIN ? drawerCover : 0;
  // the name of the document gives way before the tools, and before the buttons of hidden sidebars
  const forTitle = rowWidth - GROUP_GAP - TOP_ROW_MIN - (tree === 'hidden' ? TREE_BUTTON : 0) - (chat === 'hidden' ? CHAT_BUTTON : 0);
  const titleMax = forTitle < TITLE_BUTTON.min ? null : Math.min(TITLE_BUTTON.max, forTitle);
  // the list starts at the left of the bottom row; with a drawer open it stops a panel's gap short of it
  const forList = drawerCover ? canvasWidth - drawerCover - OVERLAY_GAP - PANEL_GAP : rowWidth;
  const readNextWidth = Math.min(READ_NEXT_LIST.max, Math.max(READ_NEXT_LIST.min, forList));
  const noticesRight = drawerCover ? Math.min(drawerCover + PANEL_GAP, canvasWidth - OVERLAY_GAP - NOTICE_COLUMN_MIN) : OVERLAY_GAP;
  return { tree, chat, sidebarWidth, treeWidth, chatWidth, canvasWidth, pdfWidth, drawerCover, fitCover, rowWidth, titleMax, readNextWidth, noticesRight };
}

/**
 * The width of the drawer open on the right of the canvas area; 0 with none. The PDF lies over the others
 * while it is open. The global graph and the global dictionary are not drawers: they cover the whole window.
 */
export function openDrawerWidth(ui: Pick<UiState, 'pdfPreview' | 'dictionaryDrawer' | 'graphView'>): number {
  if (ui.pdfPreview) return PDF_DRAWER_WIDTH;
  if (ui.dictionaryDrawer?.scope === 'paper' || ui.graphView === 'local') return SIDE_DRAWER_WIDTH;
  return 0;
}
