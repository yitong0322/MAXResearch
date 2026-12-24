// The PDF of a paper, through pdfjs-dist. That is imported lazily (it is large, and only needed once a PDF is shown);
// documents are cached per URL. Tests mock this module.
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { inReadingOrder } from '../../utils/pageWords';

type PdfjsModule = typeof import('pdfjs-dist');

let pdfjsPromise: Promise<PdfjsModule> | null = null;
const documents = new Map<string, Promise<PDFDocumentProxy>>();

export function loadPdfjs(): Promise<PdfjsModule> {
  pdfjsPromise ??= (async () => {
    const pdfjs = await import('pdfjs-dist');
    if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
      try {
        const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      } catch {
        /* no bundler asset support: pdfjs falls back to its fake worker */
      }
    }
    return pdfjs;
  })();
  pdfjsPromise.catch(() => {
    pdfjsPromise = null;
  });
  return pdfjsPromise;
}

/** Load (once) and cache a PDF document by URL. A failed load is not cached. */
export function loadPdfDocument(url: string): Promise<PDFDocumentProxy> {
  let doc = documents.get(url);
  if (!doc) {
    doc = loadPdfjs().then((pdfjs) => pdfjs.getDocument({ url }).promise);
    documents.set(url, doc);
    doc.catch(() => {
      if (documents.get(url) === doc) documents.delete(url);
    });
  }
  return doc;
}

export function clearPdfCache(): void {
  documents.clear();
}

/** The words of a page in the order one reads them, without drawing it; none where there is no such page. */
export async function textsOfPage(url: string, page: number): Promise<string[]> {
  const doc = await loadPdfDocument(url);
  if (page > doc.numPages) return [];
  const pdfPage = await doc.getPage(page);
  const { height } = pdfPage.getViewport({ scale: 1 });
  const texts = (await pdfPage.getTextContent()).items.flatMap((item) => ('str' in item && item.str.trim() ? [item] : []));
  const rects = texts.map(({ transform, width, height: high }) => {
    const [, , c, d, x, y] = transform as number[];
    const h = Math.hypot(c, d) || high;
    return { x, y: height - y - 0.8 * h, w: width, h };
  });
  return inReadingOrder(rects).map((i) => texts[i].str);
}
