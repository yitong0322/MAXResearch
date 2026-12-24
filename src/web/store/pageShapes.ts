// The shape of every page of the original, read from the file itself: the views leave room for a page before it is drawn.
import { create } from 'zustand';
import type { SourceDocument } from '../../shared/types';
import { api } from '../api/client';
import { loadPdfDocument } from '../components/pdf/pdfLoader';

export interface PageShapes {
  /** Height for a width of 1, page by page; where there are fewer than pages, the last one holds for the rest. */
  ratios: Record<string, number[]>;
  /** Files whose shapes will not change any more, because they were read or cannot be. */
  known: Record<string, true>;
}

export const usePageShapes = create<PageShapes>()(() => ({ ratios: {}, known: {} }));

/** US Letter, as most conferences have it, until the file says otherwise. */
const USUAL = 11 / 8.5;

export function ratioOf({ ratios }: PageShapes, sourceId: string, page: number): number {
  const list = ratios[sourceId];
  return list?.[page - 1] ?? list?.[list.length - 1] ?? USUAL;
}

export const shapesKnown = ({ known }: PageShapes, sources: readonly SourceDocument[]): boolean => sources.every((s) => !s.pageCount || known[s.id]);

async function read({ id }: SourceDocument): Promise<number[]> {
  const doc = await loadPdfDocument(api.sourceRawUrl(id));
  const pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)));
  return pages.map((p) => {
    const { width, height } = p.getViewport({ scale: 1 });
    return height / width;
  });
}

const reading = new Map<string, Promise<void>>();

export function loadPageShapes(source: SourceDocument): Promise<void> {
  if (!source.pageCount || usePageShapes.getState().known[source.id]) return Promise.resolve();
  const running = reading.get(source.id);
  if (running) return running;
  const done = read(source)
    .catch(() => [] as number[])
    .then((ratios) => {
      reading.delete(source.id);
      usePageShapes.setState((s) => ({ ratios: { ...s.ratios, [source.id]: ratios }, known: { ...s.known, [source.id]: true } }));
    });
  reading.set(source.id, done);
  return done;
}
