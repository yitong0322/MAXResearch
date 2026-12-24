// 问 AI: a question about a whole paper (or a part of it, or several papers), answered sentence by sentence from the
// paper's own words, each sentence with the pages it comes from; what the paper does not say is kept apart.
// What the model writes is read here, on both sides: the web shows it while it comes, and keeps it once it is there.
import type { EditChange, EditOp, Refusal } from './edits';
import type { ProviderId } from './types';
import { isCjk } from './words';

/** What a question is about: whole papers (in the order they are counted, 第 1 篇 first), or a section of the argument
 * of the only one. */
export interface AskScope {
  documentIds: string[];
  sectionId: string | null;
}

/** A piece of a paper the model was given to answer from. */
export interface AskExcerpt {
  /** Its paper. */
  documentId: string;
  /** The file it is from; null where it is only in a card. */
  sourceId: string | null;
  /** Its page; null where the original has none. */
  page: number | null;
  /** The card it is in, where one is known. */
  cardId?: string;
  text: string;
}

/** A sentence of an answer and the excerpts it comes from (their places in `excerpts`). */
export interface AskSentence {
  text: string;
  from: number[];
}

export interface AskAnswer {
  excerpts: AskExcerpt[];
  /** What the paper says. */
  said: AskSentence[];
  /** What it does not say: the model's own knowledge (论文外补充). */
  outside: string[];
}

/** A question asked and its answer, kept with the paper it was asked in (问答记录). */
export interface AskRecord {
  id: string;
  question: string;
  scope: AskScope;
  answer: AskAnswer;
  createdAt: string;
  /** The question card it was made into (钉到画布); it is pinned while that card is there. */
  pinnedId?: string;
  /** Asked in the chat to change the canvas rather than answered from the paper: what the AI said and did (then
   * `answer` is empty). */
  edit?: AskEdit;
  /** Files sent with the message (kept in the data folder with the lecture). */
  attachments?: ChatAttachment[];
  /** The account and model that answered. */
  by?: { provider: ProviderId; model: string };
  /** The conversation of the chat it belongs to; records from before conversations are one of their own. */
  thread?: string;
  /** On the first record of a conversation: the name the user gave it; else it is named by its first question. */
  threadTitle?: string;
}

/** A file sent with a message of the chat: a picture, or a document whose words go along (PDF, Word, Markdown, text). */
export interface ChatAttachment {
  id: string;
  name: string;
  kind: 'image' | 'document';
  mime: string;
  size: number;
}

/** How many files one message takes, how big, and how much of a document's words go along. */
export const ATTACH_LIMITS = { files: 5, bytes: 10 * 1024 * 1024, documentChars: 12_000, allChars: 30_000 } as const;

/** A turn of the chat that changed the canvas (shared/edits.ts). */
export interface AskEdit {
  reply: string;
  changes: EditChange[];
  refused: Refusal[];
  /** Taken back with its 撤销. */
  undone?: true;
  /** Made cards of these replies (总结成卡片): their ids. */
  from?: string[];
}

/** What comes from the server while a question is answered. */
export type AskStreamEvent =
  /** The paper is too long to give it all: the pages for the question are looked for first. */
  | { type: 'picking' }
  /** What the answer is made from; the numbers it cites are places in this list, counted from 1. */
  | { type: 'excerpts'; excerpts: AskExcerpt[] }
  | { type: 'delta'; text: string }
  | { type: 'done'; text: string }
  | { type: 'error'; code: string; message: string };

/** What comes from the server while a message of the chat is answered: as for a question (AskStreamEvent), or, where it
 * asks to change the canvas, `editing` and then what to do, then `done`. */
export type ChatStreamEvent =
  | AskStreamEvent
  /** Told apart as a question: the pages for it are looked for, then it is answered. */
  | { type: 'asking' }
  | { type: 'editing' }
  | { type: 'edit'; reply: string; ops: EditOp[]; refused: Refusal[] }
  /** Which account and model answer, first; `fellBack` where the one chosen for the chat cannot be used now. */
  | { type: 'model'; provider: ProviderId; model: string; fellBack: boolean };

/** The line before what the paper does not say. */
export const OUTSIDE_TAG = '<outside>';
/** Most records kept with a paper, of all its conversations; the oldest go first. */
export const MAX_ASK_RECORDS = 500;
/** Most earlier turns of a conversation sent with a message; the server keeps what fits (server/pipeline/memory.ts). */
export const MAX_MEMORY_TURNS = 40;

/** The numbers of excerpts have a #: [14] alone is a reference mark of the paper itself, and stays in its sentence. */
const CITATION = /\[(\s*#\d+(?:\s*[,，、]\s*#?\d+)*\s*)\]|【(\s*#\d+(?:\s*[,，、]\s*#?\d+)*\s*)】/g;
const SENTENCE_END = /[。！？!?.；;]$/;
const LEADING_END = /^[\s。！？!?.；;，,]+/;
const OUTSIDE_LINE = /^(?:\*\*|#+\s*)?(?:论文外补充|论文以外|beyond the paper|outside the paper)(?:\s*[:：])?(?:\*\*)?(?:\s*[:：])?$/i;

const tidy = (text: string): string =>
  text
    .replace(/\s+([。！？!?.,，；;:：、）)])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/([\u3400-\u9fff」）])\.$/, '$1。');

const stripMarker = (line: string): string => line.replace(/^\s*(?:[-*•·]|\d+[.)、])\s+/, '').trim();

/** The numbers of one citation, as places in the excerpts; those out of range are left out. */
const numbersIn = (group: string, count: number): number[] =>
  group
    .split(/[,，、]/)
    .map((n) => Number(n.replace('#', '').trim()) - 1)
    .filter((n) => Number.isInteger(n) && n >= 0 && n < count);

/** One line of what the paper says: a sentence for each run of words that ends where its numbers are. */
function sentencesOf(line: string, count: number): AskSentence[] {
  const out: AskSentence[] = [];
  let now: AskSentence = { text: '', from: [] };
  const close = () => {
    if (now.text.trim() || now.from.length) out.push(now);
    now = { text: '', from: [] };
  };
  let at = 0;
  const words = (text: string) => {
    let rest = text;
    if (now.from.length) {
      const lead = LEADING_END.exec(rest)?.[0] ?? '';
      if (SENTENCE_END.test(now.text.trim()) || /[。！？!?.；;]/.test(lead)) {
        now.text += lead.replace(/\s+/g, '');
        rest = rest.slice(lead.length);
        close();
      }
    }
    now.text += rest;
  };
  for (const m of line.matchAll(CITATION)) {
    words(line.slice(at, m.index));
    for (const n of numbersIn(m[1] ?? m[2], count)) if (!now.from.includes(n)) now.from.push(n);
    at = m.index + m[0].length;
  }
  words(line.slice(at));
  close();
  return out.map((s) => ({ text: tidy(s.text), from: s.from }));
}

/** What the model wrote, as sentences with their sources and what is apart. `count`: how many excerpts it was given.
 * `coming`: it is not all there yet, and an unfinished number or sign at its end is not shown. */
export function readAnswer(raw: string, count: number, coming = false): Pick<AskAnswer, 'said' | 'outside'> {
  let text = raw.replace(/<\/?answer>/gi, '');
  if (coming) text = text.replace(/(?:\[[#\d\s,，、]*|【[#\d\s,，、]*)$/, '').replace(/\n\s*<[a-z/]*$/i, '');
  const said: AskSentence[] = [];
  const outside: string[] = [];
  let apart = false;
  for (const raw of text.split('\n')) {
    let line = raw.trim();
    if (!line || line.startsWith('```')) continue;
    if (!apart) {
      const tag = line.toLowerCase().indexOf(OUTSIDE_TAG);
      if (tag >= 0 || OUTSIDE_LINE.test(line)) {
        apart = true;
        const before = tag > 0 ? line.slice(0, tag) : '';
        if (before.trim()) said.push(...sentencesOf(stripMarker(before), count));
        line = tag >= 0 ? line.slice(tag + OUTSIDE_TAG.length).trim() : '';
        if (!line) continue;
      }
    }
    if (apart) {
      const plain = tidy(stripMarker(line.replace(/<\/?outside>/gi, '').replace(CITATION, '')));
      if (plain) outside.push(plain);
      continue;
    }
    for (const sentence of sentencesOf(stripMarker(line), count)) {
      const last = said.at(-1);
      if (!sentence.text && last) last.from.push(...sentence.from.filter((n) => !last.from.includes(n)));
      else if (sentence.text) said.push(sentence);
    }
  }
  return { said, outside };
}

/** The answer with only the excerpts it names, in their order, numbered anew. */
export function citedOnly(answer: AskAnswer): AskAnswer {
  const named = [...new Set(answer.said.flatMap((s) => s.from))].sort((a, b) => a - b);
  const to = new Map(named.map((n, i) => [n, i]));
  return {
    excerpts: named.map((n) => answer.excerpts[n]),
    said: answer.said.map((s) => ({ text: s.text, from: s.from.map((n) => to.get(n)!) })),
    outside: answer.outside,
  };
}

/** A place a sentence comes from: a page (or the original of a card where there are none), with its words there. */
export interface AskSource {
  key: string;
  label: string;
  excerpts: AskExcerpt[];
}

const paperOf = (scope: AskScope, documentId: string) => scope.documentIds.indexOf(documentId);

/** Where the excerpts `from` are, each page once, in the order of the papers and their pages. */
export function sourcesOf(from: readonly number[], answer: Pick<AskAnswer, 'excerpts'>, scope: AskScope): AskSource[] {
  const several = scope.documentIds.length > 1;
  const sources = new Map<string, AskSource & { order: [number, number] }>();
  for (const n of [...from].sort((a, b) => a - b)) {
    const e = answer.excerpts[n];
    if (!e) continue;
    const key = `${e.documentId} ${e.sourceId ?? ''} ${e.page ?? e.cardId ?? ''}`.trimEnd();
    const paper = paperOf(scope, e.documentId);
    const where = e.page === null ? '原文' : `P.${e.page}`;
    const label = several ? `第 ${paper + 1} 篇 ${where}` : where;
    const source = sources.get(key) ?? { key, label, excerpts: [], order: [paper, e.page ?? Infinity] as [number, number] };
    source.excerpts.push(e);
    sources.set(key, source);
  }
  return [...sources.values()].sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1]).map(({ key, label, excerpts }) => ({ key, label, excerpts }));
}

/** The answer as the text of a question card: its pages after each sentence, what the paper does not say apart. */
export function answerContent(answer: AskAnswer, scope: AskScope): string {
  const lines = answer.said.map(({ text, from }) => {
    const pages = sourcesOf(from, answer, scope).filter((s) => s.excerpts[0].page !== null).map((s) => s.label);
    if (!pages.length) return text;
    // the brackets of the sentence's own language
    return [...text].some(isCjk) ? `${text}（${pages.join('、')}）` : `${text} (${pages.join(', ')})`;
  });
  const apart = answer.outside.length ? ['', '**论文外补充**', ...answer.outside.map((o) => `- ${o}`)] : [];
  return [...lines, ...apart].join('\n');
}

/** The page of `documentId` the answer names most often; of pages named as often, the first. */
export function mostCitedPage(answer: AskAnswer, documentId: string): { sourceId: string; page: number } | null {
  const named = new Map<string, { sourceId: string; page: number; n: number }>();
  for (const n of answer.said.flatMap((s) => s.from)) {
    const e = answer.excerpts[n];
    if (!e || e.documentId !== documentId || e.sourceId === null || e.page === null) continue;
    const key = `${e.sourceId} ${e.page}`;
    const now = named.get(key) ?? { sourceId: e.sourceId, page: e.page, n: 0 };
    now.n += 1;
    named.set(key, now);
  }
  const best = [...named.values()].sort((a, b) => b.n - a.n || a.page - b.page)[0];
  return best ? { sourceId: best.sourceId, page: best.page } : null;
}
