// Text selection helpers for box text and the PDF drawer.
//
// Box text is rendered as spans carrying `data-src-start` (offset into the source text). KaTeX output is wrapped in
// spans marked `data-atomic` (with `data-src-end`), so a selection that starts or ends inside a formula snaps to the
// whole formula. Offsets are therefore source offsets (into FoldParagraph.text / a caption), not DOM text offsets.
import type { AnchorRect } from '../store/workspaceStore';
import type { CropRect } from '../../shared/types';

export interface SourceSelection {
  /** Value of `data-paragraph-index` of the paragraph element the selection is in. */
  paragraphIndex: number;
  start: number;
  end: number;
  range: Range;
}

const srcEl = (node: Node | null, root: Element): HTMLElement | null => {
  let el: Node | null = node;
  while (el && el !== root.parentNode) {
    if (el instanceof HTMLElement && el.dataset.srcStart != null) return el;
    el = el.parentNode;
  }
  return null;
};

/** Resolve a DOM boundary point to a source offset; `edge` decides how atomic spans snap. */
export function sourceOffsetOf(root: Element, node: Node, offset: number, edge: 'start' | 'end'): number | null {
  // A boundary between element children: look at the child at the offset (or the last one).
  let target: Node = node;
  let localOffset = offset;
  if (node.nodeType === Node.ELEMENT_NODE && node.childNodes.length) {
    const child = node.childNodes[Math.min(offset, node.childNodes.length - 1)];
    if (offset >= node.childNodes.length) {
      target = child;
      localOffset = child.textContent?.length ?? 0;
    } else {
      target = child;
      localOffset = 0;
    }
  }
  const el = srcEl(target, root);
  if (!el) return null;
  const start = Number(el.dataset.srcStart);
  if (el.dataset.atomic != null) {
    const end = Number(el.dataset.srcEnd ?? start);
    return edge === 'start' ? start : end;
  }
  const pre = document.createRange();
  pre.selectNodeContents(el);
  try {
    pre.setEnd(target, Math.min(localOffset, target.nodeType === Node.TEXT_NODE ? (target.textContent?.length ?? 0) : target.childNodes.length));
  } catch {
    return start;
  }
  return start + pre.toString().length;
}

/** The current selection as source offsets inside one `[data-paragraph-index]` element of `container`. */
export function getSourceSelection(container: HTMLElement): SourceSelection | null {
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (range.collapsed) return null;
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return null;
  const paraOf = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest('[data-paragraph-index]') as HTMLElement | null;
  const para = paraOf(range.startContainer);
  if (!para || para !== paraOf(range.endContainer) || !container.contains(para)) return null;
  let start = sourceOffsetOf(para, range.startContainer, range.startOffset, 'start');
  let end = sourceOffsetOf(para, range.endContainer, range.endOffset, 'end');
  if (start == null || end == null) return null;
  if (end < start) [start, end] = [end, start];
  if (end <= start) return null;
  return { paragraphIndex: Number(para.dataset.paragraphIndex), start, end, range };
}

/** Trim whitespace at both ends of [start, end) of `text`. */
export function trimRange(text: string, start: number, end: number): { start: number; end: number } | null {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  return e > s ? { start: s, end: e } : null;
}

/** Whether some words are selected: a press then ended a selection and is none of its own. */
export function isSelecting(): boolean {
  const selection = typeof window !== 'undefined' ? window.getSelection() : null;
  return !!selection && !selection.isCollapsed && selection.toString().trim().length > 0;
}

export function clearSelection(): void {
  if (typeof window !== 'undefined') window.getSelection()?.removeAllRanges();
}

/** A viewport rect for the InfoTip anchor. */
export function toAnchorRect(rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> | null | undefined): AnchorRect {
  if (!rect) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
}

export function elementAnchor(el: Element | null | undefined): AnchorRect {
  return toAnchorRect(el?.getBoundingClientRect?.());
}

/** Bounding rect of a range, when the environment supports it (jsdom does not). */
export function rangeRect(range: Range | null): DOMRect | null {
  if (!range || typeof range.getBoundingClientRect !== 'function') return null;
  try {
    return range.getBoundingClientRect();
  } catch {
    return null;
  }
}

/** Position of a viewport rect relative to `element`, in the element's own (unscaled) pixels: canvas zoom divided out. */
export function localPoint(element: HTMLElement, rect: Pick<DOMRect, 'left' | 'top' | 'width'> | null): { x: number; y: number } {
  const box = element.getBoundingClientRect();
  const zoom = element.offsetWidth ? box.width / element.offsetWidth : 1;
  const z = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
  if (!rect) return { x: element.offsetWidth / 2 || 160, y: 40 };
  return { x: (rect.left + rect.width / 2 - box.left) / z, y: (rect.top - box.top) / z };
}

export function clampRect(r: CropRect): CropRect {
  const x = Math.max(0, Math.min(1, r.x));
  const y = Math.max(0, Math.min(1, r.y));
  return { x, y, w: Math.max(0, Math.min(1 - x, r.w - (x - r.x))), h: Math.max(0, Math.min(1 - y, r.h - (y - r.y))) };
}

/** Normalized rect between two points given as page fractions. */
export function rectFromPoints(a: { x: number; y: number }, b: { x: number; y: number }): CropRect {
  return clampRect({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
}
