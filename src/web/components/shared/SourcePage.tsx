// One page of a source's original. Everything that shows the original goes through here.
import { PdfPageCanvas, type PdfPageCanvasProps } from './PdfPageCanvas';
import { PdfWords } from './PdfWords';

interface SourcePageProps extends Omit<PdfPageCanvasProps, 'children'> {
  /** With it the words of the page can be selected: called with what holds them once they are there, and with null when
   * they go. The same function each time. */
  onWords?: (words: HTMLElement | null) => void;
}

export function SourcePage({ onWords, ...page }: SourcePageProps) {
  return <PdfPageCanvas {...page}>{onWords ? <PdfWords sourceId={page.sourceId} page={page.page} width={page.width} onWords={onWords} /> : null}</PdfPageCanvas>;
}
