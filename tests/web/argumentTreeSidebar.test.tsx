// The second sidebar on the left, between the documents and the canvas: the argument tree of the open document under
// its title (the tree itself is in argumentTreeSection.test.tsx). Hidden and shown as a whole, its width changed from its
// right edge, both kept on this computer; a window too small for the sidebars makes this one narrower first
// (chromeLayout.test.ts). The chat is hidden here: its button on the top row takes 53 of the room.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ArgumentTreeSidebar } from '../../src/web/components/panels/ArgumentTreeSidebar';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { useSidebarUi } from '../../src/web/store/sidebarUi';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { makeSampleSnapshot } from '../helpers';
import { setWindowSize } from '../helpers/windowSize';

const prefs = () => useSidebarPrefs.getState();
const sidebar = () => screen.getByRole('complementary', { name: '论证脉络侧栏' });
const edge = () => screen.getByRole('separator', { name: '调整论证脉络宽度' });

beforeEach(() => {
  localStorage.clear();
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS, chatOpen: false });
  useSidebarUi.setState({ renamingId: null, closedTreeNodeIds: [], selectedTreeNodeId: null });
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
  useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
});

describe('the sidebar', () => {
  it('holds the argument tree of the open document under its title', () => {
    render(<ArgumentTreeSidebar />);
    const tree = within(sidebar()).getByRole('navigation', { name: '论证脉络树' });
    expect(within(tree).getAllByRole('treeitem').length).toBeGreaterThan(0);
    expect(within(sidebar()).getByText('论证脉络').compareDocumentPosition(tree) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("its title row is level with the documents sidebar's and with the controls over the canvas", () => {
    render(<ArgumentTreeSidebar />);
    expect(within(sidebar()).getByText('论证脉络').parentElement!.style.padding).toBe('24px 8px 9px 14px');
  });

  it('收起论证脉络 hides it, and that is remembered', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSidebar />);
    await user.click(within(sidebar()).getByRole('button', { name: '收起论证脉络' }));
    expect(prefs().treeSidebarOpen).toBe(false);
  });

  it('keys pressed in it never reach the canvas, as in the documents sidebar', () => {
    render(<ArgumentTreeSidebar />);
    expect(sidebar()).toHaveClass('nokey');
  });
});

describe('its width', () => {
  it('is the stored width, with a line on its right and the edge that changes it there', () => {
    useSidebarPrefs.setState({ treeSidebarWidth: 300 });
    render(<ArgumentTreeSidebar />);
    expect(sidebar().style.width).toBe('300px');
    expect(sidebar().style.borderRight).toBe('0.5px solid var(--sk-border)');
    expect(edge()).toHaveAttribute('data-side', 'right');
    expect([edge().getAttribute('aria-valuemin'), edge().getAttribute('aria-valuenow')]).toEqual(['200', '300']);
  });

  it('in a narrow window it gives way before the documents do, and the stored width is kept for later', () => {
    render(<ArgumentTreeSidebar />);
    expect(edge()).toHaveAttribute('aria-valuemax', '319'); // 1512 − 880 − 53 − the documents' 260
    setWindowSize(1340, 800);
    expect(sidebar().style.width).toBe('200px');
    expect([edge().getAttribute('aria-valuenow'), edge().getAttribute('aria-valuemax')]).toEqual(['200', '200']);
    expect(prefs().treeSidebarWidth).toBe(260);
    setWindowSize(1512, 900);
    expect(sidebar().style.width).toBe('260px');
  });

  it('its right edge drags it wider to the right, as far as the canvas and the documents leave, and narrower down to 200', () => {
    render(<ArgumentTreeSidebar />);
    fireEvent.mouseDown(edge(), { clientX: 520, button: 0, detail: 1 });
    fireEvent.mouseMove(window, { clientX: 572 });
    expect(prefs().treeSidebarWidth).toBe(312);
    expect(edge()).toHaveAttribute('aria-valuenow', '312');
    fireEvent.mouseMove(window, { clientX: 9999 });
    expect(prefs().treeSidebarWidth).toBe(319);
    fireEvent.mouseMove(window, { clientX: -9999 });
    expect(prefs().treeSidebarWidth).toBe(200);
    fireEvent.mouseUp(window);
    fireEvent.mouseMove(window, { clientX: 1000 }); // not dragging any more
    expect(prefs().treeSidebarWidth).toBe(200);
  });

  it('with the documents sidebar hidden it may take the room the documents leave, less the button that stands in for them', () => {
    useSidebarPrefs.setState({ open: false });
    setWindowSize(1300, 800);
    render(<ArgumentTreeSidebar />);
    fireEvent.mouseDown(edge(), { clientX: 260, button: 0, detail: 1 });
    fireEvent.mouseMove(window, { clientX: 9999 });
    expect(prefs().treeSidebarWidth).toBe(310); // 1300 − 880 − 57 − 53
    fireEvent.mouseUp(window);
  });

  it('only the main mouse button drags the edge', () => {
    render(<ArgumentTreeSidebar />);
    fireEvent.mouseDown(edge(), { clientX: 520, button: 2 });
    fireEvent.mouseMove(window, { clientX: 572 });
    expect(prefs().treeSidebarWidth).toBe(260);
  });

  it('from the keyboard: → wider and ← narrower by 16, Home the narrowest, End the widest the window leaves', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSidebar />);
    act(() => edge().focus());
    await user.keyboard('{ArrowRight}');
    expect(prefs().treeSidebarWidth).toBe(276);
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(prefs().treeSidebarWidth).toBe(244);
    await user.keyboard('{End}');
    expect(prefs().treeSidebarWidth).toBe(319);
    await user.keyboard('{Home}');
    expect(prefs().treeSidebarWidth).toBe(200);
  });

  it('a double click on the edge puts 260 back', () => {
    useSidebarPrefs.setState({ treeSidebarWidth: 340 });
    render(<ArgumentTreeSidebar />);
    fireEvent.mouseDown(edge(), { clientX: 600, button: 0, detail: 1 });
    fireEvent.mouseUp(window, { clientX: 600 });
    expect(prefs().treeSidebarWidth).toBe(340); // a click is no move: what is stored stays
    fireEvent.mouseDown(edge(), { clientX: 560, button: 0, detail: 2 });
    expect(prefs().treeSidebarWidth).toBe(260);
    fireEvent.mouseMove(window, { clientX: 630 }); // a shaky second click is not a drag
    fireEvent.mouseUp(window, { clientX: 630 });
    expect(prefs().treeSidebarWidth).toBe(260);
  });

  it('a move that leaves it as wide as it is drawn stores nothing: a width the window cannot show yet is kept', () => {
    useSidebarPrefs.setState({ treeSidebarWidth: 480 });
    render(<ArgumentTreeSidebar />);
    expect(sidebar().style.width).toBe('319px');
    fireEvent.mouseDown(edge(), { clientX: 579, button: 0, detail: 1 });
    fireEvent.mouseMove(window, { clientX: 1000 }); // past the widest the window leaves
    expect(prefs().treeSidebarWidth).toBe(480);
    fireEvent.mouseUp(window);
  });
});
