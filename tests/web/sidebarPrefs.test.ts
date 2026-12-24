// What the sidebars remember on this computer: the chat on the right, and which sidebar was opened last.
import { beforeEach, describe, expect, it } from 'vitest';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';

const KEY = 'maxresearch.sidebar.v1';
const prefs = () => useSidebarPrefs.getState();
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? '{}').state;
const storeAs = (state: Record<string, unknown>) => localStorage.setItem(KEY, JSON.stringify({ state, version: 0 }));

beforeEach(() => {
  localStorage.clear();
  useSidebarPrefs.setState(SIDEBAR_DEFAULTS);
});

describe('the chat on the right (2026-12-21)', () => {
  it('starts shown, 360 wide, and is the most important sidebar until another one is opened', () => {
    expect(prefs()).toMatchObject({ chatOpen: true, chatWidth: 360, recent: ['chat', 'documents', 'tree'] });
  });

  it('is kept between 280 and 560', () => {
    prefs().setChatWidth(10);
    expect(prefs().chatWidth).toBe(280);
    prefs().setChatWidth(9999);
    expect(prefs().chatWidth).toBe(560);
  });

  it('opening a sidebar makes it the most important; hiding one does not change the order', () => {
    prefs().setTreeSidebarOpen(true);
    expect(prefs().recent).toEqual(['tree', 'chat', 'documents']);
    prefs().setOpen(false);
    expect(prefs().recent).toEqual(['tree', 'chat', 'documents']);
    prefs().setOpen(true);
    expect(prefs().recent).toEqual(['documents', 'tree', 'chat']);
    prefs().setChatOpen(false);
    prefs().setChatOpen(true);
    expect(prefs().recent[0]).toBe('chat');
    prefs().bump('tree');
    expect(prefs().recent[0]).toBe('tree');
    expect(stored()).toMatchObject({ chatOpen: true, recent: ['tree', 'chat', 'documents'] });
  });

  it('what an older version stored shows the chat, and an order that makes no sense is the default one', async () => {
    storeAs({ open: true, width: 260, treeSidebarOpen: false, treeSidebarWidth: 300, recent: ['tree', 'bogus', 'tree'] });
    await useSidebarPrefs.persist.rehydrate();
    expect(prefs()).toMatchObject({ treeSidebarOpen: false, treeSidebarWidth: 300, chatOpen: true, chatWidth: 360, recent: ['tree', 'chat', 'documents'] });
  });
});
