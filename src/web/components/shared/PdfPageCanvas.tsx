// Renders one page of a stored source PDF (GET /api/sources/:id/raw) into a canvas with pdfjs-dist.
// `width` is the CSS width; the bitmap has devicePixelRatio × `sharpness` as many pixels. `crop` (fractions 0..1) shows
// part of the page, and only that part is drawn: a bitmap of the whole page would be many times as large.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { CropRect } from '../../../shared/types';
import { api } from '../../api/client';
import { PagePlaceholder } from './PagePlaceholder';
import { loadPdfDocument } from '../pdf/pdfLoader';

export interface PdfPageCanvasProps {
  sourceId: string;
  page: number;
  width: number;
  /** Height when the caller knows it beforehand; otherwise it follows from the page once that is loaded. */
  height?: number;
  crop?: CropRect | null;
  /** How many times as many pixels as at 100% (for what is shown enlarged, see useSharpness). */
  sharpness?: number;
  /** Called once the document is loaded, with its page count. */
  onDocumentLoad?: (numPages: number) => void;
  style?: CSSProperties;
  label?: string;
  /** What lies over the page, once there is one to see. */
  children?: ReactNode;
}

type Status = 'loading' | 'ready' | 'error';

interface RenderTaskLike {
  promise: Promise<unknown>;
  cancel(): void;
}

const SETTLE_MS = 150;

/** `value` once it has stopped changing: a page is not drawn again at every step of dragging a card's edge. */
function useSettled(value: number): number {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return;
    const timer = setTimeout(() => setSettled(value), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [value, settled]);
  return settled;
}

export function PdfPageCanvas({ sourceId, page, width, height, crop = null, sharpness = 1, onDocumentLoad, style, label, children }: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<Status>('loading');
  /** Height for each pixel across, as far as it is known. */
  const [shape, setShape] = useState(1.3);
  const onLoadRef = useRef(onDocumentLoad);
  onLoadRef.current = onDocumentLoad;
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const pixels = useSettled(Math.round(width * dpr * sharpness));
  const cropKey = crop ? `${crop.x},${crop.y},${crop.w},${crop.h}` : '';
  const shows = `${sourceId} ${page} ${cropKey}`;
  const drawn = useRef('');

  useEffect(() => {
    if (!sourceId || pixels <= 0) return;
    let cancelled = false;
    let task: RenderTaskLike | null = null;
    // the same page at another size: what is there stays until the new drawing is ready
    if (drawn.current !== shows) setStatus('loading');

    (async () => {
      const doc = await loadPdfDocument(api.sourceRawUrl(sourceId));
      if (cancelled) return;
      onLoadRef.current?.(doc.numPages);
      const pageNumber = Math.min(Math.max(1, Math.round(page)), doc.numPages || 1);
      const pdfPage = await doc.getPage(pageNumber);
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const { x, y, w, h } = crop ?? { x: 0, y: 0, w: 1, h: 1 };
      const base = pdfPage.getViewport({ scale: 1 });
      const across = base.width * Math.max(0.01, w);
      const down = base.height * Math.max(0.01, h);
      setShape(down / across);

      const scale = pixels / across;
      const next = document.createElement('canvas');
      next.width = pixels;
      next.height = Math.max(1, Math.round(down * scale));
      const viewport = pdfPage.getViewport({ scale, offsetX: -x * base.width * scale, offsetY: -y * base.height * scale });
      task = pdfPage.render({ canvas: next, viewport }) as unknown as RenderTaskLike;
      await task.promise;
      if (cancelled) return;
      canvas.width = next.width;
      canvas.height = next.height;
      canvas.getContext('2d')?.drawImage(next, 0, 0);
      drawn.current = shows;
      setStatus('ready');
    })().catch((err: unknown) => {
      if (cancelled || (err instanceof Error && err.name === 'RenderingCancelledException')) return;
      setStatus('error');
    });

    return () => {
      cancelled = true;
      task?.cancel();
    };
    // `shows` stands in for the source, the page and the crop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shows, pixels]);

  const cssHeight = height ?? Math.round(width * shape);
  return (
    <div
      style={{
        position: 'relative',
        width,
        height: cssHeight,
        borderRadius: 'var(--sk-radius-input)',
        overflow: 'hidden',
        background: 'var(--mx-paper)',
        boxShadow: status === 'ready' ? 'var(--sk-shadow-list)' : 'none',
        ...style,
      }}
    >
      <canvas
        ref={canvasRef}
        data-testid="pdf-page-canvas"
        data-page={page}
        aria-label={label ?? `第 ${page} 页`}
        role="img"
        style={{ width: '100%', height: '100%', display: 'block', opacity: status === 'ready' ? 1 : 0, transition: 'opacity var(--sk-duration-in-page) var(--sk-ease)' }}
      />
      {status !== 'ready' ? <PagePlaceholder failed={status === 'error'} width={width} height={cssHeight} /> : children}
    </div>
  );
}
