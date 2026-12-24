// Renders Markdown + KaTeX produced by renderMarkdown (sanitized there).
import { useMemo, type CSSProperties, type HTMLAttributes } from 'react';
import { renderInlineMarkdown, renderMarkdown } from './markdown';
import './markdown.css';

export interface MarkdownViewProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'dangerouslySetInnerHTML'> {
  source: string;
  inline?: boolean;
  style?: CSSProperties;
}

export function MarkdownView({ source, inline = false, className, ...rest }: MarkdownViewProps) {
  const html = useMemo(() => (inline ? renderInlineMarkdown(source) : renderMarkdown(source)), [source, inline]);
  const Tag = inline ? 'span' : 'div';
  return <Tag className={['mx-markdown', className].filter(Boolean).join(' ')} {...rest} dangerouslySetInnerHTML={{ __html: html }} />;
}
