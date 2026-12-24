// Give the test window a size, as a user dragging its corner would: the values change, then `resize` fires.
import { act } from '@testing-library/react';

export function setWindowSize(width: number, height: number): void {
  act(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
    window.dispatchEvent(new Event('resize'));
  });
}
