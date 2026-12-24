// The paper as HTML for the offline page and the PDF, in the three orders its views read it in:
//   by its pages   通读 Full: the original of each card at its left, a figure where the paper has it
//   in rows        通读 Takeaway and Topic: each chapter by name, the sections in it in a sentence, or as contents
//   by argument    嵌套框 and 树状图: sections in sections, their cards, and what stands with each
// style.ts shows the one <body> names. Everything here takes an already cleaned ExportModel (exportService.ts): no path
// on this computer, the pictures of the figures inside it. Pure string building, no Node or DOM.
import katex from 'katex';
import { isOnPage, paragraphsOf, rangesIn, type Marked, type MarkedParagraph, type MarkedSentence, type TextToken, type WordedBox } from '../../shared/cardText';
import { cardsOf, cardsUnder, type OutlineCard, type OutlineNode, type Outline, type PageRange } from '../../shared/outline';
import { findMathSpans, shouldShowTermNote } from '../../shared/text';
import {
  MASTERY_LABELS,
  type ColorFamily,
  type DictionaryKind,
  type ExtraBox,
  type FigureTableBox,
  type HighlightBox,
  type MarkStyle,
  type MasteryStatus,
  type PaperDictionaryItem,
  type Quote,
  type ReadNextItem,
} from '../../shared/types';
import { citationNumber, firstLine, nameOfBlock } from '../../web/components/paper/words';
import { renderInlineMarkdown, renderMarkdown } from '../../web/components/shared/markdown';
import { asSection, isStage } from '../../web/views/layout';
import type { Tag } from '../../web/views/links';
import { beginnings, readingOrder, type ReadingEntry } from '../../web/views/readLayout';

export interface TermInfo {
  label: string;
  note: string;
  mastery: MasteryStatus | undefined;
}

export interface ExportModel {
  title: string;
  /** Authors, venue and year, for the cover of the PDF. */
  byline: string;
  workspaceId: string;
  outline: Outline;
  /** What is highlighted, noted or asked about in the original. */
  marked: Marked[];
  /** Card or block id → what it is linked with. */
  links: Map<string, Tag[]>;
  /** Dictionary entry id → what the note on the first use of the term says. */
  terms: Map<string, TermInfo>;
  dictionary: PaperDictionaryItem[];
  readNext: ReadNextItem[];
  /** Figure id → its picture as a data: URI. */
  images: Map<string, string>;
}

/** 'live' runs the interactive figures; 'print' names them. */
export type RenderTarget = 'live' | 'print';
export type Order = 'page' | 'rows' | 'argument';

interface Ctx {
  model: ExportModel;
  target: RenderTarget;
  order: Order;
  /** Its pictures and frames are copies of those by the pages: the page puts them in when it opens. */
  copies: boolean;
  /** Id → whether it is a card or a block. */
  kinds: Map<string, 'card' | 'box'>;
}

export function contextOf(model: ExportModel, target: RenderTarget, order: Order, copies = false): Ctx {
  const { outline } = model;
  const kinds = new Map<string, 'card' | 'box'>();
  for (const card of cardsOf(outline)) {
    kinds.set(card.box.id, 'card');
    for (const e of card.extras) kinds.set(e.id, 'box');
  }
  for (const e of outline.loose.extras) kinds.set(e.id, 'box');
  return { model, target, order, copies, kinds };
}

export const esc = (s: string | null | undefined): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const tex = (src: string, display: boolean) => katex.renderToString(src, { displayMode: display, throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' });
/** A formula with its dollars. */
const formula = (src: string) => (src.startsWith('$$') ? tex(src.slice(2, -2), true) : tex(src.slice(1, -1), false));

/** Escaped text with its `$…$` formulas written out. */
export function textWithMath(text: string): string {
  let out = '';
  let at = 0;
  for (const { start, end } of findMathSpans(text)) {
    out += esc(text.slice(at, start)) + formula(text.slice(start, end));
    at = end;
  }
  return out + esc(text.slice(at));
}

const pagesHtml = (r: PageRange | null) => (r ? `<span class="mx-pages">P.${r[0]}${r[1] === r[0] ? '' : `–${r[1]}`}</span>` : '');
const pageTag = (page: number | null | undefined) => (page == null ? '' : `<span class="mx-page">P.${page}</span>`);
const pageOf = (quote: Quote | undefined) => (quote && isOnPage(quote) ? quote.page : null);
const highlighted = (html: string, color: ColorFamily, style: MarkStyle = 'highlight') => `<mark class="${style === 'underline' ? 'mx-ul' : 'mx-hl'} mx-c-${color}">${html}</mark>`;
/** The words of a quote; a part of a page marked as a box has none of its own. */
const quoteHtml = (quote: Quote) => (isOnPage(quote) && quote.region ? '框出的一块' : textWithMath(quote.text));

/** Where something is in this order. */
function idOf(ctx: Ctx, kind: 'card' | 'box' | 'sec', id: string): string {
  if (ctx.order === 'page') return kind === 'sec' ? `read-sec-${id}` : `read-${id}`;
  if (ctx.order === 'rows') return kind === 'sec' ? `row-sec-${id}` : `row-box-${id}`;
  return `${kind}-${id}`;
}

/** Rough length of a block, counted in Chinese characters (a Latin letter or digit counts as half of one). */
function textWeight(html: string): number {
  const text = html.replace(/<math[\s\S]*?<\/math>/g, '').replace(/<[^>]*>/g, '');
  const wide = text.match(/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/g)?.length ?? 0;
  return wide + (text.length - wide) / 2;
}

/**
 * About a third of an A4 page. A printed block longer than this runs on to the next page (class `mx-flow`); kept whole,
 * it would leave the rest of the page before it empty, and one longer than a page is cut anyway. A figure stays whole.
 */
const LONG = 500;
const flow = (html: string, ctx: Ctx, figure = false) => (ctx.target === 'print' && !figure && textWeight(html) > LONG ? ' mx-flow' : '');

// --- the original ------------------------------------------------------------------------------------------------------

/** In the colour of the last highlight or note on it, inside a line in that of the last line under it; what was only asked
 * about has a dotted line. What opens it, as one string, and how many marks that is. */
function markOpen(marks: readonly Marked[]): { html: string; depth: number } | null {
  const color = marks.findLast((m) => m.color && m.style !== 'underline')?.color;
  const under = marks.findLast((m) => m.color && m.style === 'underline')?.color;
  const inner = color ? `mx-hl mx-c-${color}` : !under && marks.length ? 'mx-asked' : null;
  const all = [...(under ? [`mx-ul mx-c-${under}`] : []), ...(inner ? [inner] : [])];
  return all.length ? { html: all.map((c) => `<mark class="${c}">`).join(''), depth: all.length } : null;
}

function sentenceHtml(boxId: string, p: MarkedParagraph, s: MarkedSentence, ctx: Ctx): string {
  let out = '';
  let open = null as { html: string; depth: number } | null;
  const close = () => {
    if (open !== null) out += '</mark>'.repeat(open.depth);
    open = null;
  };
  for (const t of s.tokens) {
    const marks = markOpen(t.marks);
    if (marks?.html !== open?.html) {
      close();
      if (marks) out += marks.html;
      open = marks;
    }
    out += tokenHtml(t);
    const note = termNote(t, ctx);
    if (note) {
      close();
      out += note;
    }
  }
  close();
  return `<span class="mx-s" data-pair="${esc(boxId)}:${p.index}:${s.index}">${out}</span>`;
}

function tokenHtml(t: TextToken): string {
  let html = t.math ? formula(t.text) : esc(t.text);
  if (t.citation) html = `<span class="mx-cite" title="参考文献 ${t.citation.referenceIndexes.join(', ')}">${html}</span>`;
  return t.term ? `<span class="mx-term">${html}</span>` : html;
}

/** How much of a term note the page shows in the text, as the app does; the rest is on the pointer. */
const SHORT = 16;

/** After the first use of a term the reader has not mastered: what it is, in a few words (all of it on the pointer, and
 * in the glossary of the PDF). */
function termNote(t: TextToken, ctx: Ctx): string {
  const info = t.term && t.termEnd ? ctx.model.terms.get(t.term.entryId) : undefined;
  if (!t.term || !info?.note || !shouldShowTermNote(t.term, info.mastery)) return '';
  const { note } = info;
  return `<span class="mx-term-note" title="${esc(note)}">${esc(note.length > SHORT ? `${note.slice(0, SHORT)}…` : note)}</span>`;
}

/** The words of a paragraph, sentence by sentence. */
function wordsHtml(boxId: string, p: MarkedParagraph, ctx: Ctx): string {
  let out = '';
  let at = 0;
  for (const s of p.sentences) {
    out += esc(p.text.slice(at, s.start)) + sentenceHtml(boxId, p, s, ctx);
    at = s.end;
  }
  return out + esc(p.text.slice(at));
}

const UNTRANSLATED = '<span class="mx-none">（未翻译）</span>';

/** The Chinese of each sentence, with the same keys, so that one lights where the other is pointed at. */
function zhHtml(boxId: string, p: MarkedParagraph): string {
  if (!p.sentences.some((s) => s.zhAssist)) return UNTRANSLATED;
  return p.sentences.map((s) => `<span class="mx-s" data-pair="${esc(boxId)}:${p.index}:${s.index}">${s.zhAssist ? textWithMath(s.zhAssist) : UNTRANSLATED}</span>`).join('');
}

/** The original words, with the page in front of the first paragraph of each; with its Chinese beside it for 双语对照. */
function originalHtml(box: WordedBox, ctx: Ctx, withZh: boolean): string {
  let page: number | null = null;
  return paragraphsOf(box, ctx.model.marked)
    .map((p) => {
      const tag = p.pageNumber === page ? '' : pageTag(p.pageNumber);
      page = p.pageNumber;
      if (p.kind === 'equation') return `<div class="mx-para mx-eq" data-paragraph="${p.index}">${tag}${tex(p.latex ?? p.text.replace(/^\$+|\$+$/g, ''), true)}</div>`;
      const zh = withZh ? `<div class="mx-zh">${zhHtml(box.id, p)}</div>` : '';
      return `<div class="mx-para${p.kind === 'heading' ? ' mx-heading' : ''}" data-paragraph="${p.index}"><div class="mx-en">${tag}${wordsHtml(box.id, p, ctx)}</div>${zh}</div>`;
    })
    .join('');
}

// --- a card --------------------------------------------------------------------------------------------------------------

const isFigure = (box: ExtraBox): box is FigureTableBox => box.type === 'figure_table';

/** A highlight, for the views without the original; `mx-in-text` when its words are those of the card or its figures. */
function markHtml({ payload: { quote, color, style } }: HighlightBox, card: OutlineCard): string {
  const inText = [card.box, ...card.extras.filter(isFigure)].some((b) => rangesIn(b, quote).length > 0);
  return `<li${inText ? ' class="mx-in-text"' : ''}>${pageTag(pageOf(quote))}${highlighted(quoteHtml(quote), color, style)}</li>`;
}

const ARROW: Record<Tag['way'], string> = { to: '→', from: '←' };

/** What it is linked with, each leading there. */
function linksHtml(id: string, ctx: Ctx): string {
  const links = (ctx.model.links.get(id) ?? []).flatMap((t) =>
    t.ends.map((end) => {
      const kind = ctx.kinds.get(end.boxId) ?? 'box';
      const href = ctx.order === 'page' ? idOf(ctx, kind, end.boxId) : `${kind}-${end.boxId}`;
      return `<a class="mx-link mx-l-${t.kind}" href="#${esc(href)}"><b>${esc(t.label)}</b> ${ARROW[t.way]} ${esc(end.title)}</a>`;
    }),
  );
  return links.length ? `<div class="mx-links">${links.join('')}</div>` : '';
}

/** The card itself; by the pages one that does not stand under the name of its chapter says which it is in. */
function cardArticle(card: OutlineCard, ctx: Ctx, chapter: OutlineNode | null = null): string {
  const { id, payload } = card.box;
  const { takeaway, key } = payload.levels;
  const points = key.filter((k) => k.trim()).map((k) => `<li>${renderInlineMarkdown(k)}</li>`).join('');
  const marks = card.highlights.map((h) => markHtml(h, card)).join('');
  const body =
    (chapter ? `<span class="mx-chapter-tag mx-c-${chapter.color}">${textWithMath(chapter.title)}</span>` : '') +
    `<h4 class="mx-title">${textWithMath(payload.title || '未命名卡片')}${pagesHtml(card.pages)}</h4>` +
    (takeaway.trim() ? `<p class="mx-take">${renderInlineMarkdown(takeaway)}</p>` : '') +
    // without a sentence its points say what it says, with any amount of text
    (points ? `<ul class="mx-key${takeaway.trim() ? '' : ' mx-alone'}">${points}</ul>` : '') +
    (marks ? `<ul class="mx-marks">${marks}</ul>` : '') +
    linksHtml(id, ctx);
  return `<article class="mx-card${flow(body, ctx)}">${body}</article>`;
}

/** `own`: it speaks for the section it is in, and has its name. */
function cardHtml(card: OutlineCard, ctx: Ctx, own: boolean): string {
  const { id } = card.box;
  return `<div class="mx-part${own ? ' mx-own' : ''}" id="${idOf(ctx, 'card', id)}" data-box-id="${esc(id)}">${cardArticle(card, ctx)}${card.extras.map((e) => extraHtml(e, ctx)).join('')}</div>`;
}

// --- what stands with it -------------------------------------------------------------------------------------------------

const srcdoc = (html: string) => esc(html);

function tableHtml(columns: string[], rows: string[][]): string {
  return (
    `<div class="mx-table-wrap"><table class="mx-table"><thead><tr>${columns.map((c) => `<th>${textWithMath(c)}</th>`).join('')}</tr></thead>` +
    `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${textWithMath(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  );
}

/** Its picture, else its table, else where it is in the paper. By the pages a picture is in the file; elsewhere the page
 * shows the same one (`data-same`), so that each is in it once. */
function pictureHtml(box: FigureTableBox, ctx: Ctx): string {
  const { label, structuredData, pageNumber } = box.payload;
  const image = ctx.model.images.get(box.id);
  const alt = esc(label || '图表');
  const id = `pic-${esc(box.id)}`;
  const picture = !image ? '' : ctx.copies ? `<img class="mx-pic" data-same="${id}" alt="${alt}" />` : `<img class="mx-pic" id="${id}" src="${esc(image)}" alt="${alt}" />`;
  const table = structuredData ? tableHtml(structuredData.columns, structuredData.rows) : '';
  return picture + table || `<p class="mx-missing">没有提取到图片${pageNumber ? `，见原文第 ${pageNumber} 页` : ''}。</p>`;
}

export function verificationBadge(status: 'verified' | 'unverified_context_only', retracted = false, source: string | null = null): string {
  const base =
    status === 'verified'
      ? `<span class="mx-badge mx-badge-ok">已核验${source ? ` · ${esc(source)}` : ''}</span>`
      : `<span class="mx-badge mx-badge-warn" title="仅据本文引用上下文提炼">外部元数据待联网核验</span>`;
  return base + (retracted ? '<span class="mx-badge mx-badge-bad">已撤稿</span>' : '');
}

function extraBody(box: ExtraBox, ctx: Ctx): string {
  switch (box.type) {
    case 'figure_table': {
      const { keyTakeawayZh } = box.payload;
      return `${pictureHtml(box, ctx)}<div class="mx-caption">${originalHtml(box, ctx, false)}</div>${keyTakeawayZh ? `<p class="mx-take">${renderInlineMarkdown(keyTakeawayZh)}</p>` : ''}`;
    }
    case 'citation': {
      const { paper, abstract, comparisonWithCurrentZh } = box.payload;
      const m = paper.meta;
      const meta = [m.authors.slice(0, 4).join(', ') + (m.authors.length > 4 ? ' et al.' : ''), m.venue, m.year].filter(Boolean).map((x) => esc(String(x))).join(' · ');
      const ids = [m.arxivId ? `arXiv:${esc(m.arxivId)}` : '', m.doi ? `DOI:${esc(m.doi)}` : ''].filter(Boolean).join(' · ');
      return (
        `<p class="mx-cited">${textWithMath(m.title || '（参考文献未给出标题）')}</p>` +
        `<div class="mx-badges">${verificationBadge(paper.verificationStatus, paper.retracted, paper.matchedBy)}</div>` +
        (meta ? `<p class="mx-meta">${meta}</p>` : '') +
        (ids ? `<p class="mx-meta">${ids}</p>` : '') +
        (paper.correctionNotice ? `<p class="mx-meta">更正：${esc(paper.correctionNotice)}</p>` : '') +
        (abstract ? `<details class="mx-abstract"><summary>官方摘要</summary><p>${esc(abstract)}</p></details>` : '') +
        (comparisonWithCurrentZh ? `<div class="mx-md mx-compare"><div class="mx-compare-title">本文 vs Baseline</div>${renderMarkdown(comparisonWithCurrentZh)}</div>` : '')
      );
    }
    case 'qa': {
      const { quote, messages } = box.payload;
      return (quote ? `<blockquote>${quoteHtml(quote)}</blockquote>` : '') + messages.map((m) => (m.role === 'user' ? `<p class="mx-ask">${esc(m.content)}</p>` : `<div class="mx-md">${renderMarkdown(m.content)}</div>`)).join('');
    }
    case 'note': {
      const { quote, colorTheme, markdownContent, tags: names } = box.payload;
      const tags = names.map((t) => `<span class="mx-tag">#${esc(t)}</span>`).join('');
      return `${quote ? `<blockquote>${highlighted(quoteHtml(quote), colorTheme)}</blockquote>` : ''}<div class="mx-md">${renderMarkdown(markdownContent)}</div>${tags ? `<div>${tags}</div>` : ''}`;
    }
    case 'interactive': {
      const { title, prompt, htmlBundle } = box.payload;
      const name = esc(title || prompt || '互动演示');
      if (ctx.target === 'print' || !htmlBundle) return `<p><b>${name}</b></p>${htmlBundle ? '<p class="mx-quiet">可在导出的网页里拖动操作。</p>' : ''}`;
      // sandbox="allow-scripts" only: the figure runs in an origin of its own and cannot reach this page
      const id = `frame-${esc(box.id)}`;
      const frame = ctx.copies
        ? `<iframe sandbox="allow-scripts" data-same="${id}" title="${name}" loading="lazy" referrerpolicy="no-referrer"></iframe>`
        : `<iframe sandbox="allow-scripts" srcdoc="${srcdoc(htmlBundle)}" id="${id}" title="${name}" loading="lazy" referrerpolicy="no-referrer"></iframe>`;
      return `<p><b>${name}</b></p>${frame}`;
    }
  }
}

const EXTRA: Record<Exclude<ExtraBox['type'], 'figure_table' | 'citation'>, string> = { qa: '追问', note: '我的笔记', interactive: '互动演示' };

function kindOf(box: ExtraBox): string {
  switch (box.type) {
    case 'figure_table':
      return textWithMath(box.payload.label || '图表');
    case 'citation':
      return esc(citationNumber(box.payload));
    case 'note':
      return box.payload.quote ? '批注' : EXTRA.note;
    default:
      return EXTRA[box.type];
  }
}

function extraHtml(box: ExtraBox, ctx: Ctx): string {
  const quote = box.type === 'note' || box.type === 'qa' ? box.payload.quote : undefined;
  const look = box.type === 'note' ? ` mx-tint mx-c-${box.payload.colorTheme}` : box.type === 'qa' ? ' mx-c-pink' : '';
  const page = pageOf(quote) ?? (box.type === 'figure_table' ? box.payload.pageNumber : box.page?.page);
  const body = extraBody(box, ctx) + linksHtml(box.id, ctx);
  return `<div class="mx-extra${look}${flow(body, ctx, box.type === 'figure_table')}" id="${idOf(ctx, 'box', box.id)}" data-box-id="${esc(box.id)}"><div class="mx-kind">${kindOf(box)}${pageTag(page)}</div>${body}</div>`;
}

/** A highlight that no card is about. */
const looseHtml = ({ id, payload: { quote, color, style } }: HighlightBox, ctx: Ctx) =>
  `<div class="mx-extra mx-c-${color}" id="${idOf(ctx, 'box', id)}" data-box-id="${esc(id)}"><div class="mx-kind">${style === 'underline' ? '下划线' : '高亮'}${pageTag(pageOf(quote))}</div><p>${highlighted(quoteHtml(quote), color, style)}</p></div>`;

const EMPTY = '<p class="mx-empty">没有内容。</p>';

/** What has no place in the argument, after all the rest. */
function looseThings({ outline }: ExportModel, ctx: Ctx, cards: (card: OutlineCard) => string): string {
  return outline.loose.cards.map(cards).join('') + outline.loose.extras.map((e) => extraHtml(e, ctx)).join('') + outline.loose.highlights.map((h) => looseHtml(h, ctx)).join('');
}

// --- by its pages: 通读 Full ------------------------------------------------------------------------------------------------

const chapterHtml = (n: OutlineNode, id: string) => `<h2 class="mx-chapter mx-c-${n.color}" id="${esc(id)}">${textWithMath(n.title)}${pagesHtml(n.pages)}</h2>`;

function cardEntryHtml({ card, under }: Pick<ReadingEntry, 'card' | 'under'>, ctx: Ctx, chapter: OutlineNode | null): string {
  const { id } = card.box;
  return (
    `<div class="mx-part" id="${idOf(ctx, 'card', id)}" data-box-id="${esc(id)}"><div class="mx-original">${originalHtml(card.box, ctx, true)}</div>` +
    `<div class="mx-side">${cardArticle(card, ctx, chapter)}${under.map((e) => extraHtml(e, ctx)).join('')}</div></div>`
  );
}

/** A figure where the paper has it: its picture and caption where the pages are, what it shows beside them. */
function figureEntryHtml({ figure, under, pages }: ReadingEntry, ctx: Ctx): string {
  const { id, payload } = figure!;
  return (
    `<div class="mx-part mx-fig" id="${idOf(ctx, 'box', id)}" data-box-id="${esc(id)}">` +
    `<div class="mx-original">${pictureHtml(figure!, ctx)}<div class="mx-caption">${originalHtml(figure!, ctx, false)}</div></div>` +
    `<div class="mx-side"><article class="mx-card"><h4 class="mx-title">${textWithMath(payload.label || '图表')}${pagesHtml(pages)}</h4>` +
    (payload.keyTakeawayZh ? `<p class="mx-take">${renderInlineMarkdown(payload.keyTakeawayZh)}</p>` : '') +
    `${linksHtml(id, ctx)}</article>${under.map((e) => extraHtml(e, ctx)).join('')}</div></div>`
  );
}

export function byPageHtml(ctx: Ctx): string {
  const entries = readingOrder(ctx.model.outline);
  const begins = beginnings(entries);
  /** The chapter whose name was written last. */
  let under: OutlineNode | null = null;
  let html = '';
  for (const e of entries) {
    if (begins.has(e) && e.chapter !== under) {
      under = e.chapter;
      html += chapterHtml(e.chapter, idOf(ctx, 'sec', e.chapter.id));
    }
    html += e.figure ? figureEntryHtml(e, ctx) : cardEntryHtml(e, ctx, e.chapter === under ? null : e.chapter);
  }
  html += looseThings(ctx.model, ctx, (card) => cardEntryHtml({ card, under: card.extras }, ctx, null));
  return `<div class="mx-by-page">${html || EMPTY}</div>`;
}

// --- in rows: 通读 Takeaway and Topic --------------------------------------------------------------------------------------

/** A section in a sentence: its own, or else that of each of its cards (as the app's GistPiece says it). */
const sentencesOf = (node: OutlineNode, cards: OutlineCard[]): string[] =>
  node.takeaway ? [node.takeaway] : cards.map(({ box: { payload } }) => payload.levels.takeaway || payload.title);

/** What the user marked and wrote with these cards, a line each, as the app keeps it under a folded sentence. */
function markLines(cards: OutlineCard[]): string {
  const line = (look: string, html: string) => `<li${look ? ` class="${look}"` : ''}>${html}</li>`;
  const words = (quote: Quote, color: ColorFamily, style?: MarkStyle) => line('', pageTag(pageOf(quote)) + highlighted(quoteHtml(quote), color, style));
  const kind = (name: string) => `<span class="mx-mark-kind">${name}</span>`;
  const lines = cards.flatMap((c) => [...c.highlights, ...c.extras]).flatMap((box): string[] => {
    switch (box.type) {
      case 'highlight':
        return [words(box.payload.quote, box.payload.color, box.payload.style)];
      case 'note': {
        const { quote, colorTheme, markdownContent } = box.payload;
        const said = firstLine(markdownContent) || (quote ? '空白批注' : '空白笔记');
        return [...(quote ? [words(quote, colorTheme)] : []), line(`mx-c-${colorTheme}`, kind(quote ? '批注' : '笔记') + renderInlineMarkdown(said))];
      }
      case 'qa': {
        const asked = box.payload.messages.find((m) => m.role === 'user')?.content;
        const answer = box.payload.messages.find((m) => m.role === 'assistant')?.content;
        return [line('mx-c-pink', `${kind('追问')}<b>${esc(asked ?? '还没提问')}</b>${answer ? ` ${renderInlineMarkdown(firstLine(answer))}` : ''}`)];
      }
      case 'figure_table':
        return []; // it is there as a picture
      default: {
        const label = box.type === 'citation' ? '文献' : '互动演示';
        const name = nameOfBlock(box);
        return [line('', kind(label) + (name === label ? '' : textWithMath(name)))];
      }
    }
  });
  return lines.length ? `<ul class="mx-marks">${lines.join('')}</ul>` : '';
}

/** The pictures of the figures of these cards, small. */
function figuresHtml(cards: OutlineCard[], ctx: Ctx): string {
  const pictures = cards
    .flatMap((c) => c.extras.filter(isFigure))
    .filter((f) => ctx.model.images.has(f.id))
    .map(({ id, payload }) => {
      const alt = esc(payload.label || '图表');
      return ctx.copies ? `<img data-same="pic-${esc(id)}" alt="${alt}" />` : `<img src="${esc(ctx.model.images.get(id)!)}" alt="${alt}" />`;
    });
  return pictures.length ? `<div class="mx-row-figs">${pictures.join('')}</div>` : '';
}

type RowLook = 'own' | 'kid' | 'deep';

/** A section in a sentence, with its figures and what the user marked under it; pressed, it opens to its pages. A section
 * deeper than those in a chapter is a line of the contents only. */
function rowHtml(node: OutlineNode, cards: OutlineCard[], id: string, look: RowLook, ctx: Ctx): string {
  const deep = look === 'deep';
  const says = deep ? [] : sentencesOf(node, cards);
  // one sentence stands for the section by itself
  const cls = `mx-row${look === 'kid' ? '' : ` mx-${look}`}${says.length === 1 ? ' mx-one' : ''}`;
  const opens = ctx.target === 'live' && cards.length ? ' tabindex="0" title="展开到原文"' : '';
  return (
    `<div class="${cls}" id="${esc(id)}" style="--d:${node.depth}" data-cards="${cards.map((c) => esc(c.box.id)).join(' ')}"${opens}>` +
    `<div class="mx-row-head"><span class="mx-row-name">${textWithMath(node.title)}</span>${pagesHtml(node.pages)}</div>` +
    (says.length ? `<div class="mx-row-says">${says.map((s) => `<p>${renderInlineMarkdown(s)}</p>`).join('')}</div>` : '') +
    (deep ? '' : figuresHtml(cards, ctx) + markLines(cards)) +
    `</div>`
  );
}

export function rowsHtml(ctx: Ctx): string {
  const { chapters, loose } = ctx.model.outline;
  const deeper = (n: OutlineNode): string => n.kids.map((k) => rowHtml(k, cardsUnder(k), idOf(ctx, 'sec', k.id), 'deep', ctx) + deeper(k)).join('');
  let html = '';
  for (const chapter of chapters.filter((c) => c.cards.length || c.kids.length)) {
    html += chapterHtml(chapter, idOf(ctx, 'sec', chapter.id));
    if (chapter.cards.length) html += rowHtml({ ...chapter, kids: [] }, chapter.cards, `row-own-${chapter.id}`, 'own', ctx);
    for (const kid of chapter.kids) html += rowHtml(kid, cardsUnder(kid), idOf(ctx, 'sec', kid.id), 'kid', ctx) + deeper(kid);
  }
  html += loose.cards.map((c) => rowHtml(asSection(c), [c], idOf(ctx, 'sec', c.box.id), 'kid', ctx)).join('') + loose.extras.map((e) => extraHtml(e, ctx)).join('');
  return `<div class="mx-by-rows">${html || EMPTY}</div>`;
}

// --- by its argument: 嵌套框 and 树状图 -----------------------------------------------------------------------------------

/** What a section says in the tree: its sentence, or those of its cards; with all the text, their points too. */
function gistHtml(n: OutlineNode): string {
  const says = n.takeaway ? [] : sentencesOf(n, n.cards);
  const points = n.cards.flatMap((c) => c.box.payload.levels.key.filter((k) => k.trim()));
  if (!says.length && !points.length) return '';
  return `<div class="mx-gist">${says.map((s) => `<p>${renderInlineMarkdown(s)}</p>`).join('')}${points.length ? `<ul class="mx-key">${points.map((k) => `<li>${renderInlineMarkdown(k)}</li>`).join('')}</ul>` : ''}</div>`;
}

/** A section without others in it that is not a stage has no box in 嵌套框: its cards stand in the one around it. */
function sectionHtml(n: OutlineNode, ctx: Ctx): string {
  const leaf = !n.kids.length && !isStage(n) && n.cards.length > 0;
  const h = Math.min(n.depth + 2, 6);
  return (
    `<section class="mx-sec mx-c-${n.color}${leaf ? ' mx-leaf' : ''}" data-depth="${n.depth}" id="${idOf(ctx, 'sec', n.id)}">` +
    `<div class="mx-head"><h${h} class="mx-name">${textWithMath(n.title)}${pagesHtml(n.pages)}</h${h}>` +
    `${n.takeaway ? `<p class="mx-says">${renderInlineMarkdown(n.takeaway)}</p>` : ''}${gistHtml(n)}</div>` +
    `<div class="mx-parts">${n.cards.map((c) => cardHtml(c, ctx, c.box.payload.title === n.title)).join('')}${n.kids.map((k) => sectionHtml(k, ctx)).join('')}</div></section>`
  );
}

export function argumentHtml(ctx: Ctx): string {
  const { model } = ctx;
  const all = model.outline.chapters.map((c) => sectionHtml(c, ctx)).join('') + looseThings(model, ctx, (c) => sectionHtml(asSection(c), ctx));
  return `<div class="mx-by-argument"><h1 class="mx-root">${textWithMath(model.title)}</h1><div class="mx-parts">${all || EMPTY}</div></div>`;
}

/** The framework beside it; every line leads to its section in the view one is in. */
export function treeNavHtml({ outline }: ExportModel): string {
  const line = (n: OutlineNode): string => `<li><a href="#sec-${esc(n.id)}">${textWithMath(n.title)}</a>${n.kids.length ? `<ul>${n.kids.map(line).join('')}</ul>` : ''}</li>`;
  return `<nav class="mx-tree" aria-label="论证框架"><ul>${outline.chapters.map(line).join('')}</ul></nav>`;
}

/** Levels of the tree beside the root: how wide it is. */
export const treeLevels = (outline: Outline): number => {
  const deepest = (n: OutlineNode): number => Math.max(n.depth, ...n.kids.map(deepest));
  return 2 + Math.max(0, ...outline.chapters.map(deepest));
};

// --- dictionary and read-next --------------------------------------------------------------------------------------------

export const DICT_TAB_LABELS: Record<DictionaryKind, string> = { language_vocab: '语言生词', domain_term: '专业术语', math_symbol: '数学符号' };

export function termLookup(dictionary: PaperDictionaryItem[]): Map<string, TermInfo> {
  const m = new Map<string, TermInfo>();
  for (const { entry } of dictionary) {
    if (entry.kind === 'domain_term') m.set(entry.id, { label: entry.canonicalTerm, note: entry.intuitionZh, mastery: entry.masteryStatus });
    else if (entry.kind === 'language_vocab') m.set(entry.id, { label: entry.lemma, note: entry.contextualMeaningZh, mastery: entry.masteryStatus });
  }
  return m;
}

const mastery = (m: MasteryStatus) => `<span class="mx-mastery mx-mastery-${m}">${MASTERY_LABELS[m]}</span>`;

/** Where it is first used: a link to the card or block on the page, plain words in print. */
function anchorJump(boxId: string | null | undefined, page: number | null | undefined, ctx: Ctx): string {
  const kind = boxId ? ctx.kinds.get(boxId) : undefined;
  if (!kind && page == null) return '';
  const label = page != null ? `首次出现 · P.${page}` : '首次出现';
  return kind && ctx.target === 'live' ? `<a class="mx-jump" href="#${kind}-${esc(boxId!)}">${label}</a>` : `<span class="mx-jump">${label}</span>`;
}

function dictionaryEntryHtml(item: PaperDictionaryItem, ctx: Ctx): string {
  const e = item.entry;
  const { workspaceId } = ctx.model;
  if (e.kind === 'language_vocab') {
    const examples = e.examples.filter((x) => x.workspaceId === workspaceId).slice(0, 3);
    return (
      `<li class="mx-dict-entry"><div class="mx-dict-head"><strong>${esc(e.lemma)}</strong>` +
      (e.phonetic ? `<span class="mx-meta">${esc(e.phonetic)}</span>` : '') +
      `${mastery(e.masteryStatus)}</div><p>${esc(e.contextualMeaningZh)}</p>` +
      (e.collocations.length ? `<p class="mx-meta">搭配：${e.collocations.map(esc).join(' · ')}</p>` : '') +
      examples.map((x) => `<blockquote>${textWithMath(x.sentence)}${x.pageNumber != null ? ` <span class="mx-page">P.${x.pageNumber}</span>` : ''}</blockquote>`).join('') +
      anchorJump(item.link?.firstAnchor?.boxId, item.link?.firstAnchor?.pageNumber, ctx) +
      `</li>`
    );
  }
  if (e.kind === 'domain_term') {
    const role = e.paperRoles.find((r) => r.workspaceId === workspaceId);
    const anchor = item.link?.firstAnchor ?? (e.firstAnchor?.workspaceId === workspaceId ? e.firstAnchor : null);
    return (
      `<li class="mx-dict-entry"><div class="mx-dict-head"><strong>${esc(e.canonicalTerm)}</strong>` +
      (e.aliases.length ? `<span class="mx-meta">${e.aliases.map(esc).join(' · ')}</span>` : '') +
      `${mastery(e.masteryStatus)}</div><p>${esc(e.intuitionZh)}</p>` +
      (role ? `<p class="mx-meta">在本文：${esc(role.roleZh)}</p>` : '') +
      anchorJump(anchor?.boxId, anchor?.pageNumber, ctx) +
      `</li>`
    );
  }
  return (
    `<li class="mx-dict-entry"><div class="mx-dict-head"><strong>${tex(e.latexSymbol, false)}</strong>` +
    (e.dimensionsOrType ? `<span class="mx-meta">${tex(e.dimensionsOrType, false)}</span>` : '') +
    `</div><p>${esc(e.meaningZh)}</p>` +
    anchorJump(e.definedAtAnchor?.boxId, e.definedAtAnchor?.pageNumber, ctx) +
    `</li>`
  );
}

export function dictionaryListHtml(ctx: Ctx, kind: DictionaryKind): string {
  const items = ctx.model.dictionary.filter((i) => i.entry.kind === kind);
  return items.length ? `<ul class="mx-dict-list">${items.map((i) => dictionaryEntryHtml(i, ctx)).join('')}</ul>` : '<p class="mx-empty">这一栏还没有词条。</p>';
}

function readNextItemHtml(item: ReadNextItem): string {
  const p = item.paper;
  const meta = p
    ? [p.meta.authors.slice(0, 3).join(', '), p.meta.year, p.meta.arxivId ? `arXiv:${p.meta.arxivId}` : p.meta.doi ? `DOI:${p.meta.doi}` : null].filter(Boolean).map((x) => esc(String(x))).join(' · ')
    : '';
  return (
    `<li class="mx-rn-item mx-rn-${item.status}"><span class="mx-rn-status">${item.status === 'done' ? '已处理' : '待处理'}</span>` +
    `<div><div class="mx-rn-label">${esc(item.label)}</div>` +
    (meta ? `<div class="mx-meta">${meta}</div>` : '') +
    (p ? `<div class="mx-badges">${verificationBadge(p.verificationStatus, p.retracted, p.matchedBy)}</div>` : '') +
    (item.reason ? `<div class="mx-meta">原因：${esc(item.reason)}</div>` : '') +
    `</div></li>`
  );
}

export const pendingOf = (items: ReadNextItem[], kind: ReadNextItem['kind']) => items.filter((i) => i.kind === kind && i.status === 'pending').length;

export function readNextHtml(items: ReadNextItem[]): string {
  const group = (kind: ReadNextItem['kind'], title: string) => {
    const list = items.filter((i) => i.kind === kind);
    return `<section class="mx-rn-group"><h3 class="mx-rn-title">${title} <span class="mx-count">${pendingOf(items, kind)}</span></h3>${
      list.length ? `<ul class="mx-rn-list">${list.map(readNextItemHtml).join('')}</ul>` : '<p class="mx-empty">没有条目。</p>'
    }</section>`;
  };
  return group('paper', '待读引用论文') + group('concept', '待深挖概念');
}
