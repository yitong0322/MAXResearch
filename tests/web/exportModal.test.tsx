import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api } from '../../src/web/api/client';
import { ExportModal } from '../../src/web/components/panels/ExportModal';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { cardId, makePaper, nodeId } from '../helpers/paper';

const store = () => useWorkspaceStore.getState();
const exportHtml = vi.spyOn(api, 'exportHtml');
const exportPdf = vi.spyOn(api, 'exportPdf');
const save = vi.fn(async () => {});
const option = (name: string) => screen.getByRole('radio', { name });
const chosen = () => screen.getAllByRole('radio', { checked: true }).map((r) => r.textContent);
const press = () => fireEvent.click(screen.getByRole('button', { name: '导出' }));

beforeEach(() => {
  save.mockClear();
  exportHtml.mockReset().mockResolvedValue({ blob: new Blob(['x']), fileName: 'Point Features.html' });
  exportPdf.mockReset();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
  configureWorkspaceStore({ save, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(makePaper({ tree: [{ title: 'A', pages: [1, 3] }, { title: 'B', pages: [4, 6] }] }));
});

describe('the export dialog', () => {
  it('starts from what is on the canvas: its view and how much text it has', () => {
    store().setView('nested');
    render(<ExportModal open onClose={() => {}} />);
    expect(chosen()).toEqual(['离线网页', '嵌套框', 'Takeaway']);
    fireEvent.click(option('树状图'));
    expect(chosen()).toEqual(['离线网页', '树状图', 'Topic']);
  });

  it('saves what is open, and gives the file', async () => {
    render(<ExportModal open onClose={() => {}} />);
    act(() => store().updateBoxPayload<'fold'>(cardId('A'), { title: '改过' }));
    fireEvent.click(option('Takeaway'));
    press();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已下载 Point Features.html，断网时双击即可打开。'));
    expect(exportHtml).toHaveBeenCalledWith('ws_paper', { view: 'read', level: 'takeaway' });
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(exportHtml.mock.invocationCallOrder[0]);
  });

  it('a filter sends what it hides, so that it is left out of the cards that stay too', async () => {
    store().setHidden(['note']);
    render(<ExportModal open onClose={() => {}} />);
    press();
    await waitFor(() => expect(exportHtml).toHaveBeenLastCalledWith('ws_paper', expect.objectContaining({ hidden: ['note'] })));
  });

  it('when only a part is shown, that part is offered first, and all of it', async () => {
    store().setBranch(nodeId('B'));
    render(<ExportModal open onClose={() => {}} />);
    expect(chosen()).toContain('只要现在显示的');
    press();
    await waitFor(() => expect(exportHtml).toHaveBeenLastCalledWith('ws_paper', { view: 'read', level: 'full', cardIds: [cardId('B')] }));
    await waitFor(() => expect(screen.getByRole('button', { name: '导出' })).toBeEnabled());
    fireEvent.click(option('全部'));
    press();
    await waitFor(() => expect(exportHtml).toHaveBeenLastCalledWith('ws_paper', { view: 'read', level: 'full' }));
  });

  it('with everything shown there is nothing to choose about that', () => {
    render(<ExportModal open onClose={() => {}} />);
    expect(screen.queryByRole('radiogroup', { name: '范围' })).toBeNull();
  });

  it('says why there is no file', async () => {
    exportPdf.mockRejectedValue(new Error('磁盘已满'));
    render(<ExportModal open onClose={() => {}} />);
    fireEvent.click(option('PDF'));
    press();
    expect(await screen.findByRole('alert')).toHaveTextContent('导出没有完成：磁盘已满');
  });
});
