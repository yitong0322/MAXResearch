import { describe, expect, it } from 'vitest';
import { moveOf } from '../../../src/web/components/paper/useCanvasKeys';
import { matchCanvasShortcut } from '../../../src/web/utils/shortcuts';

const press = (key: string, more: Partial<KeyboardEvent> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: document.body, ...more });

describe('keys for the view', () => {
  it('1 2 3 open the three views, [ and ] show less and more text', () => {
    expect(['1', '2', '3'].map((k) => matchCanvasShortcut(press(k)))).toEqual([{ kind: 'view', view: 'tree' }, { kind: 'view', view: 'nested' }, { kind: 'view', view: 'read' }]);
    expect([matchCanvasShortcut(press('[')), matchCanvasShortcut(press(']'))]).toEqual([{ kind: 'text', step: -1 }, { kind: 'text', step: 1 }]);
    for (const k of ['0', '4', '5', 'a', 'Enter']) expect(matchCanvasShortcut(press(k))).toBeNull();
  });

  it('⌘ with a letter searches, undoes and redoes', () => {
    expect([press('k', { metaKey: true }), press('f', { metaKey: true }), press('z', { metaKey: true }), press('z', { metaKey: true, shiftKey: true }), press('y', { ctrlKey: true })].map((e) => matchCanvasShortcut(e)?.kind)).toEqual(['search', 'search', 'undo', 'redo', 'redo']);
    expect(matchCanvasShortcut(press('1', { metaKey: true }))).toBeNull();
  });

  it('none of them while someone types', () => {
    const field = document.createElement('textarea');
    for (const e of [press('1', { target: field }), press('[', { target: field }), press('z', { metaKey: true, target: field })]) expect(matchCanvasShortcut(e)).toBeNull();
  });
});

describe('reading with the keyboard', () => {
  const stage = { w: 900, h: 900, cover: 0 };
  const move = (key: string, shiftKey = false) => moveOf({ key, shiftKey }, stage);

  it('arrows move a little, Page Down and the space bar by a window that keeps its last lines', () => {
    expect([move('ArrowDown'), move('ArrowUp'), move('ArrowRight')]).toEqual([{ x: 0, y: -60, far: false }, { x: 0, y: 60, far: false }, { x: -60, y: 0, far: false }]);
    const page = move('PageDown')!;
    expect(page.y).toBeLessThan(-600);
    expect(page.y).toBeGreaterThan(-900 + 84 + 100);
    expect([move(' '), move(' ', true), move('PageUp')]).toEqual([page, { ...page, y: -page.y }, { ...page, y: -page.y }]);
  });

  it('Home and End go as far as there is something', () => {
    expect([move('Home')!.y > 1e6, move('End')!.y < -1e6]).toEqual([true, true]);
  });

  it('other keys are not for reading', () => {
    expect([move('a'), move('Tab'), move('Enter')]).toEqual([null, null, null]);
  });
});
