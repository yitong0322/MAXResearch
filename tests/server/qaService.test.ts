import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { buildQaBranchContext } from '../../src/server/pipeline/qaService';
import { QA_SYSTEM_PROMPT } from '../../src/server/pipeline/prompts';
import { createBox } from '../../src/shared/factories';
import type { PageQuote, QABox, TextStreamEvent, WorkspaceSnapshot } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter, makeSampleParsedPaper, makeSampleSnapshot, SAMPLE_IDS, SAMPLE_WS_ID } from '../helpers';

const msg = (id: string, role: 'user' | 'assistant', content: string) => ({ id, role, content, createdAt: '2026-12-18T00:00:00.000Z' });

/** Root QA (from the sample: about "IO-aware" on page 1), two sibling forks, and a grandchild under fork A. */
function branchedSnapshot(): WorkspaceSnapshot {
  const snap = makeSampleSnapshot();
  const fork = (id: string, parent: string, quote: string | null, messages: ReturnType<typeof msg>[]): QABox =>
    createBox({
      type: 'qa',
      id,
      workspaceId: SAMPLE_WS_ID,
      payload: { parentQABoxId: parent, ...(quote ? { quote: { text: quote, boxId: parent, ranges: [] } } : {}), messages },
    });
  snap.boxes.push(
    fork('qa_a', SAMPLE_IDS.qa, 'HBM 带宽', [msg('a1', 'user', 'A 支线问题'), msg('a2', 'assistant', 'A 支线回答')]),
    fork('qa_b', SAMPLE_IDS.qa, null, [msg('b1', 'user', 'B 支线秘密问题'), msg('b2', 'assistant', 'B 支线秘密回答')]),
    fork('qa_a1', 'qa_a', null, [msg('c1', 'user', 'A1 问题')]),
  );
  return snap;
}

describe('QA branch context', () => {
  const context = async (snap: WorkspaceSnapshot, id: string) => {
    const storage = new InMemoryStorageAdapter([makeSampleSnapshot()]);
    await storage.saveParsedPaper(SAMPLE_IDS.source, makeSampleParsedPaper());
    return buildQaBranchContext(storage, snap, id);
  };

  it('contains the root quote and the ancestor chain only — never a sibling branch', async () => {
    const snap = branchedSnapshot();
    const ctx = await context(snap, 'qa_a1');
    const all = ctx.map((m) => m.content).join('\n');
    expect(ctx[0].role).toBe('system');
    expect(ctx[0].content).toContain(QA_SYSTEM_PROMPT);
    expect(ctx[0].content).toContain('Quoted passage (from page 1):\n<<<\nIO-aware\n>>>');
    expect(ctx[0].content).toContain('The part of the paper it is in:\n<<<\nIO-aware exact attention'); // the title of its card
    expect(ctx[0].content).toContain('Later the reader focused on this excerpt:\n<<<\nHBM 带宽\n>>>'); // fork excerpt on the chain
    expect(ctx.slice(1).map((m) => m.content)).toEqual(['为什么 IO 是瓶颈？', 'HBM 带宽远低于 SRAM。', 'A 支线问题', 'A 支线回答', 'A1 问题']);
    expect(all).not.toContain('B 支线秘密');

    const b = (await context(snap, 'qa_b')).map((m) => m.content).join('\n');
    expect(b).toContain('B 支线秘密问题');
    expect(b).not.toContain('A 支线');
  });

  it('about no words in particular: all that its card, figure or page says, cut when it is long', async () => {
    const asked = async (place: Partial<Pick<QABox, 'homeId' | 'page'>>) => {
      const snap = makeSampleSnapshot();
      const card = snap.boxes.find((b) => b.id === SAMPLE_IDS.foldClaims);
      if (card?.type === 'fold') card.payload.paragraphs[0].text = 'long '.repeat(20_000);
      snap.boxes.push(createBox({ type: 'qa', id: 'qa_whole', workspaceId: SAMPLE_WS_ID, ...place }));
      return (await context(snap, 'qa_whole'))[0].content;
    };
    const ofCard = await asked({ homeId: SAMPLE_IDS.foldMethod });
    expect(ofCard).toContain('The reader is asking about this part of the paper:\n<<<\nRecomputation');
    expect(await asked({ page: { sourceId: SAMPLE_IDS.source, page: 2, y: 0.5 } })).toContain('<<<\nPage 2 of the paper\n');
    expect((await asked({ homeId: SAMPLE_IDS.foldClaims })).length).toBeLessThan(9000);
    expect(await asked({})).not.toContain('The reader is asking');
  });

  it('about words: as the original has them, with what they stand in, also where that is long', async () => {
    const about = async (more: Partial<PageQuote>, change: (s: WorkspaceSnapshot) => void = () => undefined) => {
      const snap = makeSampleSnapshot();
      change(snap);
      const quote = { text: '', sourceId: SAMPLE_IDS.source, page: 4, rects: [], ...more };
      snap.boxes.push(createBox({ type: 'qa', id: 'qa_words', workspaceId: SAMPLE_WS_ID, homeId: SAMPLE_IDS.foldMethod, payload: { quote } }));
      return (await context(snap, 'qa_words'))[0].content;
    };
    expect(await about({ text: 'storing the N × N matrix' })).toContain('Quoted passage (from page 4):\n<<<\nstoring the $N \\times N$ matrix\n>>>');
    const long = await about({ text: 'in the backward pass' }, (s) => {
      const card = s.boxes.find((b) => b.id === SAMPLE_IDS.foldMethod);
      if (card?.type === 'fold') card.payload.paragraphs[0].text = 'long '.repeat(20_000);
    });
    expect(long).toContain('We recompute attention in the backward pass');
    expect(long.length).toBeLessThan(9000);
  });

  it('about what was framed on a page: the words in it, and the page', async () => {
    const framed = async (text: string) => {
      const snap = makeSampleSnapshot();
      const page = { sourceId: SAMPLE_IDS.source, page: 2, y: 0.1 };
      snap.boxes.push(createBox({ type: 'qa', id: 'qa_framed', workspaceId: SAMPLE_WS_ID, page, payload: { quote: { text, sourceId: SAMPLE_IDS.source, page: 2, rects: [{ x: 0, y: 0, w: 1, h: 0.3 }], region: true } } }));
      return (await context(snap, 'qa_framed'))[0].content;
    };
    const both = await framed('GPT-2 3.5x');
    for (const part of ['Page 2 of the paper', 'FlashAttention speedup over PyTorch', 'The reader framed a part of page 2. The words in it:\n<<<\nGPT-2 3.5x\n>>>']) expect(both).toContain(part);
    expect(await framed('')).toContain('The reader framed a part of page 2 that has no words in it.');
  });

  it('survives a parent cycle', async () => {
    const snap = branchedSnapshot();
    const root = snap.boxes.find((b) => b.id === SAMPLE_IDS.qa) as QABox;
    root.payload.parentQABoxId = 'qa_a1';
    expect(await context(snap, 'qa_a1')).not.toEqual([]);
  });
});

describe('POST qa/stream', () => {
  const parse = (body: string) => body.split('\n\n').filter(Boolean).map((l) => JSON.parse(l.replace(/^data: /, '')) as TextStreamEvent);

  it('streams deltas then done on the strong tier with the branch context', async () => {
    const storage = new InMemoryStorageAdapter([branchedSnapshot()]);
    const gateway = new FakeModelGateway().enqueue('因为 HBM 带宽有限。');
    const app = buildServer({ storage, gateway });
    const res = await app.inject({ method: 'POST', url: `/api/workspaces/${SAMPLE_WS_ID}/qa/stream`, payload: { qaBoxId: 'qa_a', question: '再解释一下' } });
    const events = parse(res.body);
    expect(events.filter((e) => e.type === 'delta').length).toBeGreaterThan(1);
    expect(events.at(-1)).toEqual({ type: 'done', text: '因为 HBM 带宽有限。' });
    expect(gateway.calls[0].tier).toBe('strong');
    expect(gateway.calls[0].messages.map((m) => m.content).join('\n')).not.toContain('B 支线');
    await app.close();
  });

  it('sends a question once that the box ends with already', async () => {
    const gateway = new FakeModelGateway().enqueue('A').enqueue('B');
    const app = buildServer({ storage: new InMemoryStorageAdapter([branchedSnapshot()]), gateway });
    for (const question of ['A1 问题', '新问题']) await app.inject({ method: 'POST', url: `/api/workspaces/${SAMPLE_WS_ID}/qa/stream`, payload: { qaBoxId: 'qa_a1', question } });
    expect(gateway.calls[0].messages.filter((m) => m.content === 'A1 问题')).toHaveLength(1);
    expect(gateway.calls[1].messages.at(-1)).toEqual({ role: 'user', content: '新问题' });
    await app.close();
  });

  it('404s an unknown QABox before streaming and sends an error event when the model fails', async () => {
    const storage = new InMemoryStorageAdapter([branchedSnapshot()]);
    const gateway = new FakeModelGateway().enqueue(new Error('provider down'));
    const app = buildServer({ storage, gateway });
    const missing = await app.inject({ method: 'POST', url: `/api/workspaces/${SAMPLE_WS_ID}/qa/stream`, payload: { qaBoxId: 'nope', question: 'q' } });
    expect(missing.statusCode).toBe(404);
    const failed = await app.inject({ method: 'POST', url: `/api/workspaces/${SAMPLE_WS_ID}/qa/stream`, payload: { qaBoxId: 'qa_a', question: 'q' } });
    expect(parse(failed.body).at(-1)).toMatchObject({ type: 'error', code: 'MODEL_ERROR', message: 'provider down' });
    await app.close();
  });
});
