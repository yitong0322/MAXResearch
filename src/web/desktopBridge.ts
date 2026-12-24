// What the desktop app (the Electron shell in desktop/) needs from the page.
// Before it closes the window the shell runs `window.__maxresearchFlush()` and waits for it, so the last edit is saved.
// (In a browser tab the `pagehide` handler in App.tsx does the same, as far as a page that goes away still can.)
import { useWorkspaceStore } from './store/workspaceStore';

declare global {
  interface Window {
    /** Sends any pending change to the server; resolves when it is saved (or the save failed). */
    __maxresearchFlush?: () => Promise<void>;
  }
}

/** Saves everything, what one is still writing as well: an open field gives its text away when it is left. */
export function saveAll(): Promise<void> {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  return useWorkspaceStore.getState().flushSave();
}

/** Installs the hooks on `window`. Returns a function that removes them. */
export function installDesktopBridge(): () => void {
  window.__maxresearchFlush = saveAll;
  return () => {
    delete window.__maxresearchFlush;
  };
}
