// A paper on the canvas, for tests of what one sees there and does with it.
import { act, fireEvent, render } from '@testing-library/react';
import type { PaperView, TextLevel, WorkspaceSnapshot } from '../../src/shared/types';
import { PaperCanvas } from '../../src/web/components/paper/PaperCanvas';
import { usePageShapes } from '../../src/web/store/pageShapes';
import { useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { useSidebarUi } from '../../src/web/store/sidebarUi';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { setWindowSize } from './windowSize';

// The canvas between the two sidebars has its size here as well, and the row of buttons beside what is picked;
// everything else has none, as always in jsdom.
const SIZES = [['react-flow__renderer', 920, 920], ['mx-actions-at', 300, 36]] as const;
for (const [side, n] of [['offsetWidth', 1], ['offsetHeight', 2]] as const)
  Object.defineProperty(HTMLElement.prototype, side, {
    configurable: true,
    get(this: HTMLElement) {
      return SIZES.find(([name]) => this.classList.contains(name))?.[n] ?? 0;
    },
  });

export const store = () => useWorkspaceStore.getState();

/** The pieces are measured and placed, and the window has gone where it goes. */
export const settled = () => act(async () => {});

/** The paper as it was left: in this view, with so much text in it. */
export const leftIn = (paper: WorkspaceSnapshot, view: PaperView, level?: TextLevel): WorkspaceSnapshot => {
  const { workspace } = paper;
  const views = level ? { ...workspace.views, [view]: { ...workspace.views[view], level } } : workspace.views;
  return { ...paper, workspace: { ...workspace, view, views } };
};

/** Opens it. The pages are all 4:3 and the window is 1440 × 920, with 933 for the canvas between the two sidebars (the
 * argument tree gives 13 of its 260 to the button of the hidden chat on the top row). */
export async function openPaper(paper: WorkspaceSnapshot, view: PaperView = 'read', level?: TextLevel) {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  setWindowSize(1440, 920);
  useSidebarPrefs.setState({ open: true, width: 260, treeSidebarOpen: true, treeSidebarWidth: 260, chatOpen: false, recent: ['chat', 'documents', 'tree'] });
  useSidebarUi.setState({ selectedTreeNodeId: null, closedTreeNodeIds: [], renamingId: null });
  usePageShapes.setState({ ratios: { src: [0.75] }, known: { src: true } });
  store().loadSnapshot(leftIn(paper, view, level));
  return showCanvas();
}

/** The document that is open, on a new canvas: as when one comes back to it. */
export async function showCanvas() {
  const shown = render(<PaperCanvas />);
  await settled();
  return shown;
}

const numbers = (text: string) => (text.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

export function viewport() {
  const [x, y, zoom] = numbers(document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform);
  return { x, y, zoom };
}

/** A piece by the id the layout has for it; null when it is not on the canvas. */
export const piece = (id: string) => [...document.querySelectorAll<HTMLElement>('.react-flow__node')].find((el) => el.dataset.id === id) ?? null;
export const pieceIds = () => [...document.querySelectorAll<HTMLElement>('.react-flow__node')].map((el) => el.dataset.id!);

/** Where a piece is in the window, in pixels. */
export function onScreen(id: string) {
  const el = piece(id)!;
  const [x, y = 0] = numbers(el.style.transform); // jsdom writes "translate(5px)" for "translate(5px, 0px)"
  const v = viewport();
  const [left, top] = [x * v.zoom + v.x, y * v.zoom + v.y];
  return { left, top, right: left + parseFloat(el.style.width) * v.zoom, bottom: top + parseFloat(el.style.height) * v.zoom };
}

/** Takes hold of a piece near its top left corner, at `on` when only a part of it can be taken; tells where it stands. */
export function take(id: string, on: Element = piece(id)!) {
  const from = onScreen(id);
  fireEvent.pointerDown(on, { clientX: from.left + 30, clientY: from.top + 12, button: 0, isPrimary: true });
  return from;
}
export const carryTo = (clientX: number, clientY: number) => void fireEvent.pointerMove(window, { clientX, clientY, buttons: 1, isPrimary: true });
export async function letGo(clientX: number, clientY: number) {
  carryTo(clientX, clientY);
  fireEvent.pointerUp(window, { clientX, clientY, button: 0, isPrimary: true });
  await settled();
  await act(() => new Promise<void>((r) => setTimeout(r))); // the click that comes with it is swallowed until then
}
