// The pictures of the figures a card speaks of fill the card from edge to edge. Their shape
// comes from where they were cut on their page, before the picture has loaded; a tall one stops at the row's height
// and keeps its shape in the middle of its frame.
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import type { CropRect, FigureTableBox } from '../../../src/shared/types';
import { Figures } from '../../../src/web/components/paper/Figures';
import { usePageShapes } from '../../../src/web/store/pageShapes';

const figure = (n: number, cropRect: CropRect | null): FigureTableBox =>
  createBox({
    type: 'figure_table',
    workspaceId: 'ws_1',
    payload: { label: `Fig. ${n}`, sourceId: 'src_1', figureId: `fig-${n}`, imageUrl: `/figures/${n}`, pageNumber: 1, cropRect, status: 'ready' },
  }) as FigureTableBox;

const frames = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('.mx-figure')].map((b) => [parseFloat(b.style.width), parseFloat(b.style.height)]);
const pictures = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('.mx-figure img')].map((i) => [parseFloat(i.style.width), parseFloat(i.style.height)]);

beforeEach(() => {
  usePageShapes.setState({ ratios: { src_1: [1] }, known: { src_1: true } }); // a square page: a crop's shape is the picture's
});

describe('the figures of a card', () => {
  it('one wide figure fills the width, as high as its shape makes it', () => {
    const { container } = render(<Figures figures={[figure(1, { x: 0, y: 0, w: 0.8, h: 0.4 })]} width={300} row={240} near />);
    expect(frames(container)).toEqual([[300, 150]]);
    expect(pictures(container)).toEqual([[300, 150]]);
  });

  it('a tall one stops at the row: its frame still takes the width, the picture keeps its shape', () => {
    const { container } = render(<Figures figures={[figure(1, { x: 0, y: 0, w: 0.2, h: 0.4 })]} width={300} row={240} near />);
    expect(frames(container)).toEqual([[300, 240]]);
    expect(pictures(container)).toEqual([[120, 240]]);
  });

  it('several share the width, equally high, edge to edge', () => {
    const crops = [{ x: 0, y: 0, w: 0.4, h: 0.2 }, { x: 0, y: 0, w: 0.2, h: 0.2 }];
    const { container } = render(<Figures figures={crops.map((c, i) => figure(i + 1, c))} width={300} row={240} near />);
    const f = frames(container);
    expect(f[0][0] + f[1][0] + 8).toBe(300);
    expect(f[0][1]).toBe(f[1][1]);
    expect(Math.abs(f[0][0] - 2 * f[1][0])).toBeLessThanOrEqual(1); // widths are whole pixels
  });
});
