// Links between the cards of a paper, found by the model: what the experiments back, what an ablation confirms, what is
// only assumed.
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { findLinks } from '../../src/server/pipeline/findLinks';
import { LINKS_SYSTEM_PROMPT } from '../../src/server/pipeline/prompts';
import { apiPaths } from '../../src/shared/api';
import { createBox } from '../../src/shared/factories';
import type { WorkspaceSnapshot } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';
import { cardId, makePaper, type Figure, type PaperInput } from '../helpers/paper';

/** [0] 瓶颈 [1] 现有方法 | [2] 主张 | [3] 分块 | [4] 加速 [5] 消融, in the stages problem, claims, method, evidence. */
const paper = (links: PaperInput['links'] = [], more: Partial<PaperInput> = {}) =>
  makePaper({
    tree: [
      { title: '动机', kids: [{ title: '瓶颈', pages: [1, 2] }, { title: '现有方法', pages: [3, 4] }] },
      { title: '主张', pages: [5, 5] },
      { title: '方法', kids: [{ title: '分块', pages: [6, 7] }] },
      { title: '实验', kids: [{ title: '加速', pages: [8, 8] }, { title: '消融', pages: [9, 9] }] },
    ],
    ...more,
    links,
  });
/** A card of another paper in the same document, after all the others. */
const other = (title: string) => (ws: string) => [createBox({ type: 'fold', workspaceId: ws, id: cardId(title), payload: { title, sourceId: 'another', status: 'ready' } })];

const answer = (...links: unknown[][]) => JSON.stringify({ links: links.map(([from, to, kind]) => ({ from, to, kind })) });
const says = (...links: unknown[][]) => new FakeModelGateway().enqueue(answer(...links));
const found = async (gateway: FakeModelGateway, s: WorkspaceSnapshot, sourceId?: string) =>
  (await findLinks(gateway, s, { sourceId })).map((e) => [e.sourceBoxId, e.relationType, e.targetBoxId].map((x) => x.replace('card ', '')));

describe('links found by the model', () => {
  it('it is asked about every card, in the order of the argument: where it is, what it says, and what is linked', async () => {
    const gateway = says();
    await findLinks(gateway, paper([['现有方法', '瓶颈', 'supports_claim']]));
    expect(gateway.calls).toHaveLength(1);
    const [{ tier, system, messages: [{ content }] }] = gateway.calls;
    expect([tier, system]).toEqual(['strong', LINKS_SYSTEM_PROMPT]);
    const said = (t: string) => `${t} 的一句话。 | ${t} 要点一 | ${t} 要点二`;
    expect(content).toContain(
      [`[0] 动机 > 瓶颈: ${said('瓶颈')}`, `[1] 动机 > 现有方法: ${said('现有方法')}`, `[2] 主张: ${said('主张')}`, `[3] 方法 > 分块: ${said('分块')}`, `[4] 实验 > 加速: ${said('加速')}`, `[5] 实验 > 消融: ${said('消融')}`].join('\n'),
    );
    expect(content).toContain('Linked already: 1-0');
  });

  it('a card that was not written speaks with its original, one of the user with its name', async () => {
    const gateway = says();
    const none = { levels: { takeaway: '', key: [] } };
    await findLinks(gateway, makePaper({ tree: [{ title: 'a', pages: [3, 4], card: { ...none, status: 'error' } }, { title: 'b', mine: [], card: none }] }));
    expect(gateway.calls[0].messages[0].content).toContain('[0] a: The words of a on page 3. | The words of a on page 4.\n[1] b');
  });

  it('each is a link of its kind between two cards', async () => {
    expect(await found(says([4, 2, 'supports_claim'], [5, 3, 'ablation_proof'], [4, 1, 'unverified_assumption']), paper())).toEqual([
      ['加速', 'supports_claim', '主张'],
      ['消融', 'ablation_proof', '分块'],
      ['加速', 'unverified_assumption', '现有方法'],
    ]);
  });

  it('what is no link is left out: a card with itself, one there is not, a kind the model does not give, a pair twice or linked by the user', async () => {
    const s = paper([['加速', '主张', 'custom', '我的']]);
    const all = says(
      [3, 3, 'supports_claim'], [0, 9, 'supports_claim'], [-1, 0, 'supports_claim'], [0, 2, 'because'], [1.5, 2, 'supports_claim'],
      [1, 2, 'citation_ref'], [0, 1, 'custom'],
      [5, 3, 'ablation_proof'], [3, 5, 'supports_claim'], [2, 4, 'supports_claim'], [4, 1, 'unverified_assumption'],
    );
    expect(await found(all, s)).toEqual([['消融', 'ablation_proof', '分块'], ['加速', 'unverified_assumption', '现有方法']]);
  });

  it('a card gets three at most, the first ones, with those it has to other cards; what the figures prove of it takes no room', async () => {
    const all = () => says([0, 1, 'supports_claim'], [2, 0, 'supports_claim'], [0, 3, 'supports_claim'], [0, 4, 'supports_claim'], [3, 4, 'supports_claim']);
    const four = [['瓶颈', 'supports_claim', '现有方法'], ['主张', 'supports_claim', '瓶颈'], ['瓶颈', 'supports_claim', '分块'], ['分块', 'supports_claim', '加速']];
    expect(await found(all(), paper())).toEqual(four);
    expect(await found(all(), paper([['瓶颈', '消融', 'custom', '我的']]))).toEqual([four[0], four[1], four[3]]);
    const figures = ['Fig. 1', 'Fig. 2', 'Table 1'].map((label): Figure => ({ label, page: 1, home: '瓶颈', proves: [['瓶颈', 'supports_claim']] }));
    expect(await found(all(), paper([], { figures }))).toEqual(four);
  });

  it('for one paper only the cards made of its words are looked at: not those of another, nor one the user made for a page', async () => {
    const mine = createBox({ type: 'fold', workspaceId: 'ws_paper', id: cardId('我的'), payload: { title: '我的', sourceId: 'src', pages: [3, 3], status: 'ready' } });
    const extras = (ws: string) => [...other('别的')(ws), mine];
    const gateway = says([0, 1, 'supports_claim'], [0, 6, 'supports_claim'], [0, 7, 'supports_claim']);
    expect(await found(gateway, paper([], { extras }), 'src')).toEqual([['瓶颈', 'supports_claim', '现有方法']]);
    expect(gateway.calls[0].messages[0].content).not.toMatch(/别的|我的/);
    const all = await found(says([0, 6, 'supports_claim'], [0, 7, 'supports_claim']), paper([], { extras }));
    expect(all.map(([, , to]) => to).sort()).toEqual(['别的', '我的'].sort());
  });

  it('with fewer than two cards there is nothing to ask', async () => {
    const gateway = new FakeModelGateway();
    expect(await findLinks(gateway, makePaper({ tree: [{ title: 'a', pages: [1, 1] }], figures: [{ label: 'Fig. 1', page: 1, home: 'a' }] }))).toEqual([]);
    expect(gateway.calls).toEqual([]);
  });

  it('a long paper still fits: what the cards say is cut, their names are not', async () => {
    const kids = Array.from({ length: 400 }, (_, i) => ({ title: `第 ${i} 张`, pages: [i + 1, i + 1] as [number, number], card: { levels: { takeaway: '长'.repeat(400), key: [] } } }));
    const gateway = says();
    await findLinks(gateway, makePaper({ tree: [{ title: 'A', kids }] }));
    const { content } = gateway.calls[0].messages[0];
    expect(content.length).toBeLessThan(62_000);
    expect(content).toContain('[399] A > 第 399 张: 长长');
  });
});

describe('on request, for a document that is there', () => {
  const served = async (gateway?: FakeModelGateway) => {
    const storage = new InMemoryStorageAdapter([paper()]);
    const app = buildServer({ storage, ...(gateway ? { gateway } : {}) });
    return { storage, ask: (id = 'ws_paper') => app.inject({ method: 'POST', url: apiPaths.findLinks(id) }) };
  };

  it('the links are sent, and left to the page to keep', async () => {
    const { storage, ask } = await served(says([4, 2, 'supports_claim']));
    const res = await ask();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ edges: [expect.objectContaining({ workspaceId: 'ws_paper', sourceBoxId: cardId('加速'), targetBoxId: cardId('主张'), relationType: 'supports_claim', label: null })] });
    expect((await storage.getWorkspaceSnapshot('ws_paper'))!.edges).toEqual([]);
  });

  it('says what is wrong', async () => {
    expect((await (await served(says())).ask('ws_gone')).statusCode).toBe(404);
    expect((await (await served()).ask()).json().error.code).toBe('NO_MODEL_CONFIGURED');
    const broken = await (await served(new FakeModelGateway().respondWith('没有'))).ask();
    expect([broken.statusCode, broken.json().error.code]).toEqual([502, 'INVALID_MODEL_JSON']);
  });
});
