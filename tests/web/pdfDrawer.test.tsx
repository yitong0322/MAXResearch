import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';
import { setWindowSize } from '../helpers/windowSize';

const { api, ApiClientError, loader } = vi.hoisted(() => {
  class ApiClientError extends Error {}
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale, scale }),
    render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
    streamTextContent: () => null,
  };
  return {
    ApiClientError,
    api: {
      sourceRawUrl: (s: string) => `/api/sources/${s}/raw`,
      getGlobalDictionary: vi.fn(async () => ({ items: [] })),
      listWorkspaces: vi.fn(async () => ({ workspaces: [] })),
    },
    loader: {
      loadPdfDocument: vi.fn(async () => ({ numPages: 5, getPage: vi.fn(async () => page) })),
      clearPdfCache: vi.fn(),
    },
  };
});
vi.mock('../../src/web/api/client', () => ({ api, ApiClientError }));
vi.mock('../../src/web/components/pdf/pdfLoader', () => loader);

import { PdfDrawer } from '../../src/web/components/pdf/PdfDrawer';
import type { PageQuote } from '../../src/shared/types';
import { useKnowledgeStore } from '../../src/web/store/knowledgeStore';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';

const I = SAMPLE_IDS;
const ws = () => useWorkspaceStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS, chatOpen: false }); // the chat on the right: chromeLayout.test.ts
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  ws().reset();
  ws().loadSnapshot(makeSampleSnapshot());
  useKnowledgeStore.setState({ workspaceId: 'ws_sample', paperItems: [], readNext: [], status: 'ready', error: null });
});

async function openAt(page: number) {
  const r = render(<PdfDrawer />);
  act(() => ws().openPdfPreview(I.source, page));
  const dialog = await screen.findByRole('dialog', { name: `原文 PDF 第 ${page} 页` });
  await waitFor(() => expect(within(dialog).getByText(`${page} / 5`)).toBeInTheDocument());
  return { ...r, dialog };
}

describe('PdfDrawer: where it lies', () => {
  it('between the two rows it is given, at the right edge, under the notices', async () => {
    render(<PdfDrawer top={72} bottom={128} />);
    act(() => ws().openPdfPreview(I.source, 1));
    const dialog = await screen.findByRole('dialog', { name: '原文 PDF 第 1 页' });
    // in the canvas area (App puts it there), so beside the chat on the right, not over it
    expect([dialog.style.position, dialog.style.top, dialog.style.bottom, dialog.style.right]).toEqual(['absolute', '72px', '128px', '16px']);
    expect([dialog.style.width, dialog.style.zIndex]).toEqual(['540px', '14']);
  });

  it('never wider than the canvas area less its gaps, the page drawn to fit, in a window narrower than supported', async () => {
    setWindowSize(700, 900); // the documents at 200 and the argument tree giving way: the canvas area is 500
    render(<PdfDrawer />);
    act(() => ws().openPdfPreview(I.source, 1));
    const dialog = await screen.findByRole('dialog', { name: '原文 PDF 第 1 页' });
    expect(dialog.style.width).toBe('468px');
    await waitFor(() => expect(within(dialog).getByTestId('pdf-page-canvas').parentElement!.style.width).toBe('428px')); // 20 inside on either side
  });

  it('16 from the edges of the canvas area when it is given no rows', async () => {
    render(<PdfDrawer />);
    act(() => ws().openPdfPreview(I.source, 1));
    const dialog = await screen.findByRole('dialog', { name: '原文 PDF 第 1 页' });
    expect([dialog.style.top, dialog.style.bottom, dialog.style.right]).toEqual(['16px', '16px', '16px']);
  });
});

describe('PdfDrawer', () => {
  it('renders nothing until a preview is requested', () => {
    const { container } = render(<PdfDrawer />);
    expect(container).toBeEmptyDOMElement();
  });

  it('loads the stored original and pages through it', async () => {
    const { dialog } = await openAt(1);
    expect(loader.loadPdfDocument).toHaveBeenCalledWith('/api/sources/src_arxiv/raw');
    expect(within(dialog).getByRole('button', { name: '上一页' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: '下一页' }));
    expect(ws().ui.pdfPreview).toEqual({ sourceId: I.source, page: 2 });
    act(() => ws().openPdfPreview(I.source, 5));
    expect(within(dialog).getByRole('button', { name: '下一页' })).toBeDisabled();
  });

  it('shows what is marked on a page, to be looked at', async () => {
    ws().change((s) => ({
      ...s,
      boxes: s.boxes.map((b) => (b.id === I.highlight && b.type === 'highlight' ? { ...b, payload: { ...b.payload, quote: { ...(b.payload.quote as PageQuote), rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.02 }] } } } : b)),
    }));
    const { dialog } = await openAt(1);
    expect([...dialog.querySelectorAll('[data-over="multiply"] path')].map((p) => p.getAttribute('fill'))).toEqual(['var(--sk-yellow-mid)']);
    act(() => ws().openPdfPreview(I.source, 2)); // words of a note, and a piece of the figure that is framed
    expect([...dialog.querySelectorAll('[data-over="multiply"] path')].map((p) => p.getAttribute('fill'))).toEqual(['var(--sk-blue-mid)']);
    expect(dialog.querySelectorAll('.mx-page-frame')).toHaveLength(1);
    expect(within(dialog).queryByRole('button', { name: /「|框出/ })).toBeNull();
  });

  it('leads to the same page in 通读, where one can mark it', async () => {
    act(() => ws().setView('nested'));
    const { dialog } = await openAt(2);
    fireEvent.click(within(dialog).getByRole('button', { name: '到通读里划线' }));
    expect(ws().snapshot!.workspace.view).toBe('read');
    expect(ws().ui.goTo).toMatchObject({ kind: 'page', sourceId: I.source, page: 2 });
    expect(ws().ui.pdfPreview).toBeNull();
  });

  it('closes with Escape and the close button', async () => {
    await openAt(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(ws().ui.pdfPreview).toBeNull();
    act(() => ws().openPdfPreview(I.source, 1));
    fireEvent.click(await screen.findByRole('button', { name: '关闭原文' }));
    expect(ws().ui.pdfPreview).toBeNull();
  });
});
