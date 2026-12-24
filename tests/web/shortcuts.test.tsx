import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { shouldIgnoreCanvasShortcut, useCanvasShortcuts } from '../../src/web/utils/shortcuts';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';

const store = () => useWorkspaceStore.getState();
const view = () => store().snapshot!.workspace.view;
const level = () => store().snapshot!.workspace.views[view()].level;

beforeEach(() => {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(makeSampleSnapshot());
});

describe('where one writes, keys are for writing', () => {
  it('in a field, a text area, and whatever can be written in', () => {
    document.body.innerHTML = '<input /><textarea></textarea><div contenteditable="true"><span></span></div><p></p>';
    const ignored = (selector: string) => shouldIgnoreCanvasShortcut(document.querySelector(selector));
    expect(['input', 'textarea', 'div', 'span', 'p'].map(ignored)).toEqual([true, true, true, true, false]);
    expect(shouldIgnoreCanvasShortcut(null)).toBe(false);
    document.body.innerHTML = '';
  });
});

describe('keys of the canvas', () => {
  const search = vi.fn();
  function Keys() {
    useCanvasShortcuts({ onOpenSearch: search });
    return <input aria-label="field" />;
  }
  const press = (key: string, more: object = {}, at: Element = document.body) => fireEvent.keyDown(at, { key, ...more });
  beforeEach(() => void search.mockReset());

  it('1 2 3 are the three views, and no other number is one', () => {
    render(<Keys />);
    press('2');
    expect(view()).toBe('nested');
    press('3');
    expect(view()).toBe('read');
    press('4');
    press('0');
    expect(view()).toBe('read');
    press('1');
    expect(view()).toBe('tree');
  });

  it('[ is less text and ] more, as far as there is', () => {
    render(<Keys />);
    expect(level()).toBe('full');
    press(']');
    expect(level()).toBe('full');
    press('[');
    expect(level()).toBe('takeaway');
    press('[');
    press('[');
    expect(level()).toBe('topic');
    press(']');
    expect(level()).toBe('takeaway');
  });

  it('⌘Z and ⌘⇧Z go back and forth, ⌘K and ⌘F open the search', () => {
    render(<Keys />);
    act(() => store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent: '改过' }));
    const note = () => store().snapshot!.boxes.find((b) => b.id === SAMPLE_IDS.note)!.payload;
    press('z', { metaKey: true });
    expect(note()).not.toMatchObject({ markdownContent: '改过' });
    press('z', { metaKey: true, shiftKey: true });
    expect(note()).toMatchObject({ markdownContent: '改过' });
    press('k', { metaKey: true });
    press('f', { metaKey: true });
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('over the canvas something is opened large: the view behind it stays; what one has marked there can be taken back', () => {
    render(
      <>
        <Keys />
        <div role="dialog" aria-modal="true" />
      </>,
    );
    act(() => store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent: '改过' }));
    press('2');
    press('[');
    expect([view(), level()]).toEqual(['read', 'full']);
    press('z', { metaKey: true });
    expect(store().canUndo()).toBe(false);
  });

  it('none of them does anything while one writes', () => {
    render(<Keys />);
    act(() => store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent: '改过' }));
    const field = screen.getByLabelText('field');
    press('2', {}, field);
    press('[', {}, field);
    press('z', { metaKey: true }, field);
    press('k', { metaKey: true }, field);
    expect([view(), level()]).toEqual(['read', 'full']);
    expect(store().canUndo()).toBe(true);
    expect(search).not.toHaveBeenCalled();
  });
});
