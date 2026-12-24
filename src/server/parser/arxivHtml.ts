// arXiv HTML (LaTeXML output served at arxiv.org/html/<id> and ar5iv) → ParsedPaper. Pure: no network, no disk.
// Inline math becomes `$<LaTeX>$` (from <math alttext>), display equations become kind 'equation' with `latex`,
// <cite> links become CitationMentions with offsets into the final paragraph text.
import { JSDOM } from 'jsdom';
import { emptyPaperMeta } from '../../shared/factories';
import type {
  CitationMention,
  ParsedFigure,
  ParsedParagraph,
  ParsedPaper,
  ParsedReference,
  TableData,
} from '../../shared/types';
import { extractArxivId, extractDoi, extractYear, splitAuthors } from './references';

export interface ArxivHtmlResult {
  parsed: ParsedPaper;
  /** Absolute image URL per ParsedFigure.id (figures whose image could be found). */
  figureImageUrls: Map<string, string>;
}

/** Collapses whitespace while text is appended, so offsets recorded during the walk stay valid. */
class TextBuilder {
  text = '';
  append(s: string) {
    const norm = s.replace(/[\s\u00A0]+/g, ' ');
    if (!norm) return;
    if (norm.startsWith(' ') && (this.text === '' || this.text.endsWith(' '))) this.text += norm.slice(1);
    else this.text += norm;
  }
  /** Raw append (LaTeX keeps its own spacing, but no newlines). */
  appendRaw(s: string) {
    this.text += s;
  }
  get length() {
    return this.text.length;
  }
}

const SKIP_CLASSES = [
  'ltx_note', // footnotes: kept out of the running text
  'ltx_tag_equation',
  'ltx_bibliography',
  'ltx_authors',
  'ltx_dates',
  'ltx_page_navbar',
  'ltx_TOC',
  'ltx_pagination',
  'ltx_role_affiliation',
  'ltx_ERROR',
];

const hasClass = (el: Element, c: string) => el.classList.contains(c);

function mathLatex(el: Element): string {
  const alt = el.getAttribute('alttext');
  if (alt != null) return alt.replace(/\s+/g, ' ').trim();
  const ann = el.querySelector('annotation[encoding="application/x-tex"]');
  return (ann?.textContent ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function cleanText(s: string): string {
  return s.replace(/[\s\u00A0]+/g, ' ').trim();
}

/** Plain text of an element with inline math as $...$ (used for titles, captions, table cells, references). */
function inlineText(el: Element, bibIndex?: Map<string, number>): { text: string; mentions: Array<{ start: number; end: number; refs: number[] }> } {
  const b = new TextBuilder();
  const mentions: Array<{ start: number; end: number; refs: number[] }> = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      b.append(node.textContent ?? '');
      return;
    }
    if (node.nodeType !== 1) return;
    const e = node as Element;
    const tag = e.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'annotation' || tag === 'annotation-xml') return;
    if (SKIP_CLASSES.some((c) => hasClass(e, c))) return;
    if (tag === 'math') {
      const latex = mathLatex(e);
      if (latex) {
        b.appendRaw(`$${latex}$`);
      }
      return;
    }
    if (tag === 'br') {
      b.append(' ');
      return;
    }
    if (tag === 'cite' && bibIndex) {
      const start = b.length;
      e.childNodes.forEach(walk);
      const refs: number[] = [];
      for (const a of Array.from(e.querySelectorAll('a[href]'))) {
        const id = (a.getAttribute('href') ?? '').split('#')[1];
        const n = id ? bibIndex.get(id) : undefined;
        if (n != null && !refs.includes(n)) refs.push(n);
      }
      // the text may start with a collapsed space: mention starts at the first non-space char
      let s = start;
      while (s < b.length && b.text[s] === ' ') s++;
      let end = b.length;
      while (end > s && b.text[end - 1] === ' ') end--;
      if (refs.length && end > s) mentions.push({ start: s, end, refs });
      return;
    }
    e.childNodes.forEach(walk);
  };
  el.childNodes.forEach(walk);
  // trim, shifting offsets
  const lead = b.text.length - b.text.trimStart().length;
  const text = b.text.trim();
  return {
    text,
    mentions: mentions
      .map((m) => ({ start: m.start - lead, end: Math.min(m.end - lead, text.length), refs: m.refs }))
      .filter((m) => m.start >= 0 && m.end > m.start),
  };
}

function equationLatex(table: Element): string {
  const rows = Array.from(table.querySelectorAll('tr')).filter((tr) => tr.querySelector('math'));
  const lines = rows
    .map((tr) =>
      Array.from(tr.querySelectorAll('td'))
        .filter((td) => !hasClass(td, 'ltx_eqn_eqno') && !td.querySelector('.ltx_tag_equation'))
        .flatMap((td) => Array.from(td.querySelectorAll('math')).map(mathLatex))
        .join(' ')
        .trim(),
    )
    .filter(Boolean);
  if (!lines.length) return '';
  return lines.length === 1 ? lines[0] : `\\begin{gathered}${lines.join(' \\\\ ')}\\end{gathered}`;
}

function tableData(table: Element): TableData | null {
  const trs = Array.from(table.querySelectorAll('tr')).filter((tr) => tr.closest('table') === table);
  if (!trs.length) return null;
  const rows = trs.map((tr) => Array.from(tr.children).filter((c) => /^(td|th)$/i.test(c.tagName)).map((c) => inlineText(c).text));
  const nonEmpty = rows.filter((r) => r.some((c) => c));
  if (nonEmpty.length < 2) return null;
  const width = Math.max(...nonEmpty.map((r) => r.length));
  const pad = (r: string[]) => [...r, ...Array(width - r.length).fill('')];
  return { columns: pad(nonEmpty[0]), rows: nonEmpty.slice(1).map(pad) };
}

function parseReferences(doc: Document): { references: ParsedReference[]; bibIndex: Map<string, number> } {
  const items = Array.from(doc.querySelectorAll('li.ltx_bibitem'));
  const references: ParsedReference[] = [];
  const bibIndex = new Map<string, number>();
  items.forEach((li, i) => {
    const tag = cleanText(li.querySelector('.ltx_tag_bibitem')?.textContent ?? '');
    const num = /^\[?(\d+)\]?$/.exec(tag);
    const index = num ? Number(num[1]) : i + 1;
    const blocks = Array.from(li.querySelectorAll('.ltx_bibblock')).map((b) => inlineText(b).text).filter(Boolean);
    const rawText = blocks.length ? blocks.join(' ') : cleanText(li.textContent ?? '');
    const hrefs = Array.from(li.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') ?? '').join(' ');
    // LaTeXML (natbib/plainnat) usually puts authors, title, venue in separate blocks.
    let authors: string[] = [];
    let title: string | null = null;
    if (blocks.length >= 2) {
      authors = splitAuthors(blocks[0].replace(/\.$/, ''));
      title = blocks[1].replace(/[.,]$/, '').replace(/^["“]|["”,]+$/g, '').trim() || null;
    }
    const id = li.getAttribute('id');
    if (id) bibIndex.set(id, index);
    references.push({
      index,
      key: id ?? `ref-${index}`,
      rawText,
      title,
      authors,
      year: extractYear(rawText),
      doi: extractDoi(`${rawText} ${hrefs}`),
      arxivId: extractArxivId(`${rawText} ${hrefs}`),
    });
  });
  return { references, bibIndex };
}

function figureLabel(fig: Element, kind: 'figure' | 'table', ordinal: number): { label: string; num: string } {
  const tag = cleanText(fig.querySelector(':scope > figcaption .ltx_tag, figcaption .ltx_tag')?.textContent ?? '').replace(/[:.]\s*$/, '');
  const m = /(\d+[A-Za-z]?|[A-Z]\.\d+)\s*$/.exec(tag);
  const num = m ? m[1] : String(ordinal);
  const label = tag || `${kind === 'table' ? 'Table' : 'Figure'} ${num}`;
  return { label, num };
}

function captionText(fig: Element): string {
  const cap = Array.from(fig.querySelectorAll('figcaption')).find((c) => c.closest('figure') === fig);
  if (!cap) return '';
  const clone = cap.cloneNode(true) as Element;
  clone.querySelectorAll('.ltx_tag').forEach((t) => t.remove());
  return inlineText(clone).text.replace(/^[:.]\s*/, '');
}

function imageSource(fig: Element, pageUrl: string): string | null {
  const img = fig.querySelector('img[src]');
  const obj = fig.querySelector('object[data]');
  const src = img?.getAttribute('src') ?? obj?.getAttribute('data');
  if (!src) return null;
  try {
    return new URL(src, pageUrl).toString();
  } catch {
    return null;
  }
}

function yearFromArxivId(id: string | null): number | null {
  const m = id ? /^(\d{2})(\d{2})\./.exec(id) : null;
  return m ? 2000 + Number(m[1]) : null;
}

/** True when the HTML looks like a LaTeXML-rendered paper (as opposed to an error / landing page). */
export function looksLikeLatexml(html: string): boolean {
  return /class="[^"]*ltx_document/.test(html) && /class="[^"]*ltx_(para|p)\b/.test(html);
}

export function parseArxivHtml(html: string, pageUrl: string, arxivId: string | null = null): ArxivHtmlResult {
  const doc = new JSDOM(html).window.document;
  const { references, bibIndex } = parseReferences(doc);

  const meta = emptyPaperMeta();
  const titleEl = doc.querySelector('.ltx_title_document');
  if (titleEl) {
    const clone = titleEl.cloneNode(true) as Element;
    clone.querySelectorAll('.ltx_note, sup').forEach((n) => n.remove());
    meta.title = inlineText(clone).text;
  }
  meta.title ||= cleanText(doc.title ?? '');
  meta.authors = Array.from(doc.querySelectorAll('.ltx_authors .ltx_personname'))
    .flatMap((p) => {
      const clone = p.cloneNode(true) as Element;
      clone.querySelectorAll('.ltx_note, .ltx_author_notes, .ltx_contact, sup, br').forEach((n) => n.replaceWith(' \n '));
      return (clone.textContent ?? '').split(/\n|,|\band\b/).map(cleanText);
    })
    .filter((a) => a && a.length <= 60 && !/@|university|institute|department|google|inc\.|lab\b/i.test(a) && /[A-Za-z]/.test(a));
  meta.arxivId = arxivId;
  meta.url = arxivId ? `https://arxiv.org/abs/${arxivId}` : null;
  meta.year = yearFromArxivId(arxivId);

  const paragraphs: ParsedParagraph[] = [];
  const mentions: CitationMention[] = [];
  const figures: ParsedFigure[] = [];
  const figureImageUrls = new Map<string, string>();
  let sectionPath: string[] = [];
  let counts = { figure: 0, table: 0 };

  const push = (p: Omit<ParsedParagraph, 'index' | 'pageNumber' | 'sectionPath'>, found: Array<{ start: number; end: number; refs: number[] }> = []) => {
    if (!p.text) return;
    const index = paragraphs.length;
    paragraphs.push({ index, pageNumber: null, sectionPath: [...sectionPath], ...p });
    for (const m of found) mentions.push({ paragraphIndex: index, start: m.start, end: m.end, referenceIndexes: m.refs });
  };

  const abstractEl = doc.querySelector('.ltx_abstract');
  if (abstractEl) {
    sectionPath = ['Abstract'];
    push({ kind: 'heading', text: 'Abstract', headingLevel: 1 });
    const parts = Array.from(abstractEl.querySelectorAll('p')).map((p) => inlineText(p, bibIndex));
    for (const part of parts) push({ kind: 'text', text: part.text }, part.mentions);
    meta.abstract = parts.map((p) => p.text).join('\n\n') || null;
  }

  const visit = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'nav' || tag === 'header' || tag === 'footer') return;
    if (SKIP_CLASSES.some((c) => hasClass(el, c)) || hasClass(el, 'ltx_abstract') || hasClass(el, 'ltx_title_document')) return;

    if (/^h[1-6]$/.test(tag) && hasClass(el, 'ltx_title')) {
      const text = inlineText(el).text;
      if (!text) return;
      if (/ltx_title_(theorem|proof|paragraph|subparagraph)/.test(el.className)) {
        // run-in titles ("Theorem 1.", "Proof.", \paragraph{}) stay in the text flow without opening a section
        push({ kind: 'heading', text, headingLevel: 6 });
        return;
      }
      const level = Math.max(1, Number(tag[1]) - 1);
      sectionPath = [...sectionPath.slice(0, level - 1), text];
      if (sectionPath[0] === 'Abstract' && level > 1) sectionPath = sectionPath.slice(1);
      if (level === 1) sectionPath = [text];
      push({ kind: 'heading', text, headingLevel: level });
      return;
    }

    if (tag === 'figure' && (hasClass(el, 'ltx_figure') || hasClass(el, 'ltx_table') || hasClass(el, 'ltx_float'))) {
      if (el.parentElement?.closest('figure')) return; // subfigures belong to their parent figure
      if (hasClass(el, 'ltx_float') && el.querySelector('.ltx_listing')) {
        // algorithm floats: caption + listing as text paragraphs
        const cap = Array.from(el.querySelectorAll('figcaption')).find((c) => c.closest('figure') === el);
        if (cap) push({ kind: 'caption', text: inlineText(cap).text });
        el.querySelectorAll('.ltx_listing').forEach((l) => {
          const lines = Array.from(l.querySelectorAll('.ltx_listingline')).map((ln) => inlineText(ln).text).filter(Boolean);
          push({ kind: 'text', text: lines.join('\n') });
        });
        return;
      }
      const kind: 'figure' | 'table' = hasClass(el, 'ltx_table') ? 'table' : 'figure';
      const ordinal = ++counts[kind];
      const { label, num } = figureLabel(el, kind, ordinal);
      let id = `${kind === 'table' ? 'tab' : 'fig'}-${num}`.replace(/[^A-Za-z0-9_-]/g, '-');
      while (figures.some((f) => f.id === id)) id += '-b';
      const tab = kind === 'table' ? el.querySelector('table.ltx_tabular') : null;
      const fig: ParsedFigure = {
        id,
        kind,
        label,
        caption: captionText(el),
        pageNumber: null,
        imagePath: null,
        structuredData: tab ? tableData(tab) : null,
        cropRect: null,
      };
      figures.push(fig);
      const src = imageSource(el, pageUrl);
      if (src) figureImageUrls.set(id, src);
      return;
    }

    if (tag === 'table' && (hasClass(el, 'ltx_equation') || hasClass(el, 'ltx_equationgroup'))) {
      const latex = equationLatex(el);
      if (latex) push({ kind: 'equation', text: `$$${latex}$$`, latex });
      return;
    }

    if (hasClass(el, 'ltx_listing') && !el.closest('figure')) {
      const lines = Array.from(el.querySelectorAll('.ltx_listingline')).map((ln) => inlineText(ln).text).filter(Boolean);
      push({ kind: 'text', text: lines.join('\n') });
      return;
    }

    if (tag === 'p' && hasClass(el, 'ltx_p')) {
      // a <p> never contains block equations in LaTeXML output; display math sits between <p>s
      const { text, mentions: found } = inlineText(el, bibIndex);
      push({ kind: 'text', text }, found);
      return;
    }

    if (hasClass(el, 'ltx_tabular') && !el.closest('figure')) return; // stray layout tables
    for (const child of Array.from(el.children)) visit(child);
  };

  const root = doc.querySelector('article.ltx_document') ?? doc.querySelector('.ltx_document') ?? doc.body;
  if (root) visit(root);

  if (!meta.title) meta.title = paragraphs.find((p) => p.kind === 'heading')?.text ?? '';
  const doiEl = Array.from(doc.querySelectorAll('a[href*="doi.org/"]')).find((a) => !a.closest('.ltx_bibliography'));
  meta.doi = doiEl ? extractDoi(doiEl.getAttribute('href') ?? '') : null;

  return {
    parsed: { meta, origin: 'arxiv_html', pageCount: null, paragraphs, figures, references, citationMentions: mentions },
    figureImageUrls,
  };
}
