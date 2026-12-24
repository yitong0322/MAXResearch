// How tall what floats over the canvas is really drawn: the rows at the top and the bottom wrap in a window narrower
// than supported, and what is placed between them follows. jsdom draws nothing, so the sizes are said here.
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useElementHeight } from '../../src/web/utils/canvasAreaLayout';
import { installFakeLayout, type FakeLayout } from '../helpers/fakeLayout';

describe('useElementHeight', () => {
  let layout: FakeLayout;
  let drawn: [number, number];
  let seen: number[];

  function Probe({ shown }: { shown: boolean }) {
    const [ref, height] = useElementHeight<HTMLDivElement>();
    seen.push(height);
    return shown ? <div ref={ref} data-testid="box" /> : null;
  }
  const box = () => document.querySelector('[data-testid="box"]')!;

  beforeEach(() => {
    drawn = [848, 44];
    seen = [];
    layout = installFakeLayout((el) => (el.getAttribute('data-testid') === 'box' ? drawn : null));
  });
  afterEach(() => layout.remove());

  it('gives the height the element is drawn at', () => {
    render(<Probe shown />);
    expect(seen.at(-1)).toBe(44);
  });

  it('follows the element when it is drawn taller', () => {
    render(<Probe shown />);
    drawn = [848, 100];
    layout.resized(box());
    expect(seen.at(-1)).toBe(100);
  });

  it('rounds to whole pixels', () => {
    drawn = [848, 99.6];
    render(<Probe shown />);
    expect(seen.at(-1)).toBe(100);
  });

  it('is 0 while the element is not there, and stops watching it when it goes', () => {
    const view = render(<Probe shown={false} />);
    expect(seen.at(-1)).toBe(0);
    view.rerender(<Probe shown />);
    expect(seen.at(-1)).toBe(44);
    expect(layout.watched()).toBe(1);
    view.rerender(<Probe shown={false} />);
    expect(seen.at(-1)).toBe(0);
    expect(layout.watched()).toBe(0);
  });

  it('does not draw again for the same height, whatever the width does', () => {
    render(<Probe shown />);
    const draws = seen.length;
    layout.resized(box());
    drawn = [600, 44]; // the window is dragged narrower: every pixel is a change of width
    layout.resized(box());
    expect(seen.length).toBe(draws);
  });
});
