// The sizes of pieces as they are drawn. Where a card stands depends on how high the ones above it are, so a piece is
// first drawn at a guess, then measured, and everything is placed again, all before the window shows anything of it.
import { createContext, useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { Size } from '../../../shared/types';

export class SizeBook {
  private readonly sizes = new Map<string, Size>();
  private readonly keys = new Map<Element, string>();
  private readonly observer =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => entries.forEach((e) => this.measure(e.target as HTMLElement)));
  private waiting = false;

  constructor(private readonly onChange: () => void) {}

  get(key: string): Size | undefined {
    return this.sizes.get(key);
  }

  /** Keeps the size of `el` under `key`; returns how to stop. */
  watch(key: string, el: HTMLElement): () => void {
    this.keys.set(el, key);
    this.observer?.observe(el);
    return () => {
      this.keys.delete(el);
      this.observer?.unobserve(el);
    };
  }

  measure(el: HTMLElement): void {
    const key = this.keys.get(el);
    if (key === undefined) return;
    const size = { w: el.offsetWidth, h: el.offsetHeight };
    const known = this.sizes.get(key);
    if (known && known.w === size.w && known.h === size.h) return;
    this.sizes.set(key, size);
    if (this.waiting) return;
    this.waiting = true;
    // All pieces of one drawing are measured first; then they are placed, still before the next paint.
    queueMicrotask(() => {
      this.waiting = false;
      flushSync(this.onChange);
    });
  }
}

/** The book of one canvas, and a number that changes whenever a size in it does. */
export function useSizeBook(): [book: SizeBook, version: number] {
  const [version, setVersion] = useState(0);
  const [book] = useState(() => new SizeBook(() => setVersion((v) => v + 1)));
  return [book, version];
}

export const SizeBookContext = createContext<SizeBook | null>(null);

/** For the element whose size the layout needs, under the key the layout asks for it. */
export function useMeasured<T extends HTMLElement>(key: string): RefObject<T | null> {
  const book = useContext(SizeBookContext);
  const ref = useRef<T>(null);
  useLayoutEffect(() => (book && ref.current ? book.watch(key, ref.current) : undefined), [book, key]);
  useLayoutEffect(() => {
    if (ref.current) book?.measure(ref.current);
  });
  return ref;
}
