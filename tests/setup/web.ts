import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

afterEach(() => cleanup());

// Every test starts in the window the layout is checked in first, 1512 by 900. (jsdom's own 1024 by 768 is
// narrower than the app supports, and a test that resizes the window must not leave it that way for the next one.)
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1512 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 900 });
});

// React Flow needs ResizeObserver / DOMMatrix in jsdom.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const g = globalThis as Record<string, unknown>;
if (!g.ResizeObserver) g.ResizeObserver = ResizeObserverStub;
if (!g.DOMMatrixReadOnly) {
  g.DOMMatrixReadOnly = class {
    m22 = 1;
    constructor(_t?: string) {}
  };
}
// jsdom lays nothing out, so words have no place in it; tests that need one give them their own (helpers/pageText.ts).
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
