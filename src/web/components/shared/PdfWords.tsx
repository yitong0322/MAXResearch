// The words of a PDF page, unseen over its picture, so that they can be selected and found. pdf.js puts each where the page
// has it; here they come into the order one reads them in, with room around them in which a press still means them.
import { useEffect, useRef } from 'react';
import type { TextLayer } from 'pdfjs-dist';
import { api } from '../../api/client';
import { inReadingOrder, roomAround } from '../../utils/pageWords';
import { loadPdfDocument, loadPdfjs } from '../pdf/pdfLoader';
import './words.css';

const px = (n: number) => `${Math.round(n * 100) / 100}px`;

function arrange(words: HTMLElement, spans: HTMLElement[], width: number, isUpright: boolean): void {
  const page = words.getBoundingClientRect();
  const zoom = page.width / width || 1;
  const rects = spans.map((span) => {
    const r = span.getBoundingClientRect();
    return { x: (r.left - page.left) / zoom, y: (r.top - page.top) / zoom, w: r.width / zoom, h: r.height / zoom };
  });
  words.replaceChildren(...inReadingOrder(rects).map((i) => spans[i]));
  roomAround(rects, width).forEach((room, i) => {
    const { classList, style } = spans[i];
    classList.add('nopan');
    if (!isUpright || style.getPropertyValue('--rotate')) return;
    classList.add('mx-roomy');
    // words are drawn out to the width they have on the page, and the room beside them with them
    const drawnOut = Number(style.getPropertyValue('--scale-x')) || 1;
    const across = { left: room.left, right: room.right, 'far-left': room.farLeft, 'far-right': room.farRight };
    for (const [name, n] of Object.entries(across)) style.setProperty(`--${name}`, px(n / drawnOut));
    for (const name of ['up', 'down'] as const) style.setProperty(`--${name}`, px(room[name]));
  });
}

export interface PdfWordsProps {
  sourceId: string;
  page: number;
  width: number;
  /** Called with what holds the words once they are there, and with null when they go. */
  onWords: (words: HTMLElement | null) => void;
}

export function PdfWords({ sourceId, page, width, onWords }: PdfWordsProps) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const words = document.createElement('div');
    words.className = 'mx-words';
    words.dataset.words = '';
    let layer: TextLayer | null = null;
    let gone = false;
    void (async () => {
      const doc = await loadPdfDocument(api.sourceRawUrl(sourceId));
      const [pdfjs, pdfPage] = await Promise.all([loadPdfjs(), doc.getPage(page)]);
      if (gone) return;
      const scale = width / pdfPage.getViewport({ scale: 1 }).width;
      const viewport = pdfPage.getViewport({ scale });
      words.style.setProperty('--total-scale-factor', String(scale));
      host.current?.append(words);
      layer = new pdfjs.TextLayer({ textContentSource: pdfPage.streamTextContent(), container: words, viewport });
      await layer.render();
      if (gone) return;
      const isUpright = !viewport.rotation;
      if (isUpright) Object.assign(words.style, { width: '', height: '' }); // as large as the page, not rounded
      arrange(words, layer.textDivs.filter((span) => span.textContent?.trim()), width, isUpright);
      onWords(words);
    })().catch(() => {}); // a page without words is still a page
    return () => {
      gone = true;
      layer?.cancel();
      words.remove();
      onWords(null);
    };
  }, [sourceId, page, width, onWords]);
  return <div ref={host} />;
}
