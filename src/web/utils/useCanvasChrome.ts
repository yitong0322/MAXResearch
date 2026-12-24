// The layout rules of chromeLayout fed with what is true right now: the window's width, the three sidebars, the drawers.
import { useMemo, useSyncExternalStore } from 'react';
import { isArgumentShown, useArgumentShown } from '../store/argumentSidebar';
import { useSidebarPrefs, type SidebarId, type SidebarPrefsValues } from '../store/sidebarPrefs';
import { useWorkspaceStore } from '../store/workspaceStore';
import type { Stage } from '../views/stage';
import { canvasChrome, openDrawerWidth, sidebarLimits, type CanvasChrome, type ChromeInput, type TreeSidebarState } from './chromeLayout';
import { useViewportWidth } from './sidebarLayout';

/** The argument tree and the chat are there only while a document is open; then they are shown or hidden as left. */
const treeState = (hasDocument: boolean, open: boolean): TreeSidebarState => (!hasDocument ? 'none' : open ? 'shown' : 'hidden');

type Prefs = Pick<SidebarPrefsValues, 'open' | 'width' | 'treeSidebarOpen' | 'treeSidebarWidth' | 'chatOpen' | 'chatWidth' | 'recent'>;

function chromeInput(viewportWidth: number, prefs: Prefs, hasDocument: boolean, drawerWidth: number): ChromeInput {
  return {
    viewportWidth,
    sidebarOpen: prefs.open,
    sidebarWidth: prefs.width,
    tree: treeState(hasDocument, prefs.treeSidebarOpen),
    treeWidth: prefs.treeSidebarWidth,
    chat: treeState(hasDocument, prefs.chatOpen),
    chatWidth: prefs.chatWidth,
    recent: prefs.recent,
    drawerWidth,
  };
}

function useChromeInput(): ChromeInput {
  const viewportWidth = useViewportWidth();
  const open = useSidebarPrefs((s) => s.open);
  const width = useSidebarPrefs((s) => s.width);
  const treeSidebarOpen = useArgumentShown();
  const treeSidebarWidth = useSidebarPrefs((s) => s.treeSidebarWidth);
  const hasDocument = useWorkspaceStore((s) => s.snapshot !== null);
  const drawerWidth = useWorkspaceStore((s) => openDrawerWidth(s.ui));
  const chatOpen = useSidebarPrefs((s) => s.chatOpen);
  const chatWidth = useSidebarPrefs((s) => s.chatWidth);
  const recent = useSidebarPrefs((s) => s.recent);
  return useMemo(
    () => chromeInput(viewportWidth, { open, width, treeSidebarOpen, treeSidebarWidth, chatOpen, chatWidth, recent }, hasDocument, drawerWidth),
    [viewportWidth, open, width, treeSidebarOpen, treeSidebarWidth, chatOpen, chatWidth, recent, hasDocument, drawerWidth],
  );
}

function readChromeInput(): ChromeInput {
  const workspace = useWorkspaceStore.getState();
  return chromeInput(window.innerWidth, { ...useSidebarPrefs.getState(), treeSidebarOpen: isArgumentShown() }, workspace.snapshot !== null, openDrawerWidth(workspace.ui));
}

export function useCanvasChrome(): CanvasChrome {
  const input = useChromeInput();
  return useMemo(() => canvasChrome(input), [input]);
}

/** The same, read once: for a click or a request that needs to know where things are at that moment. */
export function readCanvasChrome(): CanvasChrome {
  return canvasChrome(readChromeInput());
}

/** Calls back whenever something the layout follows may have changed: the window's width, the sidebars, what is open. */
function subscribeChrome(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  const stopPrefs = useSidebarPrefs.subscribe(onChange);
  const stopWorkspace = useWorkspaceStore.subscribe(onChange);
  return () => {
    window.removeEventListener('resize', onChange);
    stopPrefs();
    stopWorkspace();
  };
}

/** One value of the layout, for a component that is to be drawn again only when that value changes: not at every
 * step of a resize or a drag (the canvas, under App, is costly to draw). */
export function useCanvasChromeValue<T extends string | number | boolean | null>(pick: (chrome: CanvasChrome) => T): T {
  return useSyncExternalStore(subscribeChrome, () => pick(readCanvasChrome()));
}

function onResize(changed: () => void): () => void {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
}
const viewportHeight = (): number => window.innerHeight;

/** The canvas area for the views (see views/stage): as high as the window. A drawer that would leave too little beside it
 * lies over what is there. */
const stageOf = ({ canvasWidth, fitCover }: CanvasChrome, h: number): Stage => ({ w: canvasWidth - fitCover, h, cover: fitCover });

export function useStage(): Stage {
  const chrome = useCanvasChrome();
  const h = useSyncExternalStore(onResize, viewportHeight, viewportHeight);
  return useMemo(() => stageOf(chrome, h), [chrome, h]);
}

export const readStage = (): Stage => stageOf(readCanvasChrome(), viewportHeight());

/** The widest each sidebar may be dragged right now. */
export function useSidebarLimits(): Record<SidebarId, number> {
  const input = useChromeInput();
  return useMemo(() => sidebarLimits(input), [input]);
}

/** The same, read once, at the moment of a drag or a key. */
export function readSidebarLimits(): Record<SidebarId, number> {
  return sidebarLimits(readChromeInput());
}
