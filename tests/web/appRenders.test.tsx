// What makes the whole window draw again. Not every pixel of a window being resized or of a sidebar's edge being
// dragged (the documents on the left, the argument tree on the right): those change only what lies beside and over the
// canvas, and the canvas under them (React Flow with every card) must not be drawn again each time. Only the HTTP client is replaced; the canvas is the real one, wrapped to count how
// often it is drawn.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';

const drawn = vi.hoisted(() => ({ canvas: 0 }));

vi.mock('../../src/web/api/client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/web/api/client')>();
  const names = [
    'getLibrary', 'saveLibrary', 'listWorkspaces', 'getWorkspace', 'createWorkspace', 'renameWorkspace', 'deleteWorkspace', 'deleteFolder', 'getTrash', 'restoreFromTrash', 'emptyTrash', 'getBackups', 'saveSnapshot',
    'uploadPdf', 'addSourceIdentifier', 'openPaper', 'ingest', 'getPaperDictionary', 'listReadNext', 'updateReadNext', 'deleteReadNext', 'citationCard',
    'exportHtml', 'exportPdf', 'modelStatus', 'exchangeOpenRouter', 'getGlobalDictionary',
  ];
  return { ...mod, api: { ...mod.api, ...Object.fromEntries(names.map((n) => [n, vi.fn()])) } };
});

vi.mock('../../src/web/components/paper/PaperCanvas', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/web/components/paper/PaperCanvas')>();
  return {
    ...mod,
    PaperCanvas: function CountedPaperCanvas() {
      drawn.canvas += 1;
      return createElement(mod.PaperCanvas);
    },
  };
});

import { api } from '../../src/web/api/client';
import { App } from '../../src/web/App';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { makeSampleSnapshot } from '../helpers';
import { installFakeLibraryServer, layoutDoc as doc } from '../helpers/fakeLibraryServer';
import { setWindowSize } from '../helpers/windowSize';

const mocked = api as unknown as Record<string, ReturnType<typeof vi.fn>>;
const tick = (ms = 0) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useSidebarPrefs.setState(SIDEBAR_DEFAULTS);
  useLibraryStore.getState().reset();
  configureWorkspaceStore({ save: (snapshot) => api.saveSnapshot(snapshot), saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
  mocked.getPaperDictionary.mockResolvedValue({ items: [] });
  mocked.listReadNext.mockResolvedValue({ items: [] });
  mocked.ingest.mockResolvedValue(undefined);
});

/** The app with a whole paper open, once it has settled. */
async function openPaper() {
  const paper = makeSampleSnapshot();
  const server = installFakeLibraryServer(api, { documents: [{ id: paper.workspace.id, title: paper.workspace.title }], layout: [doc(paper.workspace.id)] });
  server.snapshots.set(paper.workspace.id, paper);
  render(<App />);
  await waitFor(() => expect(useWorkspaceStore.getState().snapshot?.workspace.id).toBe(paper.workspace.id));
  await tick(20);
}

describe('the canvas is not drawn again', () => {
  it('while the window is resized', async () => {
    await openPaper();
    const before = drawn.canvas;
    setWindowSize(1400, 900);
    setWindowSize(1300, 900);
    setWindowSize(1100, 800);
    expect(drawn.canvas).toBe(before);
  });

  it('while the sidebar edge is dragged, nor with a drawer open', async () => {
    await openPaper();
    act(() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'paper', tab: 'domain_term', entryId: null }));
    const before = drawn.canvas;
    act(() => useSidebarPrefs.getState().setWidth(300));
    act(() => useSidebarPrefs.getState().setWidth(340));
    setWindowSize(1300, 900);
    expect(drawn.canvas).toBe(before);
  });

  it("while the argument tree's edge is dragged", async () => {
    await openPaper();
    act(() => useWorkspaceStore.getState().setGraphView('local'));
    const before = drawn.canvas;
    act(() => useSidebarPrefs.getState().setTreeSidebarWidth(300));
    act(() => useSidebarPrefs.getState().setTreeSidebarWidth(340));
    setWindowSize(1300, 900);
    expect(drawn.canvas).toBe(before);
  });
});
