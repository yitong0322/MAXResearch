// Cards written before: a point that only says the sentence above it once more goes when the document is opened.
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { createBox } from '../../src/shared/factories';
import type { CanvasBox, FoldBoxPayload } from '../../src/shared/types';
import { InMemoryStorageAdapter } from '../helpers';

describe('a document whose cards say the same twice', () => {
  const levels = { takeaway: 'R 大是角点；R 小于 0 是边。', key: ['R 大是角点。', 'k 取 0.04', 'R 小于 0 是边'] };

  async function open(ids: string[], made: (ws: string) => CanvasBox[]) {
    const storage = new InMemoryStorageAdapter();
    const ws = (await storage.createWorkspace({ title: 'Old' })).id;
    await storage.saveWorkspaceSnapshot({ ...(await storage.getWorkspaceSnapshot(ws))!, boxes: made(ws) });
    const app = buildServer({ storage });
    const sent: CanvasBox[] = (await app.inject({ method: 'GET', url: `/api/workspaces/${ws}` })).json().snapshot.boxes;
    await app.close();
    const points = (boxes: CanvasBox[]) => ids.map((id) => (boxes.find((b) => b.id === id)!.payload as FoldBoxPayload).levels.key);
    expect(points((await storage.getWorkspaceSnapshot(ws))!.boxes)).toEqual(points(sent)); // and it stays so
    return points(sent);
  }
  const card = (workspaceId: string, id: string, more: Partial<FoldBoxPayload> = {}) => createBox({ type: 'fold', workspaceId, id, payload: { levels, status: 'ready', ...more } });

  it('says it once when it is opened', async () => {
    expect(await open(['a'], (ws) => [card(ws, 'a')])).toEqual([['k 取 0.04']]);
  });

  it('a card the user has written in stays as it is', async () => {
    expect(await open(['a', 'mine'], (ws) => [card(ws, 'a'), card(ws, 'mine', { userEdited: true })])).toEqual([['k 取 0.04'], levels.key]);
  });

  it('and so does a point with something marked in it that would be nowhere else on the card', async () => {
    const mark = (workspaceId: string, boxId: string, text: string) => createBox({ type: 'highlight', workspaceId, payload: { quote: { text, boxId, ranges: [] }, color: 'yellow' } });
    expect(await open(['a', 'b'], (ws) => [card(ws, 'a'), mark(ws, 'a', '是角点。'), card(ws, 'b'), mark(ws, 'b', '是边')])).toEqual([['R 大是角点。', 'k 取 0.04'], ['k 取 0.04']]);
  });
});
