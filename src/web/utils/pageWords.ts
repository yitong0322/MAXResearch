// Words on a page, worked out from where they stand: the room around them in which a press means them, the order in which
// they are read, and for what is selected its lines, its text and the shape that marks it. Units are up to the caller,
// except where fractions of a page are named.
import { isOnPage, rangesIn, saidIn } from '../../shared/cardText';
import type { CanvasBox, CropRect, Quote, TextRange } from '../../shared/types';
import { isCjk, joinLines } from '../../shared/words';
import type { Rect } from '../views/layout';

const right = (r: Rect) => r.x + r.w;
const below = (r: Rect) => r.y + r.h;
const middle = (r: Rect) => r.y + r.h / 2;
/** How far two rectangles overlap; negative: how far apart they are. */
const down = (a: Rect, b: Rect) => Math.min(below(a), below(b)) - Math.max(a.y, b.y);
const across = (a: Rect, b: Rect) => Math.min(right(a), right(b)) - Math.max(a.x, b.x);
const isOnLine = (a: Rect, b: Rect) => down(a, b) > 0.3 * Math.min(a.h, b.h);

export interface Room {
  left: number;
  right: number;
  up: number;
  down: number;
  /** While one selects: up to the next words on the line, or the edge of the page. */
  farLeft: number;
  farRight: number;
}

/** How far beside words a press still means them, and how far above and below. */
const BESIDE = 24;
const OVER = 8;
/** Letters that touch can overlap by this much. */
const TOUCH = 1;

/** The room of all words of a page that is so wide: half way to what is next to them. */
export function roomAround(words: readonly Rect[], width: number): Room[] {
  return words.map((a) => {
    let [farLeft, farRight, up, under] = [a.x, width - right(a), OVER, OVER];
    for (const b of words) {
      if (b === a) continue;
      const gap = Math.max(0, -across(a, b));
      if (isOnLine(a, b) && across(a, b) <= TOUCH) {
        if (b.x > a.x) farRight = Math.min(farRight, gap / 2);
        else farLeft = Math.min(farLeft, gap / 2);
      } else if (middle(b) > middle(a)) under = Math.min(under, Math.max(0, b.y - below(a)) / 2);
      else if (middle(b) < middle(a)) up = Math.min(up, Math.max(0, a.y - below(b)) / 2);
    }
    [farLeft, farRight] = [Math.max(0, farLeft), Math.max(0, farRight)];
    return { left: Math.min(farLeft, BESIDE), right: Math.min(farRight, BESIDE), up, down: under, farLeft, farRight };
  });
}

/** Lines further apart than so many times their height do not belong together. */
const PARAGRAPH = 1.5;

const around = (words: readonly Rect[]): Rect => {
  const [x, y] = [Math.min(...words.map((r) => r.x)), Math.min(...words.map((r) => r.y))];
  return { x, y, w: Math.max(...words.map(right)) - x, h: Math.max(...words.map(below)) - y };
};

/** The order in which the words of a page are read, as their places in the file. A file often has its title at its end:
 * lines go after whatever stands above them, and otherwise stay as the file has them, so that columns, tables and
 * formulas stay whole. */
export function inReadingOrder(words: readonly Rect[]): number[] {
  const blocks: number[][] = [];
  words.forEach((word, i) => {
    const before = words[i - 1];
    const gap = before && word.y - below(before);
    if (before && (isOnLine(before, word) || (gap >= 0 && gap <= PARAGRAPH * Math.min(before.h, word.h)))) blocks.at(-1)!.push(i);
    else blocks.push([i]);
  });
  let left = blocks.map((ids) => ({ ids, at: around(ids.map((i) => words[i])) }));
  const order: number[] = [];
  while (left.length) {
    const next = left.find(({ at }) => !left.some((other) => other.at !== at && across(other.at, at) > 0 && below(other.at) <= at.y + 0.3 * Math.min(other.at.h, at.h)))!;
    order.push(...next.ids);
    left = left.filter((b) => b !== next);
  }
  return order;
}

/** Less than this is no letter. */
const NOTHING = 0.5;

/** One rectangle for each line of what is selected; words far apart on a line, as in a table, have their own. */
export function linesOf(rects: readonly Rect[]): Rect[] {
  const lines: Rect[] = [];
  for (const r of rects) {
    if (r.w < NOTHING || r.h < NOTHING) continue;
    const line = lines.at(-1);
    if (line && isOnLine(line, r) && -across(line, r) <= Math.max(line.h, r.h)) lines[lines.length - 1] = around([line, r]);
    else lines.push({ ...r });
  }
  return lines;
}

/** The words next to each other on the line where words `i` stand, as the first and the last of them. */
export function lineAround(words: readonly Rect[], i: number): [first: number, last: number] {
  const isNext = (a: Rect | undefined, b: Rect | undefined) => !!a && !!b && isOnLine(a, b) && -across(a, b) <= Math.max(a.h, b.h);
  let [first, last] = [i, i];
  while (isNext(words[first - 1], words[first])) first -= 1;
  while (isNext(words[last], words[last + 1])) last += 1;
  return [first, last];
}

/** A piece of text and where it stands: several rectangles when it goes over lines. */
export interface Part { text: string; rects: readonly Rect[] }

/** A gap wider than so much of the height of the words is a space. */
const SPACE = 0.15;

/** Without the signs a file has no letter for. */
const clean = (text: string) => text.replace(/[\u0000\u00AD\uE000-\uF8FF]/g, '').replace(/\s+/g, ' ');
/** The signs in front of the lines of a list; `o` is how Word and PowerPoint write a hollow one. */
const BULLET = /^[•▪◦‣●○■□❑➢➤✓§·o–—-]$/;

/** Parts without the bullet in front of a line, which has a gap after it and is none of the words. */
export function withoutBullets(parts: readonly Part[]): Part[] {
  return parts.filter(({ text, rects: [at] }, i) => {
    const before = parts[i - 1]?.rects.at(-1);
    const next = parts[i + 1]?.rects[0];
    if (!at || !next || !isOnLine(at, next) || (before && isOnLine(before, at))) return true;
    const sign = clean(text).trim();
    return sign !== '' && !(BULLET.test(sign) && -across(at, next) > SPACE * at.h);
  });
}

/** The text of what is selected, put together the way it is read; `newLine` keeps the lines of the page. */
export function textOf(parts: readonly Part[], newLine?: string): string {
  let text = '';
  let last: Rect | null = null;
  for (const part of parts) {
    const words = clean(part.text);
    if (!words.trim()) {
      if (words && text) text += ' ';
      continue;
    }
    const first = part.rects[0];
    if (last && first && text) {
      if (!isOnLine(last, first)) text = newLine ? text.trimEnd() + newLine + words.trimStart() : joinLines(text.trimEnd(), words.trimStart());
      else {
        const wide = isCjk(text.at(-1)!) && isCjk(words[0]) ? 1 : SPACE;
        text += (-across(last, first) > wide * Math.min(last.h, first.h) ? ' ' : '') + words;
      }
    } else text += words;
    last = part.rects.at(-1) ?? last;
  }
  return text.replace(/ {2,}/g, ' ').trim();
}

const CORNER = 2;
const short = (n: number) => Math.round(n * 100) / 100;

/** The outline of marked words on a page of a size: one shape, so that nothing gets darker where lines overlap. */
export function pathOf(rects: readonly CropRect[], page: { w: number; h: number }): string {
  return rects
    .map(({ x, y, w, h }) => {
      const [l, t, wide, high] = [x * page.w, y * page.h, w * page.w, h * page.h];
      const r = short(Math.min(CORNER, wide / 2, high / 2));
      const turn = (dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy}`;
      return `M${short(l + r)} ${short(t)}H${short(l + wide - r)}${turn(r, r)}V${short(t + high - r)}${turn(-r, r)}H${short(l + r)}${turn(-r, -r)}V${short(t + r)}${turn(r, -r)}Z`;
    })
    .join('');
}

/** A line under marked words. */
export const underOf = (rects: readonly CropRect[], page: { w: number; h: number }): string =>
  rects.map(({ x, y, w, h }) => `M${short(x * page.w)} ${short((y + h) * page.h)}H${short((x + w) * page.w)}`).join('');

/** Of 255: what is darker has light words on it. */
const DARK = 100;

/** Whether most of a piece of a picture is dark: the ground of the words that stand there, not their letters. */
export function isDark(pixels: Uint8ClampedArray): boolean {
  const light: number[] = [];
  for (let i = 0; i < pixels.length; i += 4) light.push(pixels[i + 3] < 128 ? 255 : 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]);
  return light.sort((a, b) => a - b)[Math.floor(light.length / 2)] < DARK;
}

const area = (rects: readonly Rect[]) => rects.reduce((sum, r) => sum + r.w * r.h, 0);

/** The marked words at a point of the page (fractions of it); of several that are there, those with the least around. */
export function quoteAt<M extends { rects: readonly CropRect[] }>(marks: readonly M[], x: number, y: number): M | null {
  return marks
    .filter(({ rects }) => rects.some((r) => r.x <= x && x <= right(r) && r.y <= y && y <= below(r)))
    .reduce<M | null>((best, m) => (!best || area(m.rects) < area(best.rects) ? m : best), null);
}

/** Words measured twice are not at the very same place; half a letter is none. Fractions of the page. */
const SAME = 0.004;

const areIn = (inner: readonly TextRange[], outer: readonly TextRange[]) =>
  inner.length > 0 && inner.every((r) => outer.some((o) => o.paragraphIndex === r.paragraphIndex && o.start <= r.start && o.end >= r.end));

/** Whether all the words of `b` are among those of `a`: by where they stand on the page, or, while that is not known of
 * both, in the original that one of the `boxes` has of it. What is framed covers only itself. */
export function covers(a: Quote, b: Quote, boxes: readonly CanvasBox[] = []): boolean {
  if (isOnPage(a) && isOnPage(b)) {
    if (a.sourceId !== b.sourceId || !a.region !== !b.region) return false;
    if (!a.rects.length || !b.rects.length) {
      const box = saidIn(boxes, b);
      return !!box && areIn(rangesIn(box, b), rangesIn(box, a));
    }
    const isIn = (inner: CropRect[], outer: CropRect[]) =>
      inner.every((r) => outer.some((o) => o.x <= r.x + SAME && o.y <= r.y + SAME && right(o) >= right(r) - SAME && below(o) >= below(r) - SAME));
    return a.page === b.page && isIn(b.rects, a.rects) && (!a.region || isIn(a.rects, b.rects));
  }
  if (isOnPage(a) || isOnPage(b)) return false;
  return a.boxId === b.boxId && !!a.written === !!b.written && areIn(b.ranges, a.ranges);
}
