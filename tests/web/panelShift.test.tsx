// A panel that drops from a toolbar button (导入论文, 筛选) is right-aligned to its button. In a window narrower than
// the app supports the tools wrap onto a second line of the top row, and the panel would stick out of the row: over
// the sidebar's edge or off the window. It is moved back inside. The panels are solid: what they lie over are pages,
// white in either theme, and glass over those washes out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { FilterPopover } from '../../src/web/components/panels/FilterPopover';
import { PaperImportButton } from '../../src/web/components/panels/PaperImport';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { shiftInside } from '../../src/web/utils/usePanelShift';
import { makeSampleSnapshot } from '../helpers';

describe('shiftInside: how far to move a panel so it lies inside the row', () => {
  it('inside stays, sticking out moves back, too wide starts at the left', () => {
    expect(shiftInside({ left: 100, right: 500 }, { left: 0, right: 1000 })).toBe(0);
    expect(shiftInside({ left: -40, right: 360 }, { left: 0, right: 1000 })).toBe(40);
    expect(shiftInside({ left: 700, right: 1100 }, { left: 0, right: 1000 })).toBe(-100);
    expect(shiftInside({ left: -100, right: 1100 }, { left: 0, right: 1000 })).toBe(100);
  });
});

describe('the panels of the top row', () => {
  const rect = (left: number, right: number) => ({ left, right, width: right - left, top: 0, bottom: 44, height: 44, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
  /** The row spans 0..524; the button's wrapper, the row's only child, is where `at` says. */
  const lay = (at: [number, number]) =>
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('role') === 'toolbar') return rect(0, 524);
      if (this.parentElement?.getAttribute('role') === 'toolbar') return rect(...at);
      return rect(0, 0);
    });

  beforeEach(() => {
    configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
    useWorkspaceStore.getState().reset();
    useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
  });
  afterEach(() => vi.restoreAllMocks());

  const openImport = () => {
    render(
      <div role="toolbar">
        <PaperImportButton />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: '导入论文' }));
    return screen.getByRole('dialog', { name: '导入论文' });
  };
  const openFilter = () => {
    render(
      <div role="toolbar">
        <FilterPopover />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    return screen.getByRole('dialog', { name: '筛选' });
  };

  it('the import popover (400 wide) is right-aligned to its button while that keeps it inside the row', () => {
    lay([400, 520]); // 120..520
    expect(openImport().style.right).toBe('0px');
  });

  it('the import popover moves inside a row it would stick out of', () => {
    lay([180, 300]); // −100..300: it would start 100 left of the row
    expect(openImport().style.right).toBe('-100px');
  });

  it('the filter popover (300 wide) likewise', () => {
    lay([240, 284]); // −16..284
    expect(openFilter().style.right).toBe('-16px');
  });

  it('nothing is moved where nothing has been laid out (no sizes to go by)', () => {
    expect(openImport().style.right).toBe('0px');
  });

  it.each([['筛选', openFilter], ['导入论文', openImport]])('%s is solid', (_name, open) => {
    const { background, backdropFilter } = open().style;
    expect([background, backdropFilter]).toEqual(['var(--sk-card)', 'none']);
  });
});
