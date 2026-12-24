// The layout rules fed with what is true right now: the window, the three sidebars, the open drawer.
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { readCanvasChrome, readSidebarLimits, readStage, useCanvasChrome, useCanvasChromeValue, useSidebarLimits, useStage } from '../../src/web/utils/useCanvasChrome';
import { makeSampleSnapshot } from '../helpers';
import { setWindowSize } from '../helpers/windowSize';

beforeEach(() => {
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS, chatOpen: false }); // the chat has its own test below
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
});

describe('useCanvasChrome', () => {
  it('follows the window, the sidebar and the drawer; readCanvasChrome reads the same at that moment', () => {
    const { result } = renderHook(() => useCanvasChrome());
    expect(result.current.canvasWidth).toBe(1252);
    setWindowSize(1100, 700);
    expect(result.current.canvasWidth).toBe(880);
    act(() => useSidebarPrefs.getState().setOpen(false));
    expect(result.current.canvasWidth).toBe(1100);
    act(() => useWorkspaceStore.getState().setGraphView('local'));
    expect(result.current.drawerCover).toBe(436);
    act(() => useWorkspaceStore.getState().openPdfPreview('src', 1));
    expect(result.current.drawerCover).toBe(556);
    expect(readCanvasChrome()).toEqual(result.current);
  });

  it('follows the chat on the right too, there only while a document is open, which keeps its room first while it was opened last', () => {
    const { result } = renderHook(() => useCanvasChrome());
    act(() => useSidebarPrefs.getState().setChatOpen(true));
    expect(result.current.chatWidth).toBe(0); // no document: no chat
    act(() => useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot()));
    // 1512: 632 for the three, less than all of them at their narrowest: the canvas keeps what they leave
    expect(result.current).toMatchObject({ chatWidth: 280, sidebarWidth: 200, treeWidth: 200, canvasWidth: 832 });
    expect(readCanvasChrome()).toEqual(result.current);
    setWindowSize(1100, 700); // the tree, the least important, is not drawn: the canvas keeps the PDF with its gaps
    expect(result.current).toMatchObject({ chatWidth: 280, sidebarWidth: 200, tree: 'hidden', treeWidth: 0, canvasWidth: 620 });
    act(() => useSidebarPrefs.getState().setTreeSidebarOpen(true)); // asked for again: it is the most important now
    expect(result.current).toMatchObject({ treeWidth: 200, chatWidth: 280, sidebarWidth: 0 });
    const { result: value } = renderHook(() => useCanvasChromeValue((c) => c.chatWidth));
    act(() => useSidebarPrefs.getState().setChatOpen(false));
    expect([value.current, result.current.chatWidth, result.current.chat]).toEqual([0, 0, 'hidden']);
  });

  it('the argument tree on the right takes its share while a document is open, and gives it back when hidden', () => {
    const { result } = renderHook(() => useCanvasChrome());
    expect(result.current.treeWidth).toBe(0); // no document: no tree
    act(() => useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot()));
    expect(result.current).toMatchObject({ sidebarWidth: 260, treeWidth: 260, canvasWidth: 992 });
    act(() => useSidebarPrefs.getState().setTreeSidebarWidth(300));
    expect(result.current).toMatchObject({ treeWidth: 300, canvasWidth: 952 });
    act(() => useWorkspaceStore.getState().setView('tree')); // it is on the canvas then, and not beside it as well
    expect(result.current).toMatchObject({ treeWidth: 0, canvasWidth: 1252 });
    expect(readCanvasChrome()).toEqual(result.current);
    act(() => useWorkspaceStore.getState().setView('nested'));
    expect(result.current).toMatchObject({ treeWidth: 300, canvasWidth: 952 });
    act(() => useSidebarPrefs.getState().setTreeSidebarOpen(false));
    expect(result.current).toMatchObject({ treeWidth: 0, canvasWidth: 1252 });
    expect(readCanvasChrome()).toEqual(result.current);
  });

  it('every web test starts in a 1512 × 900 window', () => expect([window.innerWidth, window.innerHeight]).toEqual([1512, 900]));
});

describe('useStage: the part of the canvas the views have', () => {
  it('is between the sidebars, beside a drawer that leaves room for it, and as high as the window', () => {
    act(() => useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot()));
    const { result } = renderHook(() => useStage());
    expect(result.current).toEqual({ w: 992, h: 900, cover: 0 });
    act(() => useWorkspaceStore.getState().openPdfPreview('src_arxiv', 1));
    expect(result.current).toEqual({ w: 436, h: 900, cover: 556 });
    setWindowSize(1400, 700); // too little beside it now: it lies over what is there
    expect(result.current).toEqual({ w: 933, h: 700, cover: 0 }); // 1400 − 200 − 267 (the button of the hidden chat on the top row)
    expect(readStage()).toEqual(result.current);
    const before = result.current;
    act(() => useWorkspaceStore.getState().setSelectedBoxIds(['x']));
    expect(result.current).toBe(before);
  });
});

describe('useSidebarLimits', () => {
  it('the widest each edge may go now; readSidebarLimits reads the same at that moment', () => {
    const { result } = renderHook(() => useSidebarLimits());
    expect(result.current.documents).toBe(480); // no document: the documents alone
    act(() => useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot()));
    // less the button of the hidden chat on the top row (53)
    expect(result.current).toMatchObject({ documents: 379, tree: 319 });
    act(() => useSidebarPrefs.getState().setWidth(400));
    expect(result.current).toMatchObject({ documents: 379, tree: 200 });
    setWindowSize(1300, 800);
    expect(result.current).toMatchObject({ documents: 200, tree: 200 });
    act(() => useSidebarPrefs.getState().setTreeSidebarOpen(false));
    expect(result.current.documents).toBe(314); // the buttons of the tree and the chat on the top row: 1300 − 880 − 53 − 53
    expect(readSidebarLimits()).toEqual(result.current);
  });
});
