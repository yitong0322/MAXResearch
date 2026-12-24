// Which documents have a paper being taken apart (拆解) in this window, and what the server made for a document
// while that document was being read.
import { beforeEach, describe, expect, it } from 'vitest';
import { collectMissed, isIngestRunning, rememberMissed, stopIngest, takeMissed, useIngestActivity } from '../../src/web/store/ingestActivity';
import { createWorkspace, emptySnapshot } from '../../src/shared/factories';
import type { WorkspaceSnapshot } from '../../src/shared/types';

const begin = (id: string, stop?: () => void) => useIngestActivity.getState().begin(id, stop);

beforeEach(() => {
  useIngestActivity.setState({ running: {} });
  for (const id of ['ws_a', 'ws_b']) stopIngest(id);
});

describe('which documents have a run in this window', () => {
  it('counts the runs of each document and forgets a document when its last run is over', () => {
    expect(isIngestRunning('ws_a')).toBe(false);
    const first = begin('ws_a');
    const second = begin('ws_a');
    expect(isIngestRunning('ws_a')).toBe(true);
    expect(isIngestRunning('ws_b')).toBe(false);
    first();
    expect(isIngestRunning('ws_a')).toBe(true);
    second();
    expect(isIngestRunning('ws_a')).toBe(false);
    expect(useIngestActivity.getState().running).toEqual({});
  });

  it('ending the same run twice counts once', () => {
    const first = begin('ws_a');
    begin('ws_a');
    first();
    first();
    expect(isIngestRunning('ws_a')).toBe(true);
  });

  it('stopIngest stops every run of that document and no run of another one', () => {
    const stopped: string[] = [];
    begin('ws_a', () => stopped.push('a1'));
    begin('ws_a', () => stopped.push('a2'));
    begin('ws_b', () => stopped.push('b1'));
    stopIngest('ws_a');
    expect(stopped).toEqual(['a1', 'a2']);
  });

  it('a run is stopped once, however often its document is deleted', () => {
    const stopped: string[] = [];
    const over = begin('ws_a', () => stopped.push('a1'));
    stopIngest('ws_a');
    stopIngest('ws_a');
    expect(stopped).toEqual(['a1']);
    expect(isIngestRunning('ws_a')).toBe(true); // until the run itself says it is over
    over();
    expect(isIngestRunning('ws_a')).toBe(false);
  });

  it('a run that is over is not stopped afterwards', () => {
    const stopped: string[] = [];
    const over = begin('ws_a', () => stopped.push('a1'));
    over();
    stopIngest('ws_a');
    expect(stopped).toEqual([]);
  });
});

describe('what the server made for a document that is being read', () => {
  const s = emptySnapshot(createWorkspace('A', 'ws_a'));
  const titled = (title: string) => (was: WorkspaceSnapshot): WorkspaceSnapshot => ({ ...was, workspace: { ...was.workspace, title: was.workspace.title + title } });
  const missed = (id: string) => takeMissed(id)?.(s).workspace.title ?? null;

  it('is not kept for a document nobody is reading: the copy a later read gets has it', () => {
    rememberMissed('ws_a', titled('1'));
    expect(missed('ws_a')).toBeNull();
  });

  it('is done to the document that was read in the order it came, each document apart', () => {
    const done = [collectMissed('ws_a'), collectMissed('ws_b')];
    for (const title of ['1', '2', '3']) rememberMissed('ws_a', titled(title));
    rememberMissed('ws_b', titled('9'));
    expect([missed('ws_a'), missed('ws_b')]).toEqual(['A123', 'A9']);
    done.forEach((d) => d());
  });

  it('taking it empties it', () => {
    const done = collectMissed('ws_a');
    rememberMissed('ws_a', titled('1'));
    expect([missed('ws_a'), missed('ws_a')]).toEqual(['A1', null]);
    done();
  });

  it('is kept until every reader of the document is done; what nobody took is forgotten then', () => {
    const first = collectMissed('ws_a');
    const second = collectMissed('ws_a');
    first();
    first(); // being done twice counts once
    // the second read is still on its way: what arrives now is kept for it
    rememberMissed('ws_a', titled('1'));
    expect(missed('ws_a')).toBe('A1');
    rememberMissed('ws_a', titled('2'));
    second();
    expect(missed('ws_a')).toBeNull(); // the read was given up; a later one starts from the server's copy
    rememberMissed('ws_a', titled('3'));
    expect(missed('ws_a')).toBeNull();
  });

  it('stopIngest forgets what was kept for a document that is being deleted', () => {
    const done = collectMissed('ws_a');
    rememberMissed('ws_a', titled('1'));
    stopIngest('ws_a');
    expect(missed('ws_a')).toBeNull();
    done();
  });
});
