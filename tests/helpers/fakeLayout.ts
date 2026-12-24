// jsdom draws nothing: every element measures 0 × 0 and no ResizeObserver ever fires. With this a test says how large
// an element is drawn, and tells the page when that has changed.
import { act } from '@testing-library/react';
import { vi } from 'vitest';

/** The size an element is drawn at, or null to leave it as jsdom has it. */
export type Measure = (el: Element) => readonly [width: number, height: number] | null;

export interface FakeLayout {
  /** The browser noticed that `el` is drawn at another size now. */
  resized: (el: Element) => void;
  /** How many elements are being watched for their size. */
  watched: () => number;
  /** Put jsdom back as it was. */
  remove: () => void;
}

export function installFakeLayout(measure: Measure): FakeLayout {
  const real = Element.prototype.getBoundingClientRect;
  const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const size = measure(this);
    if (!size) return real.call(this);
    const [width, height] = size;
    return { x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
  });

  const watchers = new Map<Element, Set<() => void>>();
  class Observer {
    private readonly mine = new Set<Element>();
    private readonly tell: () => void;
    constructor(changed: (entries: unknown[], observer: unknown) => void) {
      this.tell = () => changed([], this);
    }
    observe(el: Element) {
      this.mine.add(el);
      if (!watchers.has(el)) watchers.set(el, new Set());
      watchers.get(el)!.add(this.tell);
    }
    unobserve(el: Element) {
      this.mine.delete(el);
      watchers.get(el)?.delete(this.tell);
      if (watchers.get(el)?.size === 0) watchers.delete(el);
    }
    disconnect() {
      for (const el of [...this.mine]) this.unobserve(el);
    }
  }
  vi.stubGlobal('ResizeObserver', Observer);

  return {
    resized: (el) =>
      act(() => {
        for (const tell of [...(watchers.get(el) ?? [])]) tell();
      }),
    watched: () => watchers.size,
    remove: () => {
      spy.mockRestore();
      vi.unstubAllGlobals();
    },
  };
}
