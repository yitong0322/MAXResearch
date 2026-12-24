// What opens large over the canvas: an interactive demo to use, to change with a line of text, to have repaired.
// (The other things that open: openedFigure, openedCitation, original.)
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));

import { createBox } from '../../../src/shared/factories';
import type { BoxPayloadMap, InteractiveBox } from '../../../src/shared/types';
import { api } from '../../../src/web/api/client';
import { configureWorkspaceStore, findBox } from '../../../src/web/store/workspaceStore';
import { openPaper, settled, store } from '../../helpers/canvas';
import { cardId, makePaper } from '../../helpers/paper';

const generate = vi.spyOn(api, 'generateInteractive');
const revise = vi.spyOn(api, 'reviseInteractive');
const save = vi.fn(async () => {});

async function openWith(payload: Partial<BoxPayloadMap['interactive']>) {
  await openPaper(
    makePaper({
      tree: [{ title: 'A', text: ['拉格朗日乘子法引入新变量 λ'] }, { title: 'B' }],
      extras: (ws) => [createBox({ type: 'interactive', workspaceId: ws, id: 'it', homeId: cardId('A'), payload })],
    }),
    'nested',
  );
  configureWorkspaceStore({ save });
}
const tile = () => document.querySelector<HTMLElement>('[data-box-id="it"]')!;
const dialog = () => screen.getByRole('dialog');
const press = (name: string | RegExp) => fireEvent.click(within(dialog()).getByRole('button', { name }));

beforeEach(() => {
  for (const f of [generate, revise]) f.mockReset();
  save.mockClear();
});

describe('an interactive demo', () => {
  const ready = { title: '约束与等高线', prompt: '拖动约束', htmlBundle: '<p>v1</p>', status: 'ready' as const };
  const box = () => (findBox(store(), 'it') as InteractiveBox).payload;
  const open = async (payload: Partial<BoxPayloadMap['interactive']> = ready) => {
    await openWith(payload);
    fireEvent.click(tile());
  };
  const frame = () => dialog().querySelector('iframe')!;
  /** A message to the window as if it came from there. */
  const say = (from: Window | null, data: object) => fireEvent(window, new MessageEvent('message', { data, source: from, origin: 'null' }));
  const tweak = (line: string) => {
    fireEvent.change(within(dialog()).getByRole('textbox', { name: '一句话微调' }), { target: { value: line } });
    press('微调');
  };

  it.each<[string, Partial<BoxPayloadMap['interactive']>]>([
    ['点开操作', ready],
    ['还没生成', { prompt: '画出等高线' }],
    ['生成失败，点开重试', { prompt: '画出等高线', status: 'error' }],
    ['运行出错，点开修复', { ...ready, lastRuntimeError: 'x is not defined' }],
    ['还没生成', { prompt: '画出等高线', status: 'generating' }], // the App was closed meanwhile
  ])('on the canvas it is its name and: %s', async (state, payload) => {
    await openWith(payload);
    expect(tile()).toHaveTextContent(`${payload.title ?? payload.prompt}${state}`);
  });

  it('runs on its own: it may run scripts and nothing else, and tells us of its errors', async () => {
    await open();
    expect(screen.getByRole('dialog', { name: '约束与等高线' })).toBeInTheDocument();
    expect(frame().getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame().hasAttribute('src')).toBe(false);
    expect(frame().getAttribute('srcdoc')).toContain('MAXRESEARCH_SANDBOX_ERROR');
    expect(frame().getAttribute('srcdoc')).toContain('<p>v1</p>');
  });

  it('when it fails it says so, and one press has AI repair it', async () => {
    revise.mockResolvedValue({ htmlBundle: '<p>fixed</p>' });
    await open();
    say(frame().contentWindow, { type: 'MAXRESEARCH_SANDBOX_ERROR', boxId: 'it', message: 'ReferenceError: x is not defined' });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('ReferenceError: x is not defined');
    press('一键让 AI 修复');
    await waitFor(() => expect(box().htmlBundle).toBe('<p>fixed</p>'));
    expect(revise).toHaveBeenCalledWith('ws_paper', { boxId: 'it', runtimeError: 'ReferenceError: x is not defined' });
    expect(box()).toMatchObject({ lastRuntimeError: null, status: 'ready' });
    expect(box().revisionHistory.at(-1)).toMatchObject({ htmlBundle: '<p>fixed</p>' });
    expect(within(dialog()).queryByRole('alert')).toBeNull();
    expect(frame().getAttribute('srcdoc')).toContain('<p>fixed</p>');
  });

  it('does not listen to errors of another one, to other windows, or to other messages', async () => {
    await open();
    say(frame().contentWindow, { type: 'MAXRESEARCH_SANDBOX_ERROR', boxId: 'other', message: 'boom' });
    say(window, { type: 'MAXRESEARCH_SANDBOX_ERROR', boxId: 'it', message: 'made up' });
    say(frame().contentWindow, { type: 'SOMETHING_ELSE', boxId: 'it', message: 'nope' });
    expect(within(dialog()).queryByRole('alert')).toBeNull();
    expect(box().lastRuntimeError).toBeNull();
  });

  it('a line of text changes it; what is open is saved before it is asked for', async () => {
    revise.mockResolvedValue({ htmlBundle: '<p>v2</p>' });
    await open();
    act(() => store().updateBoxPayload<'fold'>(cardId('B'), { title: '改过' }));
    tweak('把滑块改成 0 到 10');
    await waitFor(() => expect(box().htmlBundle).toBe('<p>v2</p>'));
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(revise.mock.invocationCallOrder[0]);
    expect(revise).toHaveBeenCalledWith('ws_paper', { boxId: 'it', instruction: '把滑块改成 0 到 10' });
    expect(box().revisionHistory.at(-1)).toMatchObject({ instruction: '把滑块改成 0 到 10' });
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: '一句话微调' })).toHaveValue(''));
  });

  it('when that fails the old one stays', async () => {
    revise.mockRejectedValue(new Error('模型调用失败'));
    await open();
    tweak('加个标题');
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('模型调用失败');
    expect(box()).toMatchObject({ htmlBundle: '<p>v1</p>', status: 'ready' });
  });

  it('one that is not there yet is generated from what was asked for', async () => {
    generate.mockResolvedValue({ htmlBundle: '<p>diagram</p>' });
    await open({ title: '拉格朗日几何', prompt: '画出等高线与约束曲线', sourceFormulaOrText: '\\nabla f = \\lambda \\nabla g', contextBoxId: cardId('A') });
    expect(frame()).toBeNull();
    expect(dialog().querySelector('.katex')).not.toBeNull(); // the formula it is about
    press('生成互动演示');
    await waitFor(() => expect(box().htmlBundle).toBe('<p>diagram</p>'));
    expect(generate).toHaveBeenCalledWith('ws_paper', { boxId: 'it', topic: '拉格朗日几何', sourceFormulaOrText: '\\nabla f = \\lambda \\nabla g', prompt: '画出等高线与约束曲线' });
    expect(frame().getAttribute('sandbox')).toBe('allow-scripts');
  });

  it('Escape closes it and nothing else', async () => {
    await open();
    act(() => store().setSelectedBoxIds(['it']));
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    await settled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store().ui.selectedBoxIds).toEqual(['it']);
  });
});
