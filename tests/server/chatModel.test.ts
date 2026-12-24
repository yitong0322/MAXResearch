// The model the chat answers with (问 AI 用的模型): a route of its own beside the two tiers, which follows 追问与图解
// until it is chosen, is kept with the model settings, falls back to 追问与图解 when its account cannot be used; and
// pictures sent along with a message, to the accounts that take them.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CommandRunner } from '../../src/server/gateway/cliProviders';
import type { FetchLike } from '../../src/server/gateway/httpProviders';
import { IMAGE_PROVIDERS, LocalModelGateway } from '../../src/server/gateway/modelGateway';

function makeRunner(answer = 'cli answer') {
  const calls: { command: string; args: string[]; input?: string }[] = [];
  const runner: CommandRunner = async (command, args, opts) => {
    calls.push({ command, args, input: opts?.input });
    if (args.includes('--version')) return { code: 0, stdout: '1.0.0\n', stderr: '' };
    if (command === 'codex') {
      const out = args[args.indexOf('-o') + 1];
      writeFileSync(out, answer);
      return { code: 0, stdout: '', stderr: '' };
    }
    if (args.includes('stream-json')) {
      const result = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: answer });
      opts?.onStdout?.(`${JSON.stringify({ type: 'system', subtype: 'init' })}\n${result}\n`);
      return { code: 0, stdout: `${result}\n`, stderr: '' };
    }
    opts?.onStdout?.(answer);
    return { code: 0, stdout: answer, stderr: '' };
  };
  return { runner, calls };
}

function makeFetch() {
  const calls: { url: string; body: any }[] = [];
  const fetchFn: FetchLike = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    if (url.includes('/api/tags')) throw new Error('connect ECONNREFUSED');
    if (url.includes('/models')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
    if (url.includes('api.anthropic.com')) return new Response(JSON.stringify({ content: [{ type: 'text', text: `anthropic:${body.model}` }] }), { status: 200 });
    if (url.includes('generativelanguage')) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'gemini' }] } }] }), { status: 200 });
    return new Response(JSON.stringify({ choices: [{ message: { content: `openai:${body.model}` } }] }), { status: 200 });
  };
  return { fetchFn, calls };
}

let dataDir: string;
let picture: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'maxresearch-chatmodel-'));
  picture = join(dataDir, 'pic.png');
  writeFileSync(picture, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
});

const ask = { tier: 'strong' as const, messages: [{ role: 'user' as const, content: 'q' }] };

describe('the chat route', () => {
  it('follows 追问与图解 until it is chosen, then answers the chat while the strong tier stays as it was', async () => {
    const gw = new LocalModelGateway({ dataDir, runCommand: makeRunner().runner, fetch: makeFetch().fetchFn });
    await gw.updateSettings({
      providers: { openai: { apiKey: 'sk-openai-1111' }, anthropic: { apiKey: 'sk-ant-2222' } },
      tiers: { strong: { provider: 'anthropic', model: 'claude-big' } },
    });
    expect(await gw.generateText({ ...ask, route: 'chat' })).toMatchObject({ provider: 'anthropic', model: 'claude-big' });
    const saved = await gw.updateSettings({ chat: { provider: 'openai', model: 'gpt-x' } });
    expect(saved.chat).toEqual({ provider: 'openai', model: 'gpt-x' });
    expect(await gw.generateText({ ...ask, route: 'chat' })).toMatchObject({ provider: 'openai', model: 'gpt-x' });
    expect(await gw.generateText(ask)).toMatchObject({ provider: 'anthropic', model: 'claude-big' });
    // the fast tier is not the chat's even with a route named
    expect(await gw.generateText({ ...ask, tier: 'fast', route: 'chat' })).not.toMatchObject({ provider: 'openai' });
  });

  it('an empty model is the account\'s strong default', async () => {
    const gw = new LocalModelGateway({ dataDir, runCommand: makeRunner().runner, fetch: makeFetch().fetchFn });
    await gw.updateSettings({ providers: { openai: { apiKey: 'sk-openai-1111' } }, chat: { provider: 'openai', model: '' } });
    expect(await gw.generateText({ ...ask, route: 'chat' })).toMatchObject({ provider: 'openai', model: 'gpt-5' });
  });

  it('falls back to 追问与图解 when its account cannot be used, and says so', async () => {
    const gw = new LocalModelGateway({ dataDir, runCommand: makeRunner().runner, fetch: makeFetch().fetchFn });
    await gw.updateSettings({
      providers: { anthropic: { apiKey: 'sk-ant-2222' } },
      tiers: { strong: { provider: 'anthropic', model: 'claude-big' } },
      chat: { provider: 'deepseek', model: 'deepseek-chat' },
    });
    expect(await gw.generateText({ ...ask, route: 'chat' })).toMatchObject({ provider: 'anthropic', model: 'claude-big' });
    expect(await gw.chatRoute()).toEqual({ provider: 'anthropic', model: 'claude-big', chosen: { provider: 'deepseek', model: 'deepseek-chat' }, fellBack: true });
  });

  it('is kept across restarts; null goes back to following; an old settings file loads', async () => {
    const first = new LocalModelGateway({ dataDir, runCommand: makeRunner().runner, fetch: makeFetch().fetchFn });
    await first.updateSettings({ chat: { provider: 'claude-cli', model: 'opus' } });
    const again = new LocalModelGateway({ dataDir, runCommand: makeRunner().runner, fetch: makeFetch().fetchFn });
    expect((await again.getSettingsRedacted()).chat).toEqual({ provider: 'claude-cli', model: 'opus' });
    await again.updateSettings({ tiers: { fast: null } }); // another change keeps it
    expect((await again.getSettingsRedacted()).chat).toEqual({ provider: 'claude-cli', model: 'opus' });
    expect((await again.updateSettings({ chat: null })).chat).toBeNull();

    const oldDir = mkdtempSync(join(tmpdir(), 'maxresearch-chatmodel-old-'));
    writeFileSync(join(oldDir, 'model-config.json'), JSON.stringify({ tiers: { fast: null, strong: { provider: 'claude-cli', model: 'sonnet' } }, providers: {} }));
    const old = new LocalModelGateway({ dataDir: oldDir, runCommand: makeRunner().runner, fetch: makeFetch().fetchFn });
    expect((await old.getSettingsRedacted()).chat).toBeNull();
    expect(await old.generateText({ ...ask, route: 'chat' })).toMatchObject({ provider: 'claude-cli', model: 'sonnet' });
  });
});

describe('pictures', () => {
  it('the accounts that take pictures are said so', async () => {
    const gw = new LocalModelGateway({ dataDir, runCommand: makeRunner().runner, fetch: makeFetch().fetchFn });
    const statuses = await gw.detectAvailableProviders();
    for (const p of statuses) expect(p.images).toBe(IMAGE_PROVIDERS.has(p.id));
    expect([...IMAGE_PROVIDERS].sort()).toEqual(['anthropic', 'claude-cli', 'codex-cli', 'gemini', 'openai', 'openrouter']);
  });

  it('go to OpenAI-compatible accounts as image_url parts of the last message', async () => {
    const { fetchFn, calls } = makeFetch();
    const gw = new LocalModelGateway({ dataDir, runCommand: makeRunner().runner, fetch: fetchFn });
    await gw.updateSettings({ providers: { openai: { apiKey: 'k1234' } }, chat: { provider: 'openai', model: 'gpt-x' } });
    await gw.generateText({ ...ask, route: 'chat', images: [{ path: picture, mime: 'image/png' }] });
    const content = calls.find((c) => c.url.includes('chat/completions'))!.body.messages.at(-1).content;
    expect(content).toEqual([{ type: 'text', text: 'q' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw==' } }]);
  });

  it('go to Anthropic and Gemini as their image blocks', async () => {
    const { fetchFn, calls } = makeFetch();
    const gw = new LocalModelGateway({ dataDir, runCommand: makeRunner().runner, fetch: fetchFn });
    await gw.updateSettings({ providers: { anthropic: { apiKey: 'k1234' }, gemini: { apiKey: 'g1234' } }, chat: { provider: 'anthropic', model: 'm' } });
    await gw.generateText({ ...ask, route: 'chat', images: [{ path: picture, mime: 'image/png' }] });
    expect(calls.find((c) => c.url.includes('anthropic'))!.body.messages.at(-1).content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw==' } },
      { type: 'text', text: 'q' },
    ]);
    await gw.updateSettings({ chat: { provider: 'gemini', model: 'g' } });
    await gw.generateText({ ...ask, route: 'chat', images: [{ path: picture, mime: 'image/png' }] });
    expect(calls.find((c) => c.url.includes('generativelanguage'))!.body.contents.at(-1).parts).toEqual([{ text: 'q' }, { inline_data: { mime_type: 'image/png', data: 'iVBORw==' } }]);
  });

  it('go to codex as --image files and to claude as an image block of stream-json input', async () => {
    const { runner, calls } = makeRunner('seen');
    const gw = new LocalModelGateway({ dataDir, runCommand: runner, fetch: makeFetch().fetchFn });
    await gw.updateSettings({ chat: { provider: 'codex-cli', model: '' } });
    expect((await gw.generateText({ ...ask, route: 'chat', images: [{ path: picture, mime: 'image/png' }] })).text).toBe('seen');
    const codex = calls.find((c) => c.command === 'codex' && c.args[0] === 'exec')!;
    expect(codex.args).toContain(`--image=${picture}`);
    expect(codex.args.at(-1)).toBe('-');

    await gw.updateSettings({ chat: { provider: 'claude-cli', model: 'sonnet' } });
    let streamed = '';
    for await (const d of gw.streamText({ ...ask, route: 'chat', images: [{ path: picture, mime: 'image/png' }] })) streamed += d;
    expect(streamed).toBe('seen');
    const claude = calls.filter((c) => c.command === 'claude' && c.args.includes('-p')).at(-1)!;
    expect(claude.args).toEqual(expect.arrayContaining(['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--tools', '']));
    const sent = JSON.parse(claude.input!.trim());
    expect(sent.message.content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw==' } },
      { type: 'text', text: 'q' },
    ]);
  });

  it('an account that does not take pictures says so instead of answering without them', async () => {
    const gw = new LocalModelGateway({ dataDir, runCommand: makeRunner().runner, fetch: makeFetch().fetchFn });
    await gw.updateSettings({ providers: { deepseek: { apiKey: 'd1234' } }, chat: { provider: 'deepseek', model: '' } });
    await expect(gw.generateText({ ...ask, route: 'chat', images: [{ path: picture, mime: 'image/png' }] })).rejects.toMatchObject({ code: 'IMAGES_UNSUPPORTED' });
  });
});
