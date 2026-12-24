import { describe, expect, it } from 'vitest';
import { filterOutline, outlineOf } from '../../../src/shared/outline';
import type { PaperView, TextLevel } from '../../../src/shared/types';
import { follow, type Shown } from '../../../src/web/views/follow';
import { sceneOf } from '../../../src/web/views/scene';
import { alike, openingViewport } from '../../../src/web/views/stage';
import { allBut, cardId, highlight, makePaper, nodeId, onPage, type Section } from '../../helpers/paper';

// ten sections in two chapters, each on two pages
const sections = (from: number): Section[] => Array.from({ length: 5 }, (_, i) => ({ title: `s${from + i}`, pages: [(from + i) * 2 - 1, (from + i) * 2] as [number, number] }));
const tree: Section[] = [{ title: 'A', kids: sections(1) }, { title: 'B', kids: sections(6) }];
const paper = makePaper({ tree, pageCount: 20, extras: (ws) => [highlight(ws, 'h', onPage(13, 'A'))] }); // in s7, on pages 13 and 14
const stage = { w: 968, h: 900, cover: 0 };

function show(view: PaperView, level: TextLevel, { height = 100, opened = [] as string[], marked = false, compare = false } = {}): Shown {
  const outline = filterOutline(outlineOf(paper), marked ? allBut('claim') : []);
  const { layout } = sceneOf({ outline, edges: [], sources: paper.sources, view, level, opened: new Set(opened), onlyCited: marked, compare, sizeOf: (id) => (id.startsWith('label:') || id === 'root' ? { w: 100, h: 30 } : { w: 0, h: height }), ratioOf: () => 0.75 });
  return { view, level, outline, layout };
}
const at = (s: Shown, id: string) => s.layout.items.find((i) => i.id === id)!;
const top = (s: Shown, id: string, v: { y: number; zoom: number }) => Math.round(at(s, id).y * v.zoom + v.y);
const open = (s: Shown) => openingViewport(s.view, s.layout.bounds, stage, s.layout.fit);
/** The window with a piece at the top, under the buttons. */
const on = (s: Shown, id: string) => ({ ...open(s), y: 84 - at(s, id).y * open(s).zoom });

describe('what one is reading stays where it is', () => {
  it('when cards above it grow, as they do while a file is being read in', () => {
    const before = show('read', 'full');
    const after = show('read', 'full', { height: 1200 });
    const now = on(before, 'page:src:13');
    const then = follow(before, after, now, { stage });
    expect(at(after, 'page:src:13').y).toBeGreaterThan(at(before, 'page:src:13').y);
    expect(top(after, 'page:src:13', then)).toBe(84);
    expect(alike(then, { ...now, y: then.y })).toBe(true);
  });

  it('and nothing moves when what grows is below', () => {
    const before = show('read', 'full');
    const after = show('read', 'full', { height: 1200 });
    expect(alike(follow(before, after, open(before), { stage }), open(before))).toBe(true);
  });

  it('a section that is opened stays under the pointer, whatever is at the top', () => {
    const before = show('read', 'takeaway');
    const after = show('read', 'takeaway', { opened: [nodeId('s7')] });
    const now = open(before);
    const row = `gist:${nodeId('s7')}`;
    expect(top(after, row, follow(before, after, now, { stage, pin: row }))).toBe(top(before, row, now));
  });
});

describe('with the Chinese of the pages beside them, or without', () => {
  it('a window as wide as the file stays so, and what one was reading stays at its height', () => {
    const before = show('read', 'full');
    const after = show('read', 'full', { compare: true, height: 300 });
    const now = on(before, 'page:src:13');
    const then = follow(before, after, now, { stage });
    expect(then.zoom).toBeCloseTo(920 / 1172);
    expect(top(after, 'page:src:13', then)).toBe(84);
    const back = follow(after, before, then, { stage });
    expect(back.zoom).toBeCloseTo(920 / 988);
    expect(top(before, 'page:src:13', back)).toBe(84);
  });

  it('one who chose the size of the letters keeps it', () => {
    const before = show('read', 'full');
    const after = show('read', 'full', { compare: true, height: 300 });
    const zoom = 1.2;
    const now = { x: 0, y: 84 - at(before, 'page:src:13').y * zoom, zoom };
    const then = follow(before, after, now, { stage });
    expect(then.zoom).toBe(zoom);
    expect(top(after, 'page:src:13', then)).toBe(84);
  });
});

describe('with more or less text', () => {
  it('the same section stays at the same height on screen', () => {
    const before = show('read', 'full');
    const after = show('read', 'takeaway', { height: 400 });
    const then = follow(before, after, on(before, 'page:src:13'), { stage });
    expect(top(after, `gist:${nodeId('s7')}`, then)).toBe(84);
    const [left, right] = [then.x, 968 - (640 * then.zoom + then.x)];
    expect(Math.round(left)).toBe(Math.round(right));
  });

  it('and back', () => {
    const before = show('read', 'takeaway');
    const after = show('read', 'full');
    const then = follow(before, after, on(before, `gist:${nodeId('s7')}`), { stage });
    expect(top(after, 'page:src:13', then)).toBe(84);
  });

  it('a row stays in the window also when the page it stands for had been read halfway', () => {
    const before = show('read', 'full');
    const after = show('read', 'takeaway', { height: 400 });
    const halfway = on(before, 'page:src:13');
    const then = follow(before, after, { ...halfway, y: halfway.y - 250 }, { stage });
    expect(top(after, `gist:${nodeId('s7')}`, then)).toBe(84);
  });

  it('a section that begins a chapter brings the name of the chapter with it', () => {
    const before = show('read', 'full');
    const after = show('read', 'takeaway', { height: 400 });
    expect(top(after, `heading:${nodeId('B')}`, follow(before, after, on(before, 'page:src:11'), { stage }))).toBe(84);
    expect(top(after, `heading:${nodeId('A')}`, follow(before, after, open(before), { stage }))).toBe(84);
  });

  it('a short list does not leave the window empty', () => {
    const before = show('read', 'full');
    const after = show('read', 'topic');
    const then = follow(before, after, on(before, 'page:src:19'), { stage });
    expect(after.layout.bounds.h * then.zoom).toBeLessThan(900 - 84);
    expect(then.y).toBeCloseTo(84);
  });
});

describe('in another view', () => {
  it('the whole file opens on the pages of the section that was in sight', () => {
    const before = show('nested', 'takeaway');
    const after = show('read', 'full');
    const now = { x: 0, y: 0, zoom: 1 };
    const card = at(before, cardId('s7'));
    const then = follow(before, after, { ...now, x: 968 / 3 - card.x - 50, y: 270 - card.y - 50 }, { stage });
    expect(top(after, 'page:src:13', then)).toBe(84);
  });

  it('boxes: the section that was being read is in view, and nothing moves when it is already', () => {
    const before = show('read', 'full');
    const after = show('nested', 'takeaway');
    const then = follow(before, after, on(before, 'page:src:13'), { stage });
    const y = top(after, cardId('s7'), then);
    expect(y).toBeGreaterThanOrEqual(84);
    expect(y).toBeLessThan(900 - 84);
    expect(follow(before, after, on(before, 'page:src:13'), { stage, saved: then })).toEqual(then);
  });

  it('from the tree, the section that was picked, or else where the other view was left', () => {
    const before = show('tree', 'topic');
    const after = show('read', 'full');
    const saved = on(after, 'page:src:5');
    expect(top(after, 'page:src:13', follow(before, after, open(before), { stage, saved, picked: { kind: 'section', id: nodeId('s7') } }))).toBe(84);
    expect(alike(follow(before, after, open(before), { stage, saved }), saved)).toBe(true);
  });
});

describe('with only some cards left', () => {
  it('shows them, also when what was in sight is gone', () => {
    const before = show('read', 'full');
    const after = show('read', 'full', { marked: true });
    const then = follow(before, after, on(before, 'page:src:3'), { stage });
    const y = top(after, 'page:src:13', then);
    expect(y).toBeGreaterThanOrEqual(84);
    expect(y).toBeLessThan(400);
  });
});
