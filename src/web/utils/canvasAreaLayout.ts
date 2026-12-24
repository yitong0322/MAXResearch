// How tall what floats over the canvas is really drawn. The top and bottom rows wrap to more lines in a window
// narrower than supported; what is placed between them (the drawers, the notices) follows their measured heights.
// Where things go across the window is worked out from widths alone, in chromeLayout.ts.
import { useCallback, useRef, useState, type RefCallback } from 'react';

interface Size {
  width: number;
  height: number;
}

const NOT_THERE: Size = { width: 0, height: 0 };

/**
 * Tells `onSize` the size an element is drawn at, in whole pixels: when the element arrives, whenever its size
 * changes, and 0 × 0 when it goes. `onSize` has to be the same function on every render.
 */
function useSizeOf<T extends Element>(onSize: (size: Size) => void): RefCallback<T> {
  return useCallback(
    (el: T | null) => {
      if (!el) return;
      const measure = () => {
        const box = el.getBoundingClientRect();
        onSize({ width: Math.round(box.width), height: Math.round(box.height) });
      };
      measure();
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
      observer?.observe(el);
      return () => {
        observer?.disconnect();
        onSize(NOT_THERE);
      };
    },
    [onSize],
  );
}

/** The width an element is drawn at, kept up to date; 0 while the element is not there (or not laid out). */
export function useElementWidth<T extends Element>(): [ref: RefCallback<T>, width: number] {
  const [width, setWidth] = useState(0);
  const last = useRef(0);
  const ref = useSizeOf<T>(
    useCallback((size: Size) => {
      if (size.width === last.current) return;
      last.current = size.width;
      setWidth(size.width);
    }, []),
  );
  return [ref, width];
}

/** The height an element is drawn at, kept up to date; 0 while the element is not there. Its width is not followed. */
export function useElementHeight<T extends Element>(): [ref: RefCallback<T>, height: number] {
  const [height, setHeight] = useState(0);
  const last = useRef(0);
  const ref = useSizeOf<T>(
    useCallback((size: Size) => {
      if (size.height === last.current) return;
      last.current = size.height;
      setHeight(size.height);
    }, []),
  );
  return [ref, height];
}
