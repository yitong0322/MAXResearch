// The chat on the right: the model it answers with, files sent with a message, replies made into cards.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChatRouteNow } from '../../src/shared/adapters';
import type { ChatStreamEvent } from '../../src/shared/ask';
import { briefOf } from '../../src/shared/edits';
import { buildServer } from '../../src/server/index';
import { CLASSIFY_SYSTEM_PROMPT, SUMMARY_RULES } from '../../src/server/pipeline/chatService';
import { emptyPaperMeta } from '../../src/shared/factories';
import type { GenerateTextRequest, ParsedParagraph } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';
import { cardId, makePaper } from '../helpers/paper';
import { makePdf } from '../fixtures/parser/makePdf';

const paragraphs = (...rows: Array<[number, string]>): ParsedParagraph[] => rows.map(([pageNumber, text], index) => ({ index, text, pageNumber, sectionPath: [], kind: 'text' }));
const whole = { documentIds: ['ws_paper'], sectionId: null };
const eventsOf = (body: string) =>
  body
    .split('\n\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => JSON.parse(l.slice(6)) as ChatStreamEvent);
const model = (kind: string, strong: string) => (req: GenerateTextRequest) => (req.tier === 'fast' && req.system === CLASSIFY_SYSTEM_PROMPT ? `{"kind": "${kind}"}` : strong);

/** A gateway that knows where the chat's calls go. */
class RoutedGateway extends FakeModelGateway {
  now: ChatRouteNow = { provider: 'codex-cli', model: 'gpt-x', chosen: { provider: 'codex-cli', model: 'gpt-x' }, fellBack: false };
  async chatRoute() {
    return this.now;
  }
}

async function setup(gateway = new RoutedGateway()) {
  const snapshot = makePaper({ tree: [{ title: '引言', pages: [1, 1] }, { title: '方法', stage: 'method', kids: [{ title: 'Gating', pages: [2, 2] }] }] });
  const storage = new InMemoryStorageAdapter([snapshot]);
  await storage.saveParsedPaper('src', {
    meta: emptyPaperMeta('Highway Networks'),
    origin: 'pdf',
    pageCount: 2,
    paragraphs: paragraphs([1, 'Deeper networks are more difficult to train.'], [2, 'We use gating units to regulate the flow of information.']),
    figures: [],
    references: [],
    citationMentions: [],
  });
  const dataDir = mkdtempSync(join(tmpdir(), 'maxresearch-chatfiles-'));
  const app = buildServer({ storage, gateway, dataDir });
  return { app, gateway, snapshot, dataDir, canvas: briefOf(snapshot, { picked: [], words: null }) };
}

const boundary = '----maxresearch';
const upload = (app: Awaited<ReturnType<typeof setup>>['app'], name: string, type: string, bytes: Buffer, workspaceId = 'ws_paper') =>
  app.inject({
    method: 'POST',
    url: `/api/workspaces/${workspaceId}/chat-files`,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('the model of the chat', () => {
  it('says first which model answers; the classifier stays on the fast tier, the answer goes the chat\'s way', async () => {
    const { app, gateway, canvas } = await setup();
    gateway.respondWith(model('ask', '梯度下降沿负梯度方向更新参数。[2]'));
    const events = eventsOf((await app.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '梯度下降是什么？', scope: whole, canvas } })).body);
    expect(events[0]).toEqual({ type: 'model', provider: 'codex-cli', model: 'gpt-x', fellBack: false });
    expect(gateway.calls[0]).toMatchObject({ tier: 'fast', system: CLASSIFY_SYSTEM_PROMPT });
    expect(gateway.calls[0].route).toBeUndefined();
    expect(gateway.calls.filter((c) => c.tier === 'strong').every((c) => c.route === 'chat')).toBe(true);
    await app.close();
  });

  it('an edit goes the chat\'s way too', async () => {
    const { app, gateway, canvas } = await setup();
    gateway.respondWith(model('edit', JSON.stringify({ reply: '好。', ops: [] })));
    await app.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '加一张卡片', scope: whole, canvas } });
    expect(gateway.calls.find((c) => c.tier === 'strong')).toMatchObject({ route: 'chat' });
    await app.close();
  });
});

describe('files sent with a message', () => {
  it('a picture is kept with the paper, served back, and sent to the model with the message', async () => {
    const { app, gateway, canvas, dataDir } = await setup();
    const res = await upload(app, '板书.png', 'image/png', PNG);
    expect(res.statusCode).toBe(201);
    const { attachment } = res.json();
    expect(attachment).toMatchObject({ name: '板书.png', kind: 'image', mime: 'image/png', size: PNG.length });
    const kept = join(dataDir, 'sources', 'ws_paper', 'chat', `${attachment.id}.png`);
    expect(readFileSync(kept)).toEqual(PNG);
    const back = await app.inject({ method: 'GET', url: `/api/workspaces/ws_paper/chat-files/${attachment.id}` });
    expect(back.statusCode).toBe(200);
    expect(back.headers['content-type']).toBe('image/png');
    expect(back.rawPayload).toEqual(PNG);

    gateway.respondWith(model('ask', '图里是梯度下降。[2]'));
    const payload = { question: '这张图讲什么？', scope: whole, canvas, attachments: { workspaceId: 'ws_paper', ids: [attachment.id] } };
    const events = eventsOf((await app.inject({ method: 'POST', url: '/api/chat/stream', payload })).body);
    expect(events.at(-1)).toMatchObject({ type: 'done' });
    const strong = gateway.calls.filter((c) => c.tier === 'strong').at(-1)!;
    expect(strong.images).toEqual([{ path: kept, mime: 'image/png' }]);
    expect(gateway.calls[0].images).toBeUndefined();
    expect(gateway.calls[0].messages.at(-1)!.content).toContain('1 picture');
    await app.close();
  });

  it('a document\'s words go along, cut to the limit; its picture is not sent', async () => {
    const { app, gateway, canvas } = await setup();
    const words = `# 补充材料\n\n${'动量法在梯度下降上加了惯性。'.repeat(2000)}`;
    const { attachment } = (await upload(app, 'notes.md', 'text/markdown', Buffer.from(words))).json();
    expect(attachment).toMatchObject({ kind: 'document', name: 'notes.md' });
    gateway.respondWith(model('ask', '动量法。[1]'));
    const payload = { question: '补充材料讲了什么？', scope: whole, canvas, attachments: { workspaceId: 'ws_paper', ids: [attachment.id] } };
    await app.inject({ method: 'POST', url: '/api/chat/stream', payload });
    const strong = gateway.calls.filter((c) => c.tier === 'strong').at(-1)!;
    const said = strong.messages.map((m) => m.content).join('\n');
    expect(said).toContain('notes.md');
    expect(said).toContain('动量法在梯度下降上加了惯性。');
    expect(said.length).toBeLessThan(words.length);
    expect(strong.images).toBeUndefined();
    await app.close();
  });

  it('the words of a PDF are read once and go along; a PDF that cannot be read is refused', async () => {
    const { app, gateway, canvas, dataDir } = await setup();
    const pdf = makePdf([['Highway layers carry information unchanged across many layers.']]);
    const { attachment } = (await upload(app, 'related.pdf', 'application/pdf', pdf)).json();
    expect(attachment).toMatchObject({ kind: 'document', name: 'related.pdf' });
    expect(readFileSync(join(dataDir, 'sources', 'ws_paper', 'chat', `${attachment.id}.txt`), 'utf8')).toContain('Highway layers carry information');
    gateway.respondWith(model('ask', 'Gating.[2]'));
    await app.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '这篇相关工作说什么？', scope: whole, canvas, attachments: { workspaceId: 'ws_paper', ids: [attachment.id] } } });
    const said = gateway.calls.filter((c) => c.tier === 'strong').at(-1)!.messages.map((m) => m.content).join('\n');
    expect(said).toContain('Highway layers carry information');
    const broken = await upload(app, 'broken.pdf', 'application/pdf', Buffer.from('not a pdf'));
    expect(broken.statusCode).toBe(415);
    await app.close();
  });

  it('refuses what it cannot read, what is too big, and a paper that is not there', async () => {
    const { app } = await setup();
    expect((await upload(app, 'song.mp3', 'audio/mpeg', Buffer.from('x'))).statusCode).toBe(415);
    expect((await upload(app, 'big.png', 'image/png', Buffer.alloc(10 * 1024 * 1024 + 1))).statusCode).toBe(400);
    expect((await upload(app, 'a.png', 'image/png', PNG, 'ws_nowhere')).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/workspaces/ws_paper/chat-files/nothing' })).statusCode).toBe(404);
    await app.close();
  });

  it('a file let go of before sending is deleted', async () => {
    const { app, dataDir } = await setup();
    const { attachment } = (await upload(app, 'a.png', 'image/png', PNG)).json();
    const res = await app.inject({ method: 'DELETE', url: `/api/workspaces/ws_paper/chat-files/${attachment.id}` });
    expect(res.statusCode).toBe(204);
    expect(existsSync(join(dataDir, 'sources', 'ws_paper', 'chat', `${attachment.id}.png`))).toBe(false);
    await app.close();
  });

  it('an account that cannot see pictures ends the message with an error, not an answer without them', async () => {
    const { app, gateway, canvas } = await setup();
    const { attachment } = (await upload(app, 'a.png', 'image/png', PNG)).json();
    gateway.respondWith((req: GenerateTextRequest) => {
      if (req.tier === 'fast') return '{"kind": "ask"}';
      throw Object.assign(new Error('DeepSeek 看不了图片'), { code: 'IMAGES_UNSUPPORTED' });
    });
    const payload = { question: '看图', scope: whole, canvas, attachments: { workspaceId: 'ws_paper', ids: [attachment.id] } };
    const events = eventsOf((await app.inject({ method: 'POST', url: '/api/chat/stream', payload })).body);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'IMAGES_UNSUPPORTED' });
    await app.close();
  });
});

describe('replies made into cards', () => {
  it('is a change of the canvas without asking the classifier: the replies, how many, and where go to the model', async () => {
    const { app, gateway, canvas } = await setup();
    const section = canvas.sections[0].id;
    const plan = { reply: '做了一张卡片。', ops: [{ op: 'add_card', title: '梯度下降', takeaway: '沿负梯度走。', points: ['步长'], in: section }] };
    gateway.respondWith(JSON.stringify(plan));
    const summarize = { replies: [{ n: 2, question: '梯度下降是什么？', answer: '沿负梯度方向更新参数。' }], count: 1, in: section };
    const events = eventsOf((await app.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '把第 2 个回答总结成一张卡片', scope: whole, canvas, summarize } })).body);
    expect(events.map((e) => e.type)).toEqual(['model', 'editing', 'edit', 'done']);
    expect(events[2]).toMatchObject({ ops: [{ op: 'add_card', in: section }], refused: [] });
    expect(gateway.calls).toHaveLength(1);
    const [call] = gateway.calls;
    expect(call).toMatchObject({ tier: 'strong', route: 'chat' });
    const asked = call.messages.at(-1)!.content;
    expect(call.messages[0].content).toContain(SUMMARY_RULES);
    expect(asked).toContain('Reply 2');
    expect(asked).toContain('沿负梯度方向更新参数。');
    expect(asked).toContain('Make exactly 1 card');
    expect(asked).toContain(`"in": "${section}"`);
    await app.close();
  });

  it('"some" lets the model decide, up to the most', async () => {
    const { app, gateway, canvas } = await setup();
    gateway.respondWith(JSON.stringify({ reply: '好。', ops: [] }));
    const summarize = { replies: [{ n: 1, question: 'a', answer: 'b' }, { n: 2, question: 'c', answer: 'd' }], count: 'some', in: null };
    await app.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '把全部回答总结成卡片', scope: whole, canvas, summarize } });
    const asked = gateway.calls[0].messages.at(-1)!.content;
    expect(asked).toContain('Make 1 to 8 cards');
    expect(asked).toContain('"in": null');
    await app.close();
  });

  it('beside a card: the first after it, each next after the one before', async () => {
    const { app, gateway, canvas } = await setup();
    gateway.respondWith(JSON.stringify({ reply: '好。', ops: [] }));
    const summarize = { replies: [{ n: 1, question: 'a', answer: 'b' }], count: 2, in: canvas.sections[1].id, after: cardId('Gating') };
    await app.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '总结成两张卡片', scope: whole, canvas, summarize } });
    const asked = gateway.calls[0].messages.at(-1)!.content;
    expect(asked).toContain(`"after": "${cardId('Gating')}"`);
    expect(asked).toContain('the ref of the one made before it');
    await app.close();
  });
});
