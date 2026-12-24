import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { FilterPopover } from '../../src/web/components/panels/FilterPopover';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';

const store = () => useWorkspaceStore.getState();

beforeEach(() => {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(makeSampleSnapshot());
});

describe('the filter', () => {
  const button = () => screen.getByRole('button', { name: /^筛选/ });
  const panel = () => screen.getByRole('dialog', { name: '筛选' });
  const chip = (name: string) => within(panel()).getByRole('button', { name });

  it('is an icon with its name; everything one can have on a card is on at first, and the cards with none of it', () => {
    render(<FilterPopover />);
    expect(button().textContent).toBe('');
    expect(button()).toHaveAttribute('title', '筛选');
    expect(button().querySelector('svg')).not.toBeNull();
    expect(button()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button());
    expect(within(panel()).getByText('显示')).toBeInTheDocument();
    const chips = within(panel()).getAllByRole('button');
    expect(chips.map((b) => b.textContent)).toEqual([
      '核心主张', '方法 / 公式', '实验证据', '存疑 / 局限', '高亮', '下划线', '批注', '笔记', '追问', '互动演示', '文献', '图表', '仅作者假设', '没有标记的',
    ]);
    expect(chips.every((b) => b.getAttribute('aria-pressed') === 'true')).toBe(true);
    expect(within(panel()).queryByRole('button', { name: '全部显示' })).toBeNull();
  });

  it('a press on a kind hides it, a press again brings it back; the button says what is hidden', () => {
    render(<FilterPopover />);
    fireEvent.click(button());
    fireEvent.click(chip('没有标记的'));
    fireEvent.click(chip('笔记'));
    fireEvent.click(chip('存疑 / 局限'));
    // in the order of the chips
    expect(store().ui.hidden).toEqual(['critique', 'note', 'unmarked']);
    expect(chip('笔记')).toHaveAttribute('aria-pressed', 'false');
    expect(chip('追问')).toHaveAttribute('aria-pressed', 'true');
    expect(button()).toHaveAttribute('title', '筛选：不看存疑 / 局限、笔记、没有标记的');
    expect(button()).toHaveAttribute('aria-pressed', 'true');
    expect(button().textContent).toBe(''); // it never moves the tools beside it
    fireEvent.click(chip('笔记'));
    expect(store().ui.hidden).toEqual(['critique', 'unmarked']);
    fireEvent.click(chip('全部显示'));
    expect(store().ui.hidden).toEqual([]);
    expect(within(panel()).queryByRole('button', { name: '全部显示' })).toBeNull();
    expect(button()).toHaveAttribute('title', '筛选');
  });

  it('a colour of highlighting has its colour on its button', () => {
    render(<FilterPopover />);
    fireEvent.click(button());
    const dot = (name: string) => chip(name).querySelector<HTMLElement>('[data-dot]')?.style.background ?? null;
    expect([dot('核心主张'), dot('方法 / 公式'), dot('实验证据'), dot('存疑 / 局限')]).toEqual([
      'var(--sk-yellow-solid)', 'var(--sk-blue-solid)', 'var(--sk-green-solid)', 'var(--sk-red-solid)',
    ]);
    expect(dot('笔记')).toBeNull();
  });

  it('closes with Escape and with a press elsewhere, and what is hidden stays hidden', () => {
    render(<FilterPopover />);
    fireEvent.click(button());
    fireEvent.click(chip('文献'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(button());
    fireEvent(document.body, new Event('pointerdown', { bubbles: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store().ui.hidden).toEqual(['citation']);
  });

  it('lies solid over the canvas, also over a drawer it reaches', () => {
    render(<FilterPopover />);
    fireEvent.click(button());
    expect(panel().style.background).toBe('var(--sk-card)');
    act(() => store().openPdfPreview(SAMPLE_IDS.source, 1));
    expect(panel().style.background).toBe('var(--sk-card)');
  });
});
