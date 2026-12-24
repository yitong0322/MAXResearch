// The figures of a card beside each other: in order, equally high, and the row always filled from edge to edge. A row
// that would be too high is cut to the most it may be; each frame still takes its share of the width, and its picture
// keeps its own shape in the middle of it.
import type { Size } from '../../shared/types';

export const FIGURE_GAP = 8;

/** A figure, the frame it is drawn in (w, h) and the picture in that frame (pw, ph), in CSS pixels. */
export interface PlacedFigure<T> extends Size {
  figure: T;
  pw: number;
  ph: number;
}

export function figureRow<T extends { size: Size }>(figures: T[], width: number, max: number): PlacedFigure<T>[] {
  const ratios = figures.map(({ size }) => size.w / size.h);
  const room = width - FIGURE_GAP * (figures.length - 1);
  const sum = ratios.reduce((a, r) => a + r, 0);
  const height = Math.min(room / sum, max);
  const h = Math.round(height);
  // widths are cut from one line, so that rounding leaves the row's edge where it is
  let at = 0;
  return figures.map((figure, i) => {
    const from = Math.round(at);
    at += (ratios[i] / sum) * room;
    const w = Math.round(at) - from;
    return { figure, w, h, pw: Math.min(w, Math.round(ratios[i] * height)), ph: h };
  });
}
