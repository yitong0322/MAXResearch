// The original words of a card, or the caption of a figure, with everything in them: what the user marked, terms,
// citations, formulas. Used by the app and by the export. And what the model writes into a card.
import { findMathSpans, toSentencePairs } from './text';
import { HIGHLIGHT_SEMANTIC_COLORS } from './types';
import type {
  BoxCitationMention, CanvasBox, CardWriting, ColorFamily, FigureTableBox, FigureWriting, FoldBox, FoldBoxPayload, FoldLevelsText, FoldParagraph, HighlightSemantic, MarkStyle, PageQuote, ParagraphKind, Quote, SentencePair,
  TermOccurrence, TextQuote, TextRange,
} from './types';
import { findLetters, findWords, lettersOf, type Found, type Letters } from './words';

/** A card or a figure with what the model wrote into it. All else in it stays as it is. */
export const written = (box: CanvasBox, writing: CardWriting | FigureWriting): CanvasBox => ({ ...box, payload: { ...box.payload, errorMessage: undefined, ...writing } }) as CanvasBox;

/** How a text is spaced, set and ended is no difference; a sign in a formula is. */
const bare = (text: string) => text.toLowerCase().replace(/[\s*`$，。；：、！？,;:!?"'“”‘’]|\.(?!\d)/g, '');

/** A card says nothing twice: a point that is in the sentence above it already, or in a point before it, is left out. */
export function withoutRepeats(levels: FoldLevelsText, stays: (point: string) => boolean = () => false): FoldLevelsText {
  const said = [bare(levels.takeaway)];
  const key = levels.key.filter((point) => {
    const text = bare(point);
    const isNew = !said.some((s) => s.includes(text));
    if (isNew) said.push(text);
    return isNew || stays(point);
  });
  return key.length === levels.key.length ? levels : { ...levels, key };
}

/** A card with the Chinese of its sentences, paragraph by paragraph. */
export const translated = (box: CanvasBox, filled: ReadonlyArray<{ paragraphIndex: number; sentences: SentencePair[] }>): CanvasBox => {
  if (box.type !== 'fold') return box;
  const sentencesOf = new Map(filled.map((f) => [f.paragraphIndex, f.sentences]));
  return { ...box, payload: { ...box.payload, paragraphs: box.payload.paragraphs.map((p, i) => ({ ...p, sentences: sentencesOf.get(i) ?? p.sentences })) } };
};

// ---------------------------------------------------------------------------
// What is marked
// ---------------------------------------------------------------------------

/** Something that is about words: a highlight in its colour, a note in that of the note; a question gives them none. */
export interface Marked {
  id: string;
  quote: Quote;
  color: ColorFamily | null;
  /** Of a highlight: whether it is one, or a line under the words. */
  style?: MarkStyle;
}

export const markedIn = (boxes: readonly CanvasBox[]): Marked[] =>
  boxes.flatMap((b): Marked[] => {
    if (b.type === 'highlight') return [{ id: b.id, quote: b.payload.quote, color: b.payload.color, style: b.payload.style ?? 'highlight' }];
    if ((b.type !== 'note' && b.type !== 'qa') || !b.payload.quote) return [];
    return [{ id: b.id, quote: b.payload.quote, color: b.type === 'note' ? b.payload.colorTheme : null }];
  });

/** What marked words mean; their colour says it. */
export const semanticOf = (color: ColorFamily | null): HighlightSemantic | null =>
  (Object.keys(HIGHLIGHT_SEMANTIC_COLORS) as HighlightSemantic[]).find((s) => HIGHLIGHT_SEMANTIC_COLORS[s] === color) ?? null;

export const isOnPage = (quote: Quote): quote is PageQuote => 'page' in quote;

/** Words of what a card says, not of its original. */
export const isWritten = (quote: Quote): quote is TextQuote & { written: true } => !isOnPage(quote) && quote.written === true;

/** What a card says, in the order of the paragraphs of words marked in it: its sentence, then its points. */
export const writtenOf = (levels: FoldLevelsText): string[] => [levels.takeaway, ...levels.key];

/** Where marked words of what a card says are in `texts` (writtenOf, as they are shown): where they were marked while the
 * words there are still the same, else where they stand first now; nowhere when they are gone. */
export function findWritten(texts: readonly string[], quote: TextQuote): TextRange[] {
  const there = quote.ranges.map(({ paragraphIndex: i, start, end }) => texts[i]?.slice(start, end) ?? '').join('');
  const same = quote.ranges.length > 0 && quote.ranges.every((r) => r.end <= (texts[r.paragraphIndex]?.length ?? -1)) && findWords([there], quote.text).length > 0 && findWords([quote.text], there).length > 0;
  return same ? quote.ranges : findWords(texts, quote.text);
}

/** Markdown as it reads: without the signs that set it, nor where a link goes. */
const unset = (text: string) => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~$\\^{}#>|]/g, '');

/** Whether marked words of what a card says are no longer in it, since it was written anew or edited. */
export const isLost = (levels: FoldLevelsText, quote: Quote): boolean =>
  isWritten(quote) && findWords(writtenOf(levels).map(unset), unset(quote.text)).length === 0;

// ---------------------------------------------------------------------------
// Where words are
// ---------------------------------------------------------------------------

/** What has words of the paper: a card its original, a figure its caption. */
export type WordedBox = FoldBox | FigureTableBox;
export const isWorded = (box: CanvasBox | undefined): box is WordedBox => box?.type === 'fold' || box?.type === 'figure_table';

const captions = new WeakMap<object, FoldParagraph[]>();
export function paragraphsIn(box: WordedBox): FoldParagraph[] {
  if (box.type === 'fold') return box.payload.paragraphs;
  const { caption, pageNumber } = box.payload;
  if (!captions.has(box.payload)) captions.set(box.payload, [{ sourceParagraphIndex: null, kind: 'caption', text: caption, pageNumber, sentences: [] }]);
  return captions.get(box.payload)!;
}

const compared = new WeakMap<FoldParagraph, Letters>();
function lettersIn(p: FoldParagraph): Letters {
  if (!compared.has(p)) compared.set(p, lettersOf(p.text));
  return compared.get(p)!;
}

/** Looked for anew only when the words or the paragraphs are others: the outline asks for all of them at every change. */
const known = new WeakMap<Quote, WeakMap<FoldParagraph[], Found | null>>();

/** Where words of a page are among those of a card or a figure: in a paragraph of that page, or in one that began on the
 * page before. Null where they are not, or where only the same word stands somewhere else. */
export function wordsIn(box: WordedBox, quote: PageQuote): Found | null {
  if (box.payload.sourceId !== quote.sourceId) return null;
  const paragraphs = paragraphsIn(box);
  const before = known.get(quote) ?? new WeakMap<FoldParagraph[], Found | null>();
  known.set(quote, before);
  if (!before.has(paragraphs)) before.set(paragraphs, look(paragraphs, quote));
  return before.get(paragraphs)!;
}

function look(paragraphs: FoldParagraph[], quote: PageQuote): Found | null {
  const here = paragraphs.flatMap((p, i) => (p.pageNumber === quote.page ? [i] : []));
  const before = paragraphs.flatMap((p, i) => (p.pageNumber === quote.page - 1 && p.kind !== 'caption' ? [i] : []));
  let best: Found | null = null;
  for (const at of before.length ? [here, [...before, ...here].sort((a, b) => a - b)] : [here]) {
    const found = findLetters(at.map((i) => lettersIn(paragraphs[i])), quote.text, quote);
    if (!found?.isSure || (best && found.share + found.near <= best.share + best.near)) continue;
    best = { ...found, ranges: found.ranges.map((r) => ({ ...r, paragraphIndex: at[r.paragraphIndex] })) };
  }
  return best;
}

/** The card that has words of a page in its original, or else the figure that has them in its caption. */
export function saidIn(boxes: readonly CanvasBox[], quote: PageQuote): WordedBox | null {
  const best = (type: WordedBox['type']) =>
    boxes.flatMap((box) => {
      const found = isWorded(box) && box.type === type ? wordsIn(box, quote) : null;
      const isHere = found && paragraphsIn(box as WordedBox)[found.ranges[0]?.paragraphIndex]?.pageNumber === quote.page;
      return found ? [{ box: box as WordedBox, is: found.share + found.near, isHere }] : [];
    }).sort((a, b) => b.is - a.is || Number(b.isHere) - Number(a.isHere))[0]?.box;
  return best('fold') ?? best('figure_table') ?? null;
}

/** Words as the original has them: with the formulas that a page has only as letters. */
export function asWritten(boxes: readonly CanvasBox[], quote: Quote): string {
  const box = isOnPage(quote) && !quote.region ? saidIn(boxes, quote) : null;
  if (!box) return quote.text;
  const paragraphs = paragraphsIn(box);
  return rangesIn(box, quote).map((r) => paragraphs[r.paragraphIndex].text.slice(r.start, r.end)).join(' ');
}

/** The same for any words, as ranges to show them by. What is framed on a page is not among them: it is no piece of text. */
export function rangesIn(box: WordedBox, quote: Quote): TextRange[] {
  if (isOnPage(quote)) return quote.region ? [] : (wordsIn(box, quote)?.ranges ?? []);
  if (quote.boxId !== box.id || quote.written) return [];
  const paragraphs = paragraphsIn(box);
  return quote.ranges.flatMap((r) => {
    const end = Math.min(r.end, paragraphs[r.paragraphIndex]?.text.length ?? 0);
    return r.start < end ? [{ ...r, end }] : [];
  });
}

/** So many letters of what stands around words are kept with them. */
const AROUND = 40;

/** Words chosen in the original or in a caption: those of their page, where that is known. */
export function quoteOf(box: WordedBox, range: TextRange): Quote {
  const { text: all, pageNumber } = paragraphsIn(box)[range.paragraphIndex];
  const text = all.slice(range.start, range.end);
  const { sourceId } = box.payload;
  if (pageNumber === null || sourceId === null) return { text, boxId: box.id, ranges: [range] };
  return { text, sourceId, page: pageNumber, rects: [], before: all.slice(Math.max(0, range.start - AROUND), range.start), after: all.slice(range.end, range.end + AROUND) };
}

// ---------------------------------------------------------------------------
// The words with everything in them
// ---------------------------------------------------------------------------

export interface TextToken {
  start: number;
  end: number;
  text: string;
  /** Inline math token (`$…$` including the dollars). */
  math: boolean;
  /** What is marked here. */
  marks: Marked[];
  term: TermOccurrence | null;
  /** True on the token that ends the term occurrence (where a micro-note capsule goes). */
  termEnd: boolean;
  citation: BoxCitationMention | null;
}

export interface MarkedSentence {
  index: number;
  start: number;
  end: number;
  en: string;
  zhAssist: string | null;
  tokens: TextToken[];
  /** Something in it is marked. */
  marked: boolean;
}

export interface MarkedParagraph {
  index: number;
  kind: ParagraphKind;
  text: string;
  latex?: string;
  pageNumber: number | null;
  sentences: MarkedSentence[];
}

const clampRange = (r: { start: number; end: number }, text: string): { start: number; end: number } | null => {
  const start = Math.max(0, Math.min(r.start, text.length));
  const end = Math.max(start, Math.min(r.end, text.length));
  return end > start ? { start, end } : null;
};

const overlaps = (a: { start: number; end: number }, s: number, e: number) => a.start < e && a.end > s;

/** Sentence pairs of a paragraph: the stored ones when they fit the text, else a fresh split. */
export function sentencesOf(para: FoldParagraph): SentencePair[] {
  const ok =
    para.sentences.length > 0 &&
    para.sentences.every((s) => s.end <= para.text.length && para.text.slice(s.start, s.end) === s.en);
  return ok ? para.sentences : toSentencePairs(para.text);
}

function markedParagraph(
  para: FoldParagraph, index: number, marked: Array<TextRange & { mark: Marked }>, termOccurrences: TermOccurrence[], citationMentions: BoxCitationMention[],
): MarkedParagraph {
  const { text } = para;
  const here = <T extends TextRange>(items: T[]) => items.flatMap((x) => {
    const r = x.paragraphIndex === index ? clampRange(x, text) : null;
    return r ? [{ x, r }] : [];
  });
  const marks = here(marked);
  const terms = here(termOccurrences);
  const cites = here(citationMentions);
  const maths = findMathSpans(text);
  const inMath = (p: number) => maths.some((m) => p > m.start && p < m.end);

  const sentences: MarkedSentence[] = sentencesOf(para).map((s, si) => {
    const cuts = new Set<number>([s.start, s.end]);
    for (const { start, end } of [...marks, ...terms, ...cites].map(({ r }) => r).concat(maths)) {
      for (const p of [start, end]) if (p > s.start && p < s.end && !inMath(p)) cuts.add(p);
    }
    const points = [...cuts].sort((a, b) => a - b);
    const tokens = points.slice(0, -1).map((start, i): TextToken => {
      const end = points[i + 1];
      const term = terms.find(({ r }) => overlaps(r, start, end));
      return {
        start,
        end,
        text: text.slice(start, end),
        math: maths.some((m) => m.start <= start && m.end >= end),
        marks: marks.filter(({ r }) => overlaps(r, start, end)).map(({ x }) => x.mark),
        term: term?.x ?? null,
        termEnd: term ? end >= term.r.end : false,
        citation: cites.find(({ r }) => overlaps(r, start, end))?.x ?? null,
      };
    });
    return { index: si, start: s.start, end: s.end, en: s.en, zhAssist: s.zhAssist, tokens, marked: tokens.some((t) => t.marks.length > 0) };
  });
  return { index, kind: para.kind, text, latex: para.latex, pageNumber: para.pageNumber, sentences };
}

/** The paragraphs of a card, or the caption of a figure, cut where what is marked, a term, a citation or a formula
 * begins and ends. */
export function paragraphsOf(box: WordedBox, marked: readonly Marked[]): MarkedParagraph[] {
  const ranges = marked.flatMap((mark) => rangesIn(box, mark.quote).map((r) => ({ ...r, mark })));
  const { termOccurrences, citationMentions } = box.type === 'fold' ? box.payload : { termOccurrences: [], citationMentions: [] };
  return paragraphsIn(box).map((p, i) => markedParagraph(p, i, ranges, termOccurrences, citationMentions));
}

/** The sentence around [start, end) of a paragraph, with the mark offsets re-based to the sentence. */
export function sentenceAround(para: FoldParagraph, start: number, end: number): { sentence: string; markStart: number; markEnd: number } {
  const sents = sentencesOf(para);
  const first = sents.find((s) => s.end > start) ?? sents[sents.length - 1];
  const last = [...sents].reverse().find((s) => s.start < end) ?? first;
  if (!first || !last) return { sentence: para.text, markStart: start, markEnd: end };
  const from = Math.min(first.start, start);
  const to = Math.max(last.end, end);
  return { sentence: para.text.slice(from, to), markStart: start - from, markEnd: end - from };
}

/** Words of the paper in their sentence, or in the sentences they run over. */
export interface InSentence {
  box: WordedBox;
  paragraphIndex: number;
  /** The first one, if it is more than one. */
  sentenceIndex: number;
  sentence: string;
}

export function inSentence(boxes: readonly CanvasBox[], quote: Quote): InSentence | null {
  const box = isOnPage(quote) ? saidIn(boxes, quote) : boxes.find((b): b is WordedBox => b.id === quote.boxId && isWorded(b));
  const [range] = box ? rangesIn(box, quote) : [];
  if (!box || !range) return null;
  const { paragraphIndex, start, end } = range;
  const paragraph = paragraphsIn(box)[paragraphIndex];
  return {
    box,
    paragraphIndex,
    sentenceIndex: Math.max(0, sentencesOf(paragraph).findIndex((s) => s.end > start)),
    sentence: sentenceAround(paragraph, start, end).sentence,
  };
}

/** Paragraphs that still need their Chinese (text paragraphs with a sentence lacking zhAssist). */
export function paragraphsMissingTranslation(payload: Pick<FoldBoxPayload, 'paragraphs'>, indexes?: Iterable<number>): number[] {
  const wanted = indexes ? new Set(indexes) : null;
  return payload.paragraphs
    .map((p, i) => ({ p, i }))
    .filter(({ p, i }) => (!wanted || wanted.has(i)) && p.kind === 'text' && p.text.trim() && (p.sentences.length === 0 || p.sentences.some((s) => s.zhAssist == null)))
    .map(({ i }) => i);
}
