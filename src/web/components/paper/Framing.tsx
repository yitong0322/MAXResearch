// Drawing a frame round a piece of a page that is no run of words: a formula, a part of a figure, some cells of a table.
// It is then what is selected, with the same buttons as words have.
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { XY } from '../../../shared/types';
import { pickSection } from '../../store/picked';
import { selectNothing, useSelected } from '../../store/selected';
import { rectFromPoints } from '../../utils/selection';
import { wordsWithin } from './measure';
import { swallowClick } from './useCarrying';

interface FramingProps {
  /** The piece of the canvas the page is. */
  piece: string;
  sourceId: string;
  page: number;
  width: number;
  height: number;
  /** What holds the words of the page, when it has any. */
  words: HTMLElement | null;
  onDone(): void;
}

/** What is less high and less wide, in pixels of the page, was a click. */
const LEAST = 6;
const short = (n: number) => Math.round(n * 10_000) / 10_000;

export function Framing({ piece, sourceId, page, width, height, words, onDone }: FramingProps) {
  const root = useRef<HTMLDivElement>(null);
  const from = useRef<XY | null>(null);
  useEffect(() => {
    const giveUp = () => {
      if (from.current) selectNothing();
      onDone();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      giveUp();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) giveUp();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('pointerdown', onPointerDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('pointerdown', onPointerDown, { capture: true });
    };
  }, [onDone]);

  const pointAt = (e: ReactPointerEvent): XY => {
    const box = root.current!.getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
  };
  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    from.current = pointAt(e);
    try {
      root.current!.setPointerCapture?.(e.pointerId);
    } catch {
      // a pointer that is up again by now cannot be held: the frame follows the moves that still come
    }
    pickSection(null);
  };
  const frame = (e: ReactPointerEvent, done: boolean): boolean => {
    const { x, y, w, h } = rectFromPoints(from.current!, pointAt(e));
    const at = { x: x * width, y: y * height, w: w * width, h: h * height };
    if (at.w < LEAST && at.h < LEAST) {
      selectNothing();
      return false;
    }
    const text = done && words ? wordsWithin(words, at) : '';
    const rects = [{ x: short(x), y: short(y), w: short(w), h: short(h) }];
    useSelected.setState({ now: { piece, at, copy: text, done, quote: { text, sourceId, page, rects, region: true } } });
    return true;
  };
  const onPointerUp = (e: ReactPointerEvent) => {
    if (!from.current) return;
    frame(e, true);
    from.current = null;
    swallowClick();
    onDone();
  };
  return (
    <div
      ref={root}
      className="mx-framing nopan nodrag"
      onPointerDown={onPointerDown}
      onPointerMove={(e) => void (from.current && frame(e, false))}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        if (from.current) selectNothing();
        onDone();
      }}
    >
      <span>拖出一个框，圈住公式或图表</span>
    </div>
  );
}
