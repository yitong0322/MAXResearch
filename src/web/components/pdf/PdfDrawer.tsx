// A page of the original at the right edge, for looking at: where a card, a figure or a word on it leads when its pages
// are not on the canvas (嵌套框, 树状图). It follows ui.pdfPreview ({ sourceId, page }) and closes with closePdfPreview().
// Marking is done in 通读, and it leads there. Mount once in the workbench, inside the canvas area: it lies 16 from that
// area's right edge, so beside the chat's sidebar and not over it, between the two rows of controls (its props).
// It is 540 wide, or less in a canvas area narrower than that and its gaps, with the page drawn to fit. The words an answer
// of 问 AI comes from light up here.
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Highlighter, X } from 'lucide-react';
import { ratioOf, usePageShapes } from '../../store/pageShapes';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { OVERLAY_GAP } from '../../utils/chromeLayout';
import { useCanvasChromeValue } from '../../utils/useCanvasChrome';
import { PAGE_WIDTH } from '../../views/readLayout';
import { PageMarks } from '../paper/PageMarks';
import { iconButton, pillButton } from '../reading/styles';
import { SourcePage } from '../shared/SourcePage';
import { GlassSurface } from '../ui/GlassSurface';
import '../shared/motion.css';
import { useLitLines } from './litWords';

/** What the page leaves of the drawer's width: 20 on either side. */
const PAGE_INSET = 40;
const store = () => useWorkspaceStore.getState();

export interface PdfDrawerProps {
  /** Where it starts and ends, from the top and the bottom of the canvas area: between the rows of controls. */
  top?: number;
  bottom?: number;
}

export function PdfDrawer({ top = OVERLAY_GAP, bottom = OVERLAY_GAP }: PdfDrawerProps = {}) {
  const preview = useWorkspaceStore((s) => s.ui.pdfPreview);
  const source = useWorkspaceStore((s) => (preview ? s.snapshot?.sources.find((x) => x.id === preview.sourceId) : undefined));
  const paper = useWorkspaceStore((s) => s.snapshot?.workspace.paper?.title);
  const ratio = usePageShapes((s) => (preview ? ratioOf(s, preview.sourceId, preview.page) : 1));
  const width = useCanvasChromeValue((c) => c.pdfWidth);
  const scroller = useRef<HTMLDivElement>(null);
  const { onWords, flash } = useLitLines(preview?.sourceId ?? null, preview?.page ?? 0, scroller);
  const [numPages, setNumPages] = useState<number | null>(null);
  useEffect(() => setNumPages(null), [preview?.sourceId]);
  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') store().closePdfPreview();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview]);

  if (!preview) return null;
  const { sourceId, page } = preview;
  const total = numPages ?? source?.pageCount ?? null;
  const go = (next: number) => {
    const clamped = Math.max(1, total ? Math.min(total, next) : next);
    if (clamped !== page) store().openPdfPreview(sourceId, clamped);
  };
  const toRead = () => {
    store().closePdfPreview();
    store().setView('read');
    store().goTo({ kind: 'page', sourceId, page });
  };

  return (
    <GlassSurface
      solid
      as="aside"
      role="dialog"
      aria-label={`原文 PDF 第 ${page} 页`}
      className="mx-slide-in-right"
      radius="card"
      style={{ position: 'absolute', top, right: OVERLAY_GAP, bottom, width, zIndex: 14, display: 'flex', flexDirection: 'column', color: 'var(--sk-ink)', fontFamily: 'var(--sk-font-family)', overflow: 'hidden' }}
    >
      <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 16px 10px', flex: 'none' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 'var(--sk-font-mini)', fontWeight: 'var(--sk-weight-mini)', color: 'var(--sk-ink3)' }}>原文 PDF</div>
          <div style={{ fontSize: 'var(--sk-font-body)', fontWeight: 'var(--sk-weight-tag)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={source?.title}>
            {source?.title ?? paper ?? '原文'}
          </div>
        </div>
        <button type="button" aria-label="关闭原文" className="sk-pressable" style={iconButton} onClick={() => store().closePdfPreview()}>
          <X size={16} aria-hidden />
        </button>
      </header>

      <div ref={scroller} className="nowheel" style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '0 20px 12px' }}>
        <div className="mx-piece mx-drawer-page" style={{ position: 'relative', width: width - PAGE_INSET, height: 'auto' }}>
          <SourcePage key={sourceId} sourceId={sourceId} page={page} width={width - PAGE_INSET} onDocumentLoad={setNumPages} onWords={onWords} />
          <PageMarks still sourceId={sourceId} page={page} size={{ w: PAGE_WIDTH, h: PAGE_WIDTH * ratio }} flash={flash} />
        </div>
      </div>

      <footer style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px 14px', flex: 'none', borderTop: '0.5px solid var(--sk-border)' }}>
        <button type="button" aria-label="上一页" className="sk-pressable" style={iconButton} disabled={page <= 1} onClick={() => go(page - 1)}>
          <ChevronLeft size={16} aria-hidden />
        </button>
        <span style={{ minWidth: 56, textAlign: 'center', fontSize: 'var(--sk-font-caption)', color: 'var(--sk-ink2)', fontVariantNumeric: 'tabular-nums' }}>
          {total ? `${page} / ${total}` : `第 ${page} 页`}
        </span>
        <button type="button" aria-label="下一页" className="sk-pressable" style={iconButton} disabled={total != null && page >= total} onClick={() => go(page + 1)}>
          <ChevronRight size={16} aria-hidden />
        </button>
        <span style={{ flex: 1 }} />
        <button type="button" title="在通读里打开这一页：划线、批注、提问" className="sk-pressable" style={pillButton('blue')} onClick={toRead}>
          <Highlighter size={13} aria-hidden />
          到通读里划线
        </button>
      </footer>
    </GlassSurface>
  );
}
