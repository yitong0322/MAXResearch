// The one bar of the canvas, and the page counter.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { PageCounter } from '../../../src/web/components/paper/PageCounter';
import { ViewBar } from '../../../src/web/components/paper/ViewBar';
import { setSight } from '../../../src/web/store/sight';
import { configureWorkspaceStore, useWorkspaceStore } from '../../../src/web/store/workspaceStore';
import { makePaper } from '../../helpers/paper';

const store = () => useWorkspaceStore.getState();

beforeEach(() => {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(makePaper({ tree: [{ title: 'A', pages: [1, 10] }, { title: 'B', pages: [11, 20] }] }));
  setSight({ page: null, sectionId: null });
});

describe('the bar of views', () => {
  const view = (name: string) => screen.getByRole('radio', { name });
  const level = () => screen.getByRole('button', { name: /^文字多少/ });
  const items = () => screen.queryAllByRole('menuitemradio');

  it('has the three views and nothing else to choose from: tree, boxes, reading from left to right, each an icon without words', () => {
    render(<ViewBar />);
    expect(screen.getAllByRole('radiogroup')).toHaveLength(1);
    expect(screen.getAllByRole('radio').map((r) => r.getAttribute('aria-label'))).toEqual(['树状图', '嵌套框', '通读']);
    for (const r of screen.getAllByRole('radio')) {
      expect(r).toHaveTextContent(/^$/);
      expect(r.querySelector('svg')).not.toBeNull();
    }
    expect(document.querySelectorAll('.sk-pills-thumb')).toHaveLength(1);
    expect(view('通读')).toHaveAttribute('aria-checked', 'true');
    expect(view('嵌套框')).toHaveAttribute('title', '嵌套框（2）');
    fireEvent.click(view('树状图'));
    expect(store().snapshot!.workspace.view).toBe('tree');
    expect(view('树状图')).toHaveAttribute('aria-checked', 'true');
  });

  it('at its end it says how much text there is: each view has its own', () => {
    render(<ViewBar />);
    expect(level()).toHaveTextContent('Full');
    fireEvent.click(view('嵌套框'));
    expect(level()).toHaveTextContent('Takeaway');
    fireEvent.click(view('树状图'));
    expect(level()).toHaveTextContent('Topic');
  });

  it('pressed, it offers the three amounts; one is chosen and the menu is gone', () => {
    render(<ViewBar />);
    fireEvent.click(level());
    expect(items().map((i) => [i.textContent, i.getAttribute('aria-checked')])).toEqual([['Full', 'true'], ['Takeaway', 'false'], ['Topic', 'false']]);
    fireEvent.click(items()[1]);
    expect(store().snapshot!.workspace.views.read.level).toBe('takeaway');
    expect(items()).toHaveLength(0);
    expect(level()).toHaveFocus();
  });

  it('with the keys: up and down go round, Escape closes it and leaves everything as it was', () => {
    render(<ViewBar />);
    fireEvent.click(level());
    expect(items()[0]).toHaveFocus();
    fireEvent.keyDown(items()[0], { key: 'ArrowUp' });
    expect(items()[2]).toHaveFocus();
    fireEvent.keyDown(items()[2], { key: 'ArrowDown' });
    expect(items()[0]).toHaveFocus();
    fireEvent.keyDown(items()[0], { key: 'Escape' });
    expect(items()).toHaveLength(0);
    expect(level()).toHaveFocus();
    expect(store().snapshot!.workspace.views.read.level).toBe('full');
  });

  it('a press elsewhere closes the menu', () => {
    render(<ViewBar />);
    fireEvent.click(level());
    fireEvent(document.body, new Event('pointerdown', { bubbles: true }));
    expect(items()).toHaveLength(0);
  });
});

describe('the page counter', () => {
  const on = (page: number) => act(() => setSight({ page: { sourceId: 'src', page }, sectionId: null }));
  const button = () => screen.queryByRole('button', { name: /^第 \d+ 页，共/ });
  const field = () => screen.getByRole('textbox', { name: '到第几页' });
  const go = (value: string) => {
    fireEvent.click(button()!);
    fireEvent.change(field(), { target: { value } });
    fireEvent.submit(field().closest('form')!);
  };

  it('is there while a page is in the window, and says which', () => {
    render(<PageCounter />);
    expect(button()).toBeNull();
    on(13);
    expect(button()).toHaveAccessibleName('第 13 页，共 20 页');
    expect(button()).toHaveTextContent('P.13 / 20');
  });

  it('takes a number and goes there, to the last page when it is too high', () => {
    render(<PageCounter />);
    on(13);
    go('7');
    expect(store().ui.goTo).toMatchObject({ kind: 'page', sourceId: 'src', page: 7 });
    expect(button()).not.toBeNull();
    go('99');
    expect(store().ui.goTo).toMatchObject({ page: 20 });
    go('0');
    expect(store().ui.goTo).toMatchObject({ page: 1 });
  });

  it('letters do not get in; nothing typed, Escape and leaving it go nowhere', () => {
    render(<PageCounter />);
    on(13);
    fireEvent.click(button()!);
    fireEvent.change(field(), { target: { value: '1a2' } });
    expect(field()).toHaveValue('12');
    fireEvent.keyDown(field(), { key: 'Escape' });
    fireEvent.click(button()!);
    fireEvent.blur(field());
    go('');
    expect(store().ui.goTo).toBeNull();
  });
});

describe('both together', () => {
  it('the bar does not mistake the menu of amounts for its own options', () => {
    render(<ViewBar />);
    fireEvent.click(screen.getByRole('button', { name: /^文字多少/ }));
    expect(within(screen.getByRole('radiogroup', { name: '视图' })).queryByRole('menu')).toBeNull();
  });
});
