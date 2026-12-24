// Markdown + KaTeX with [[wikilinks]] drawn as chips (annotations, notes, PDF mark notes).
// Clicking a chip that names a domain term of this paper opens the dictionary drawer on it.
import { useMemo, type CSSProperties, type MouseEvent } from 'react';
import katex from 'katex';
import { renderInlineMarkdown, renderMarkdown } from '../shared/markdown';
import { useKnowledgeStore } from '../../store/knowledgeStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { findMathSpans } from '../../../shared/text';
import '../shared/markdown.css';
import './reading.css';

/** Replace literal `[[target|alias]]` in rendered (escaped) HTML by chip spans. */
export function renderWikiMarkdown(src: string, inline = false): string {
  const html = inline ? renderInlineMarkdown(src) : renderMarkdown(src);
  return html.replace(/\[\[([^\[\]\n<>]+?)\]\]/g, (_all, inner: string) => {
    const [target, alias] = inner.split('|').map((s) => s.trim());
    return `<span class="mx-wikilink" data-wikilink="${target}">${alias || target}</span>`;
  });
}

const decode = (s: string) => {
  const t = document.createElement('textarea');
  t.innerHTML = s;
  return t.value;
};

/** Open the dictionary drawer on a wikilink target when it is one of this paper's entries. */
export function openWikilink(target: string): boolean {
  const key = target.trim().toLowerCase();
  const item = useKnowledgeStore.getState().paperItems.find(({ entry }) => {
    if (entry.kind === 'domain_term') return entry.canonicalTerm.toLowerCase() === key || entry.aliases.some((a) => a.toLowerCase() === key);
    if (entry.kind === 'language_vocab') return entry.lemma.toLowerCase() === key;
    return false;
  });
  if (!item) return false;
  useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'paper', tab: item.entry.kind, entryId: item.entry.id });
  return true;
}

export interface WikiMarkdownProps {
  source: string;
  inline?: boolean;
  style?: CSSProperties;
  className?: string;
}

export function WikiMarkdown({ source, inline = false, style, className }: WikiMarkdownProps) {
  const html = useMemo(() => renderWikiMarkdown(source, inline), [source, inline]);
  const onClick = (e: MouseEvent<HTMLElement>) => {
    const chip = (e.target as HTMLElement).closest?.('[data-wikilink]') as HTMLElement | null;
    if (!chip) return;
    e.stopPropagation();
    openWikilink(decode(chip.dataset.wikilink ?? ''));
  };
  const Tag = inline ? 'span' : 'div';
  return <Tag className={['mx-markdown', className].filter(Boolean).join(' ')} style={style} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Plain text with `$…$` spans drawn by KaTeX (table cells, labels). No Markdown: `_` and `*` stay literal. */
export function MathText({ text }: { text: string }) {
  const parts = useMemo(() => {
    const out: Array<{ math: boolean; text: string }> = [];
    let at = 0;
    for (const span of findMathSpans(text)) {
      if (span.start > at) out.push({ math: false, text: text.slice(at, span.start) });
      out.push({ math: true, text: text.slice(span.start, span.end) });
      at = span.end;
    }
    if (at < text.length) out.push({ math: false, text: text.slice(at) });
    return out;
  }, [text]);
  if (parts.every((p) => !p.math)) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) => (p.math ? <span key={i} dangerouslySetInnerHTML={{ __html: renderMathToken(p.text) }} /> : <span key={i}>{p.text}</span>))}
    </>
  );
}

/** KaTeX HTML for a `$…$` / `$$…$$` source token (never throws). */
export function renderMathToken(token: string): string {
  const display = token.startsWith('$$');
  const src = token.slice(display ? 2 : 1, token.length - (display ? 2 : 1));
  return katex.renderToString(src, { displayMode: false, throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' });
}

export function renderDisplayMath(latex: string): string {
  return katex.renderToString(latex, { displayMode: true, throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' });
}
