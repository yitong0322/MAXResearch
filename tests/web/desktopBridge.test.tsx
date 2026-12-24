// The desktop app closes its window only after the page has saved: it calls window.__maxresearchFlush() and waits.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NoteBlock } from '../../src/web/components/boxes/NoteBlock';
import { installDesktopBridge } from '../../src/web/desktopBridge';
import { configureWorkspaceStore, findBox, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import type { NoteBox, WorkspaceSnapshot } from '../../src/shared/types';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';

describe('desktop bridge', () => {
  it('window.__maxresearchFlush sends the pending change at once and resolves only after it is saved', async () => {
    let finishSave: () => void = () => {};
    const save = vi.fn(
      (_s: WorkspaceSnapshot) =>
        new Promise<void>((resolve) => {
          finishSave = resolve;
        }),
    );
    configureWorkspaceStore({ save, saveDebounceMs: 60_000 });
    useWorkspaceStore.getState().reset();
    useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());

    const uninstall = installDesktopBridge();
    useWorkspaceStore.getState().setView('tree'); // a save is now due in 60 s
    expect(save).not.toHaveBeenCalled();

    let flushed = false;
    const flushing = window.__maxresearchFlush!().then(() => {
      flushed = true;
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].workspace.view).toBe('tree');
    expect(flushed).toBe(false); // still waiting for the server

    finishSave();
    await flushing;
    expect(flushed).toBe(true);

    uninstall();
    expect(window.__maxresearchFlush).toBeUndefined();
  });

  it('what one is still writing is saved as well, although nobody has clicked anywhere else', async () => {
    const save = vi.fn(async (_s: WorkspaceSnapshot) => {});
    configureWorkspaceStore({ save, saveDebounceMs: 60_000 });
    useWorkspaceStore.getState().reset();
    useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
    const uninstall = installDesktopBridge();
    render(<NoteBlock box={findBox(useWorkspaceStore.getState(), SAMPLE_IDS.note, 'note') as NoteBox} selected={false} />);
    fireEvent.doubleClick(document.querySelector('[data-note-content]')!);
    fireEvent.change(screen.getByRole('textbox', { name: '编辑笔记' }), { target: { value: '写到一半的话' } });
    await act(() => window.__maxresearchFlush!());
    const saved = save.mock.calls.at(-1)?.[0].boxes.find((b) => b.id === SAMPLE_IDS.note) as NoteBox | undefined;
    expect(saved?.payload.markdownContent).toBe('写到一半的话');
    uninstall();
  });

  it('resolves right away when nothing is waiting to be saved', async () => {
    const save = vi.fn(async (_s: WorkspaceSnapshot) => {});
    configureWorkspaceStore({ save, saveDebounceMs: 60_000 });
    useWorkspaceStore.getState().reset();
    useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
    const uninstall = installDesktopBridge();
    await window.__maxresearchFlush!();
    expect(save).not.toHaveBeenCalled();
    uninstall();
  });
});
