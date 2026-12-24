// What the model gets to read of the paper for a question or an interactive demo: the card, figure or cited paper it
// stands with, a card with the original behind it, or the page it was made for or has its words from.
import type { StorageAdapter } from '../../shared/adapters';
import { isOnPage, isWorded, wordsIn } from '../../shared/cardText';
import { cardOnPage, cardsOf, outlineOf } from '../../shared/outline';
import type { CanvasBox, InteractiveBox, PageRange, ParsedFigure, ParsedParagraph, QABox, TableData, WorkspaceSnapshot } from '../../shared/types';

type Originals = Pick<StorageAdapter, 'getParsedPaper'>;

export const words = ({ text, latex }: Pick<ParsedParagraph, 'text' | 'latex'>): string => (latex ? `$$ ${latex} $$` : text);
export const cells = (table: TableData | null): string[] => (table ? [table.columns, ...table.rows].map((row) => row.join(' | ')) : []);
const printed = ({ label, caption, structuredData, printedText }: ParsedFigure): string[] => [`${label}: ${caption}`, ...(structuredData ? cells(structuredData) : [printedText ?? ''])];

async function wordsOn(storage: Originals, sourceId: string, [first, last]: PageRange): Promise<string[]> {
  const paper = await storage.getParsedPaper(sourceId);
  const on = ({ pageNumber: page }: { pageNumber: number | null }) => page != null && first <= page && page <= last;
  return paper ? [...paper.paragraphs.filter((p) => on(p) && p.kind !== 'caption').map(words), ...paper.figures.filter(on).flatMap(printed)] : [];
}

async function materialOf(storage: Originals, box: CanvasBox): Promise<Array<string | number | null>> {
  switch (box.type) {
    case 'fold': {
      const { title, levels, paragraphs, sourceId, pages } = box.payload;
      const original = !paragraphs.length && sourceId && pages ? await wordsOn(storage, sourceId, pages) : paragraphs.map(words);
      return [title, levels.takeaway, ...levels.key.map((k) => `- ${k}`), ...original];
    }
    case 'figure_table': {
      const { label, caption, keyTakeawayZh, structuredData } = box.payload;
      return [label, caption, keyTakeawayZh, ...cells(structuredData)];
    }
    case 'citation': {
      const { paper: { meta }, abstract, comparisonWithCurrentZh } = box.payload;
      return [meta.title, meta.authors.join(', '), meta.venue, meta.year, abstract, comparisonWithCurrentZh];
    }
    default:
      return [];
  }
}

async function pageMaterial(storage: Originals, snapshot: WorkspaceSnapshot, sourceId: string, page: number): Promise<string[]> {
  const card = cardOnPage(cardsOf(outlineOf(snapshot)), sourceId, page)?.box.payload;
  const section = card ? `In the section "${card.title}"${card.levels.takeaway ? `: ${card.levels.takeaway}` : ''}` : '';
  return [`Page ${page} of the paper`, section, ...(await wordsOn(storage, sourceId, [page, page]))];
}

/** Where it stands now counts, unless the words it is about are elsewhere; where it was made only when it stands nowhere. */
export async function materialFor(storage: Originals, snapshot: WorkspaceSnapshot, box: QABox | InteractiveBox): Promise<string> {
  const find = (id: string | null | undefined) => snapshot.boxes.find((b) => b.id === id);
  const quote = box.type === 'qa' ? box.payload.quote : undefined;
  const home = find(box.homeId);
  const isInHome = quote && isOnPage(quote) && isWorded(home) && wordsIn(home, quote) !== null;
  const page = quote && isOnPage(quote) ? (isInHome ? null : quote) : home ? null : box.page;
  const about = home ?? find(box.type === 'interactive' ? box.payload.contextBoxId : quote && !isOnPage(quote) ? quote.boxId : null);
  const parts = page ? await pageMaterial(storage, snapshot, page.sourceId, page.page) : about ? await materialOf(storage, about) : [];
  return parts.filter(Boolean).join('\n');
}
