// 问 AI on the server: what a question about papers is answered from, the pages for it where a paper is too long to
// give the model all of it (the fast model picks them from a list of all pages, and the words of the question point to
// some; neither failing stops the answer), and the answer, streamed by the strong model.
import { z } from 'zod';
import type { ModelGatewayAdapter, StorageAdapter } from '../../shared/adapters';
import type { AskExcerpt, AskScope } from '../../shared/ask';
import { cardOnPage, cardsOf, outlineOf, sectionsOf, type Outline, type OutlineCard, type OutlineNode, type PageRange } from '../../shared/outline';
import { extractAndValidateJson } from '../../shared/schemas';
import { findMathSpans, splitSentences } from '../../shared/text';
import type { ChatImage, ChatMessage, ParsedFigure, ParsedPaper, ParsedParagraph, WorkspaceSnapshot } from '../../shared/types';
import { isCjk } from '../../shared/words';
import { ApiError } from '../http';
import { cells, words } from './material';
import { paperTitleOf } from './paperContext';
import { ASK_PICK_SYSTEM_PROMPT, ASK_SYSTEM_PROMPT, MAX_ASK_PICKS } from './prompts';

/** A paper of the question: its number as the scope counts them, its title, the names of its cards and figures. */
export interface AskPaper {
  documentId: string;
  number: number;
  title: string;
  cards: Map<string, string>;
}

export interface AskMaterial {
  papers: AskPaper[];
  /** Everything the question may be answered from, in the order of the papers. */
  excerpts: AskExcerpt[];
  /** The works an excerpt cites, as the reference list has them. */
  cites: ReadonlyMap<AskExcerpt, readonly string[]>;
}

/** A question and its answer before this one, for a question that goes on from it. */
export interface Earlier {
  question: string;
  answer: string;
}

export interface AskInput {
  question: string;
  before?: Earlier[];
  /** Files the user sent with it: the words of documents, and pictures. */
  sent?: Sent;
}

/** Files sent with a message of the chat, as the model is given them. */
export interface Sent {
  /** The words of the documents, each under its name, already cut to the limits; '' when there are none. */
  text: string;
  images: ChatImage[];
  /** One line saying what was sent, for a call that is not given the files themselves. */
  note: string;
}

export const SENT_RULE =
  'The user also sent files with the question (their words below, pictures attached). What you take from them is not from the paper: write it after <outside>, unless an excerpt says the same.';

/** How much the model is given at most, in tokens as `sizeOf` counts them: all of the papers, or what is picked. */
export interface AskLimits {
  whole: number;
  picked: number;
}
export const ASK_LIMITS: AskLimits = { whole: 24_000, picked: 12_000 };

const MAX_EXCERPT_CHARS = 400;
/** Of a reference: who, what and when come first. */
const MAX_REFERENCE_CHARS = 240;
const MAX_REFERENCES = 60;
const INDEX_CHARS = 24_000;
const MAX_INDEX_LINES = 600;
/** Excerpts of a card without pages that are looked at as one. */
const MAX_UNIT_PIECES = 6;

type Read = Pick<StorageAdapter, 'getWorkspaceSnapshot' | 'getParsedPaper'>;

/** About how many tokens a text is: a Chinese character is one, four other letters are one. */
export function sizeOf(text: string): number {
  let cjk = 0;
  let all = 0;
  for (const letter of text) {
    all += 1;
    if (isCjk(letter)) cjk += 1;
  }
  return cjk + Math.ceil((all - cjk) / 4);
}

/** A paragraph in pieces short enough to point at, cut where its sentences (or the rows of a table) end, and never inside
 * a formula. */
export function piecesOf(text: string): string[] {
  let rest = text.trim();
  const out: string[] = [];
  while (rest.length > MAX_EXCERPT_CHARS) {
    const formulas = findMathSpans(rest);
    const inFormula = (at: number) => formulas.find((f) => f.start < at && at < f.end);
    const marks = [...rest.matchAll(/[。！？；\n]/g)].map((m) => m.index + 1).filter((at) => !inFormula(at));
    const ends = [...splitSentences(rest).map((s) => s.end), ...marks].filter((at) => at <= MAX_EXCERPT_CHARS);
    let cut = Math.max(-1, ...ends);
    if (cut < MAX_EXCERPT_CHARS / 3) cut = inFormula(MAX_EXCERPT_CHARS)?.end ?? MAX_EXCERPT_CHARS;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** The cards under a section of the argument, or the card that stands as one; null when it is not there. */
function cardsUnder(outline: Outline, id: string): OutlineCard[] | null {
  const section = sectionsOf(outline).find((n) => n.id === id);
  const walk = (n: OutlineNode): OutlineCard[] => [...n.cards, ...n.kids.flatMap(walk)];
  if (section) return walk(section);
  const card = outline.loose.cards.find((c) => c.box.id === id);
  return card ? [card] : null;
}

/** The pages of cards that have no words of the file themselves: the user's own. */
const pagesMeant = (cards: OutlineCard[]): PageRange[] => cards.flatMap((c) => (c.pages && !c.box.payload.paragraphs.some((p) => p.sourceParagraphIndex !== null) ? [c.pages] : []));

/** Whether a paragraph of a file is one that some of `cards` were made from, or on a page they are for. */
function keptBy(cards: OutlineCard[]): (p: ParsedParagraph) => boolean {
  const indices = new Set(cards.flatMap((c) => c.box.payload.paragraphs.flatMap((p) => p.sourceParagraphIndex ?? [])));
  const pages = pagesMeant(cards);
  return (p) => indices.has(p.index) || (p.pageNumber !== null && pages.some(([a, b]) => a <= p.pageNumber! && p.pageNumber! <= b));
}

/** Whether a figure stands with one of `cards`, or is on a page they are for. */
function shownBy(cards: OutlineCard[]): (f: ParsedFigure) => boolean {
  const ids = new Set(cards.flatMap((c) => c.extras.flatMap((e) => (e.type === 'figure_table' ? (e.payload.figureId ?? []) : []))));
  const pages = pagesMeant(cards);
  return (f) => ids.has(f.id) || (f.pageNumber !== null && pages.some(([a, b]) => a <= f.pageNumber! && f.pageNumber! <= b));
}

/** What a paper cites in each paragraph, as its reference list has it. */
function citedIn({ citationMentions, references }: ParsedPaper): Map<number, string[]> {
  const entries = new Map(references.map((r) => [r.index, `[${r.index}] ${oneLine(r.rawText, MAX_REFERENCE_CHARS)}`]));
  const out = new Map<number, string[]>();
  for (const { paragraphIndex, referenceIndexes } of citationMentions)
    out.set(paragraphIndex, [...(out.get(paragraphIndex) ?? []), ...referenceIndexes.flatMap((n) => entries.get(n) ?? [])]);
  return out;
}

async function paperExcerpts(storage: Read, snapshot: WorkspaceSnapshot, sectionId: string | null, cites: Map<AskExcerpt, readonly string[]>): Promise<AskExcerpt[]> {
  const documentId = snapshot.workspace.id;
  const outline = outlineOf(snapshot);
  const all = cardsOf(outline);
  const only = sectionId ? cardsUnder(outline, sectionId) : null;
  const out: AskExcerpt[] = [];
  let read = false;
  for (const { id: sourceId } of snapshot.sources) {
    const parsed = await storage.getParsedPaper(sourceId);
    if (!parsed) continue;
    read = true;
    const holder = new Map<number, string>();
    for (const c of all) {
      if (c.box.payload.sourceId !== sourceId) continue;
      for (const p of c.box.payload.paragraphs) if (p.sourceParagraphIndex !== null && !holder.has(p.sourceParagraphIndex)) holder.set(p.sourceParagraphIndex, c.box.id);
    }
    const ofFile = only?.filter((c) => c.box.payload.sourceId === sourceId);
    const isKept = ofFile ? keptBy(ofFile) : () => true;
    const isShown = ofFile ? shownBy(ofFile) : () => true;
    const cited = citedIn(parsed);
    // the figures come after the words of their page; words without a page stay behind those before them
    const found: Array<{ at: number; excerpt: AskExcerpt }> = [];
    const add = (at: number, page: number | null, cardId: string | undefined, texts: string[], works: string[] = []) => {
      for (const text of texts.flatMap(piecesOf)) {
        const excerpt: AskExcerpt = { documentId, sourceId, page, ...(cardId ? { cardId } : {}), text };
        found.push({ at, excerpt });
        if (works.length) cites.set(excerpt, works);
      }
    };
    let at = 0;
    for (const p of parsed.paragraphs) {
      at = Math.max(at, p.pageNumber ?? 0);
      // a heading says nothing of its own, and a caption comes with its figure
      if (p.kind === 'heading' || p.kind === 'caption' || !isKept(p)) continue;
      const cardId = holder.get(p.index) ?? (p.pageNumber !== null ? cardOnPage(all, sourceId, p.pageNumber)?.box.id : undefined);
      add(at, p.pageNumber, cardId, [words(p)], cited.get(p.index));
    }
    for (const f of parsed.figures.filter(isShown)) {
      const box = snapshot.boxes.find((b) => b.type === 'figure_table' && b.payload.sourceId === sourceId && b.payload.figureId === f.id);
      const inside = f.structuredData ? cells(f.structuredData).join('\n') : (f.printedText ?? '');
      add(f.pageNumber ?? Infinity, f.pageNumber, box?.id, [f.caption ? `${f.label}: ${f.caption}` : '', inside]);
    }
    out.push(...found.sort((a, b) => (a.at === b.at ? 0 : a.at - b.at)).map((f) => f.excerpt));
  }
  if (read) return out;
  // nothing of a file was read: what the cards keep of it
  for (const c of only ?? all) {
    for (const p of c.box.payload.paragraphs) {
      for (const text of piecesOf(words(p))) out.push({ documentId, sourceId: c.box.payload.sourceId, page: p.pageNumber, cardId: c.box.id, text });
    }
  }
  return out;
}

/** What the papers of a question say, each in its turn; a section narrows the paper it is in. */
export async function askMaterial(storage: Read, scope: AskScope): Promise<AskMaterial> {
  const papers: AskPaper[] = [];
  const excerpts: AskExcerpt[] = [];
  const cites = new Map<AskExcerpt, readonly string[]>();
  for (const [i, documentId] of scope.documentIds.entries()) {
    const snapshot = await storage.getWorkspaceSnapshot(documentId);
    if (!snapshot) continue;
    const cards = cardsOf(outlineOf(snapshot));
    const figures = snapshot.boxes.flatMap((b): Array<[string, string]> => (b.type === 'figure_table' ? [[b.id, b.payload.label]] : []));
    papers.push({ documentId, number: i + 1, title: paperTitleOf(snapshot), cards: new Map([...cards.map((c): [string, string] => [c.box.id, c.box.payload.title]), ...figures]) });
    excerpts.push(...(await paperExcerpts(storage, snapshot, scope.sectionId, cites)));
  }
  if (!papers.length) throw new ApiError('NOT_FOUND', `Paper ${scope.documentIds.join(', ')} not found`);
  return { papers, excerpts, cites };
}

// ---------------------------------------------------------------------------
// The pages for a question
// ---------------------------------------------------------------------------

/** Excerpts looked at together: those of one page, or a few of a card where there are no pages. */
interface Unit {
  members: number[];
  documentId: string;
  page: number | null;
  cardId?: string;
  text: string;
}

function unitsOf(excerpts: AskExcerpt[]): Unit[] {
  const units: Unit[] = [];
  let key = '';
  excerpts.forEach((e, n) => {
    const now = `${e.documentId} ${e.sourceId} ${e.page ?? `card ${e.cardId}`}`;
    const last = units.at(-1);
    if (last && now === key && (e.page !== null || last.members.length < MAX_UNIT_PIECES)) {
      last.members.push(n);
      last.text += `\n${e.text}`;
    } else {
      units.push({ members: [n], documentId: e.documentId, page: e.page, cardId: e.cardId, text: e.text });
    }
    key = now;
  });
  return units;
}

const STOP_WORDS = new Set(
  'a an the is are was were be been being of in on at for to and or not no what why how when where which who whom whose does do did can could should would will shall may might must this that these those it its with as by from into about than then there here so such if please explain describe tell me mean means meaning difference between compare define give show us we you i our your their them they he she his her'.split(' '),
);
const CJK_STOP = /^(?:什么|么是|是什|为什|怎么|怎样|如何|哪些|一个|这个|那个|可以|我们|的是|是否|一下|请问|解释|讲讲|说说|有什|么区|区别|之间|吗？)$/;

/** The words a text is found by: Latin words (without a plural s), pairs of Chinese characters. */
export function termsOf(text: string): string[] {
  // NFKC: a radical sign is its character (⼤ is 大), a full-width letter its letter
  const lower = text.normalize('NFKC').toLowerCase();
  const words = (lower.match(/[a-z0-9]+(?:[-'][a-z0-9]+)*/g) ?? [])
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  const pairs = [...lower.matchAll(/[\u3400-\u9fff]+/g)].flatMap(([run]) => (run.length === 1 ? [run] : Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2))));
  return [...words, ...pairs.filter((p) => !CJK_STOP.test(p))];
}

/** How well each unit holds the words of the question (BM25). */
function scoresOf(units: Unit[], query: string): number[] {
  const counts = units.map((u) => {
    const c = new Map<string, number>();
    for (const t of termsOf(u.text)) c.set(t, (c.get(t) ?? 0) + 1);
    return c;
  });
  const df = new Map<string, number>();
  for (const c of counts) for (const t of c.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const wanted = [...new Set(termsOf(query))];
  const n = units.length;
  return counts.map((c) =>
    wanted.reduce((score, t) => {
      const tf = c.get(t) ?? 0;
      const d = df.get(t) ?? 0;
      return tf ? score + Math.log(1 + (n - d + 0.5) / (d + 0.5)) * ((tf * 2.2) / (tf + 1.2)) : score;
    }, 0),
  );
}

const PickSchema = z.object({ pages: z.array(z.number()).default([]), words: z.array(z.string()).default([]) });

const labelOf = (papers: AskPaper[], u: Pick<Unit, 'documentId' | 'page'>): string => {
  const paper = papers.find((l) => l.documentId === u.documentId);
  const where = u.page === null ? 'text' : `P.${u.page}`;
  return papers.length > 1 && paper ? `Paper ${paper.number} ${where}` : where;
};
const titleOf = (papers: AskPaper[], documentId: string, cardId?: string) => (cardId ? papers.find((l) => l.documentId === documentId)?.cards.get(cardId) : undefined);
const oneLine = (text: string, room: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > room ? `${flat.slice(0, room)}…` : flat;
};

async function modelPicks(gateway: ModelGatewayAdapter, papers: AskPaper[], units: Unit[], scores: number[], ask: AskInput, signal?: AbortSignal): Promise<{ picks: number[]; words: string[] }> {
  let shown = units.map((_, i) => i);
  if (shown.length > MAX_INDEX_LINES) shown = [...shown].sort((a, b) => scores[b] - scores[a]).slice(0, MAX_INDEX_LINES).sort((a, b) => a - b);
  const room = Math.max(40, Math.min(200, Math.floor(INDEX_CHARS / shown.length) - 24));
  const lines = shown.map((i) => {
    const u = units[i];
    const title = titleOf(papers, u.documentId, u.cardId);
    return `#${i + 1} ${labelOf(papers, u)}${title ? ` · ${title}` : ''}: ${oneLine(u.text, room)}`;
  });
  const earlier = (ask.before ?? []).slice(-3).map((b) => `Earlier question: ${b.question}`);
  const content = [...earlier, `Question: ${ask.question}`, '', 'Index:', ...lines].join('\n');
  const res = await gateway.generateText({ tier: 'fast', system: ASK_PICK_SYSTEM_PROMPT, messages: [{ role: 'user', content }], jsonMode: true, signal });
  const { pages, words: terms } = extractAndValidateJson(res.text, PickSchema);
  return { picks: [...new Set(pages.map((p) => p - 1).filter((i) => Number.isInteger(i) && i >= 0 && i < units.length))].slice(0, MAX_ASK_PICKS), words: terms };
}

/** The excerpts that fit, from the units in the order they are wanted; in the order of the papers again. */
function fill(excerpts: AskExcerpt[], units: Unit[], order: number[], budget: number): AskExcerpt[] {
  const chosen = new Set<number>();
  let room = budget;
  for (const i of order) {
    for (const n of units[i].members) {
      const size = sizeOf(excerpts[n].text);
      if (size > room) break;
      chosen.add(n);
      room -= size;
    }
  }
  return excerpts.filter((_, n) => chosen.has(n));
}

/** All excerpts where they fit; else those of the pages the fast model picks, then those with the words of the question,
 * then the pages beside those picked. `picking` is called before the pages are looked for. */
export async function excerptsFor(
  { gateway }: { gateway: ModelGatewayAdapter },
  { papers, excerpts }: AskMaterial,
  ask: AskInput,
  picking: () => void,
  limits: AskLimits = ASK_LIMITS,
  signal?: AbortSignal,
): Promise<AskExcerpt[]> {
  if (excerpts.reduce((n, e) => n + sizeOf(e.text), 0) <= limits.whole) return excerpts;
  picking();
  const units = unitsOf(excerpts);
  // the pages are found by the words of this question and the one or two before it, not of the whole conversation
  const asked = [ask.question, ...(ask.before ?? []).slice(-2).map((b) => b.question)].join('\n');
  const { picks, words: terms } = await modelPicks(gateway, papers, units, scoresOf(units, asked), ask, signal).catch(() => ({ picks: [], words: [] }));
  // a question in Chinese has few words of an English paper: the model says which to look for
  const scores = scoresOf(units, [asked, ...terms].join('\n'));
  const order: number[] = [];
  const add = (i: number) => i >= 0 && i < units.length && !order.includes(i) && order.push(i);
  picks.forEach(add);
  scores.map((s, i) => [s, i] as const).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).forEach(([, i]) => add(i));
  picks.forEach((i) => (add(i - 1), add(i + 1)));
  if (!order.length) units.forEach((_, i) => add(i));
  return fill(excerpts, units, order, limits.picked);
}

// ---------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------

/** The excerpts as the model reads them: numbered from 1, under the page (and section) they are on. */
export function excerptBlock(papers: AskPaper[], excerpts: AskExcerpt[]): string {
  if (!excerpts.length) return '(There is no text in this part of the paper.)';
  const lines: string[] = papers.length === 1 ? [`Paper: "${papers[0].title}"`] : [];
  let paper = '';
  let head = '';
  excerpts.forEach((e, i) => {
    if (papers.length > 1 && e.documentId !== paper) {
      paper = e.documentId;
      const l = papers.find((x) => x.documentId === e.documentId);
      lines.push(`=== Paper ${l?.number ?? '?'}: "${l?.title ?? ''}" ===`);
      head = '';
    }
    const title = titleOf(papers, e.documentId, e.cardId);
    const now = `--- ${labelOf(papers.length > 1 ? [] : papers, e)}${title ? ` · ${title}` : ''} ---`;
    if (now !== head) lines.push((head = now));
    lines.push(`[#${i + 1}] ${e.text}`);
  });
  return lines.join('\n');
}

/** Stream the strong model's answer from `excerpts`; the numbers it cites are places in that list, counted from 1. */
export async function streamAskAnswer(
  { gateway }: { gateway: ModelGatewayAdapter },
  excerpts: AskExcerpt[],
  { papers, cites }: Pick<AskMaterial, 'papers' | 'cites'>,
  ask: AskInput,
  signal?: AbortSignal,
): Promise<AsyncIterable<string>> {
  const earlier = (ask.before ?? []).flatMap((b) => [`Question: ${b.question}`, `Answer: ${b.answer}`]);
  const works = [...new Set(excerpts.flatMap((e) => cites.get(e) ?? []))].slice(0, MAX_REFERENCES);
  const cited = works.length ? ['', 'Works cited in these excerpts, as the reference list of the paper has them:', ...works] : [];
  const sent = ask.sent;
  const files = sent?.text ? ['', 'Files the user sent:', sent.text] : [];
  const content = [excerptBlock(papers, excerpts), ...cited, ...(earlier.length ? ['', 'Earlier in this conversation:', ...earlier] : []), ...files, '', `Question: ${ask.question}`].join('\n');
  const system = [ASK_SYSTEM_PROMPT, ...(sent && (sent.text || sent.images.length) ? [SENT_RULE] : [])].join('\n');
  const messages: ChatMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content },
  ];
  return gateway.streamText({ tier: 'strong', messages, signal, ...(sent?.images.length ? { images: sent.images } : {}) });
}
