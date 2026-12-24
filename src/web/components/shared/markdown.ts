// Markdown + KaTeX to HTML for notes and fold summaries.
// - `$…$` inline math and `$$…$$` block math are rendered with KaTeX (errors render in place, never throw).
// - Raw HTML in the source is escaped and links/images with non-http(s)/mailto/relative URLs are dropped,
//   because the text may come from a model or a pasted document.
// - GFM task items render as clickable checkboxes with `data-task-index` (order of appearance).
import katex from 'katex';
import { Marked, type Tokens } from 'marked';

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const SAFE_URL = /^(https?:|mailto:|#|\/(?!\/)|\.{0,2}\/|[^:/?#]+(?:[/?#]|$))/i;
export const isSafeUrl = (url: string): boolean => SAFE_URL.test(url.trim()) && !/^\s*(javascript|data|vbscript):/i.test(url);

const tex = (src: string, displayMode: boolean) =>
  katex.renderToString(src, { displayMode, throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' });

function createMarked() {
  let taskIndex = 0;
  const m = new Marked({ gfm: true, breaks: true, async: false });
  m.use({
    hooks: {
      preprocess(src) {
        taskIndex = 0;
        return src;
      },
    },
    extensions: [
      {
        name: 'blockMath',
        level: 'block',
        start: (src) => src.match(/\$\$/)?.index,
        tokenizer(src) {
          const match = /^\$\$([\s\S]+?)\$\$[^\S\n]*(?:\n|$)/.exec(src);
          if (match) return { type: 'blockMath', raw: match[0], text: match[1].trim() };
          return undefined;
        },
        renderer: (token) => `<div class="mx-math-block">${tex(String(token.text), true)}</div>`,
      },
      {
        name: 'inlineMath',
        level: 'inline',
        start: (src) => src.match(/\$/)?.index,
        tokenizer(src) {
          const block = /^\$\$([^$]+?)\$\$/.exec(src);
          if (block) return { type: 'inlineMath', raw: block[0], text: block[1].trim(), display: true };
          const match = /^\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/.exec(src);
          if (match) return { type: 'inlineMath', raw: match[0], text: match[1], display: false };
          return undefined;
        },
        renderer: (token) => tex(String(token.text), Boolean(token.display)),
      },
    ],
    renderer: {
      html: ({ text }: Tokens.HTML | Tokens.Tag) => escapeHtml(text),
      link({ href, title, tokens }: Tokens.Link) {
        const inner = this.parser.parseInline(tokens);
        if (!isSafeUrl(href)) return inner;
        const t = title ? ` title="${escapeHtml(title)}"` : '';
        return `<a href="${escapeHtml(href)}"${t} target="_blank" rel="noopener noreferrer">${inner}</a>`;
      },
      image({ href, title, text }: Tokens.Image) {
        if (!isSafeUrl(href)) return escapeHtml(text);
        const t = title ? ` title="${escapeHtml(title)}"` : '';
        return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${t} />`;
      },
      checkbox({ checked }: Tokens.Checkbox) {
        return `<input type="checkbox" class="nodrag" data-task-index="${taskIndex++}"${checked ? ' checked' : ''} /> `;
      },
    },
  });
  return m;
}

const marked = createMarked();

/** Markdown (with math) → sanitized HTML. */
export function renderMarkdown(src: string): string {
  return marked.parse(src ?? '') as string;
}

/** Inline-only Markdown (no paragraphs), for one-line items such as key points. */
export function renderInlineMarkdown(src: string): string {
  return marked.parseInline(src ?? '') as string;
}

/** Toggle the n-th GFM task item (`- [ ]` / `- [x]`) in a Markdown source. */
export function toggleTaskInMarkdown(src: string, index: number): string {
  let i = -1;
  return src.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/gm, (all, a: string, mark: string, b: string) => {
    i += 1;
    if (i !== index) return all;
    return `${a}${mark === ' ' ? 'x' : ' '}${b}`;
  });
}
