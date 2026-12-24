// The few words the pieces and the panels share.
import type { PageRange } from '../../../shared/outline';
import type { CitationCardBoxPayload, ExtraBox, HighlightBox, PaperView, TextLevel } from '../../../shared/types';
import type { Item } from '../../views/layout';

export const VIEW_LABELS: Record<PaperView, string> = { read: '通读', nested: '嵌套框', tree: '树状图' };
export const LEVEL_LABELS: Record<TextLevel, string> = { full: 'Full', takeaway: 'Takeaway', topic: 'Topic' };

export const pagesText = (pages: PageRange): string => (pages[0] === pages[1] ? `P.${pages[0]}` : `P.${pages[0]}–${pages[1]}`);

/** The first line of a note, without the marks of its format. */
export const firstLine = (markdown: string): string =>
  (markdown.split('\n').find((l) => l.trim()) ?? '').replace(/^\s*(#+|[-*+]( \[[ xX]\])?|\d+\.|>)\s+/, '').trim();

export const citationNumber = ({ referenceIndex }: CitationCardBoxPayload): string => (referenceIndex === null ? '引用' : `引用 [${referenceIndex}]`);

export function nameOfBlock(box: ExtraBox | HighlightBox): string {
  switch (box.type) {
    case 'note':
      return firstLine(box.payload.markdownContent) || (box.payload.quote ? '批注' : '我的笔记');
    case 'highlight':
      return '高亮';
    case 'qa':
      return box.payload.messages.find((m) => m.role === 'user')?.content ?? '追问';
    case 'interactive':
      return box.payload.title || box.payload.prompt || '互动演示';
    case 'figure_table':
      return box.payload.label || '图表';
    case 'citation':
      return box.payload.paper.meta.title || citationNumber(box.payload);
  }
}

/** What a piece is called, in a few words. */
export function nameOf(item: Item): string {
  switch (item.kind) {
    case 'extra':
      return nameOfBlock(item.box);
    case 'card':
    case 'text':
      return item.card.box.payload.title || '未命名卡片';
    case 'zh':
      return `${item.card.box.payload.title || '未命名卡片'} 的译文`;
    case 'page':
      return `第 ${item.page} 页`;
    case 'root':
      return item.title;
    default:
      return item.node.title;
  }
}
