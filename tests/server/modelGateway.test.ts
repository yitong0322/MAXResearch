import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { detectCliProviders, type CommandRunner } from '../../src/server/gateway/cliProviders';
import { exchangeOpenRouterCode, type FetchLike } from '../../src/server/gateway/httpProviders';
import { LocalModelGateway } from '../../src/server/gateway/modelGateway';
import { InMemoryStorageAdapter } from '../helpers';

/** Fake `claude` installed, `codex` missing. Records every call. */
function makeRunner(answer = 'cli answer') {
  const calls: { command: string; args: string[]; input?: string }[] = [];
  const runner: CommandRunner = async (command, args, opts) => {
    calls.push({ command, args, input: opts?.input });
    if (command === 'codex') {
      const err = new Error('spawn codex ENOENT') as Error & { code: string };
      err.code = 'ENOENT';
      throw err;
    }
    if (args.includes('--version')) return { code: 0, stdout: '2.1.0 (Claude Code)\n', stderr: '' };
    if (args.includes('stream-json')) {
      // claude streams its answer in stream-json: a text delta, then the result
      const out = `${JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: answer } } })}\n${JSON.stringify({ type: 'result', is_error: false, result: answer })}\n`;
      opts?.onStdout?.(out);
      return { code: 0, stdout: out, stderr: '' };
    }
    opts?.onStdout?.(answer);
    return { code: 0, stdout: answer, stderr: '' };
  };
  return { runner, calls };
}

/** Fake fetch answering OpenAI-compatible, Anthropic and Gemini non-stream calls; ollama probe fails. */
function makeFetch() {
  const calls: { url: string; body: any; headers: Record<string, string> }[] = [];
  const fetchFn: FetchLike = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.includes('/api/tags')) throw new Error('connect ECONNREFUSED');
    if (url.includes('openrouter.ai/api/v1/auth/keys')) {
      return new Response(JSON.stringify({ key: 'sk-or-v1-secret9876' }), { status: 200 });
    }
    if (url.includes('api.anthropic.com')) {
      return new Response(JSON.stringify({ content: [{ type: 'text', text: `anthropic:${body.model}` }] }), { status: 200 });
    }
    if (url.includes('generativelanguage')) {
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'gemini' }] } }] }), { status: 200 });
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: `openai:${body.model}` } }] }),
      { status: 200 },
    );
  };
  return { fetchFn, calls };
}

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'maxresearch-gw-'));
});
afterEach(() => {
  // temp dirs are left for the OS to clean
});

describe('cli provider detection', () => {
  it('marks claude CLI available and codex unavailable', async () => {
    const { runner } = makeRunner();
    const found = await detectCliProviders(runner);
    expect(found.find((p) => p.id === 'claude-cli')).toMatchObject({ available: true, channel: 'local-subscription' });
    expect(found.find((p) => p.id === 'codex-cli')).toMatchObject({ available: false });
  });

  it('detectAvailableProviders reports the local subscription channel', async () => {
    const { runner } = makeRunner();
    const { fetchFn } = makeFetch();
    const gw = new LocalModelGateway({ dataDir, runCommand: runner, fetch: fetchFn });
    const providers = await gw.detectAvailableProviders();
    expect(providers.find((p) => p.id === 'claude-cli')?.available).toBe(true);
    expect(providers.find((p) => p.id === 'codex-cli')?.available).toBe(false);
    expect(providers.find((p) => p.id === 'openai')).toMatchObject({ available: false, configured: false });
    expect(providers.find((p) => p.id === 'ollama')?.available).toBe(false);
  });

  it('auto-routes to the claude CLI when no tier is configured, with prompt on stdin and no tools', async () => {
    const { runner, calls } = makeRunner('hello from claude');
    const { fetchFn } = makeFetch();
    const gw = new LocalModelGateway({ dataDir, runCommand: runner, fetch: fetchFn });
    const res = await gw.generateText({ tier: 'fast', messages: [{ role: 'user', content: 'hi there' }] });
    expect(res).toMatchObject({ text: 'hello from claude', provider: 'claude-cli' });
    const call = calls.find((c) => c.args.includes('-p'))!;
    expect(call.command).toBe('claude');
    expect(call.input).toContain('hi there');
    expect(call.args).toContain('--tools');
    let streamed = '';
    for await (const d of gw.streamText({ tier: 'strong', messages: [{ role: 'user', content: 'x' }] })) streamed += d;
    expect(streamed).toBe('hello from claude');
  });
});

describe('settings storage and redaction', () => {
  it('stores API keys in model-config.json with mode 0600 and only returns the last 4 chars', async () => {
    const { runner } = makeRunner();
    const { fetchFn } = makeFetch();
    const gateway = new LocalModelGateway({ dataDir, runCommand: runner, fetch: fetchFn });
    const app = buildServer({ storage: new InMemoryStorageAdapter(), gateway, dataDir });

    const put = await app.inject({
      method: 'PUT',
      url: '/api/models/settings',
      payload: { providers: { openai: { apiKey: 'sk-test-1234abcd' } }, tiers: { fast: { provider: 'openai', model: 'small' } } },
    });
    expect(put.statusCode).toBe(200);
    expect(put.body).not.toContain('sk-test-1234abcd');
    expect(put.json().settings.providers.openai.apiKey).toBe('****abcd');

    const file = join(dataDir, 'model-config.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8')).providers.openai.apiKey).toBe('sk-test-1234abcd');

    const status = await app.inject({ method: 'GET', url: '/api/models/status' });
    expect(status.statusCode).toBe(200);
    expect(status.body).not.toContain('sk-test-1234abcd');
    expect(status.json().settings.providers.openai.apiKey).toBe('****abcd');
    expect(status.json().providers.find((p: any) => p.id === 'openai')).toMatchObject({ configured: true, available: true });

    // echoing the redacted key back must not overwrite the real one
    await app.inject({ method: 'PUT', url: '/api/models/settings', payload: { providers: { openai: { apiKey: '****abcd' } } } });
    expect(JSON.parse(readFileSync(file, 'utf8')).providers.openai.apiKey).toBe('sk-test-1234abcd');

    // null removes a provider
    await app.inject({ method: 'PUT', url: '/api/models/settings', payload: { providers: { openai: null } } });
    expect(JSON.parse(readFileSync(file, 'utf8')).providers.openai).toBeUndefined();
    await app.close();
  });

  it('reloads saved settings from disk', async () => {
    const { runner } = makeRunner();
    const gw1 = new LocalModelGateway({ dataDir, runCommand: runner, fetch: makeFetch().fetchFn });
    await gw1.updateSettings({ providers: { deepseek: { apiKey: 'ds-key-0000wxyz' } } });
    const gw2 = new LocalModelGateway({ dataDir, runCommand: runner, fetch: makeFetch().fetchFn });
    expect((await gw2.getSettingsRedacted()).providers.deepseek?.apiKey).toBe('****wxyz');
  });
});

describe('fast / strong routing', () => {
  it('routes each tier to its configured transport and model', async () => {
    const { runner } = makeRunner();
    const { fetchFn, calls } = makeFetch();
    const gw = new LocalModelGateway({ dataDir, runCommand: runner, fetch: fetchFn });
    await gw.updateSettings({
      providers: { openai: { apiKey: 'sk-openai-1111' }, anthropic: { apiKey: 'sk-ant-2222' } },
      tiers: { fast: { provider: 'openai', model: 'gpt-light' }, strong: { provider: 'anthropic', model: 'claude-big' } },
    });

    const fast = await gw.generateText({ tier: 'fast', messages: [{ role: 'user', content: 'q' }] });
    expect(fast).toEqual({ text: 'openai:gpt-light', provider: 'openai', model: 'gpt-light' });
    const strong = await gw.generateText({ tier: 'strong', system: 'sys', messages: [{ role: 'user', content: 'q' }] });
    expect(strong).toEqual({ text: 'anthropic:claude-big', provider: 'anthropic', model: 'claude-big' });

    const openaiCall = calls.find((c) => c.url.startsWith('https://api.openai.com/v1/chat/completions'))!;
    expect(openaiCall.headers.authorization).toBe('Bearer sk-openai-1111');
    const antCall = calls.find((c) => c.url === 'https://api.anthropic.com/v1/messages')!;
    expect(antCall.headers['x-api-key']).toBe('sk-ant-2222');
    expect(antCall.body.system).toBe('sys');
  });

  it('streams OpenAI-compatible SSE deltas', async () => {
    const { runner } = makeRunner();
    const sse = [
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const fetchFn: FetchLike = async () =>
      new Response(new ReadableStream({
        start(c) {
          for (const s of sse) c.enqueue(new TextEncoder().encode(s));
          c.close();
        },
      }), { status: 200 });
    const gw = new LocalModelGateway({ dataDir, runCommand: runner, fetch: fetchFn });
    await gw.updateSettings({ providers: { deepseek: { apiKey: 'k-12345' } }, tiers: { strong: { provider: 'deepseek', model: '' } } });
    let out = '';
    for await (const d of gw.streamText({ tier: 'strong', messages: [{ role: 'user', content: 'x' }] })) out += d;
    expect(out).toBe('Hello');
  });

  it('throws NO_MODEL_CONFIGURED when nothing is available', async () => {
    const runner: CommandRunner = async () => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    };
    const gw = new LocalModelGateway({ dataDir, runCommand: runner, fetch: makeFetch().fetchFn });
    await expect(gw.generateText({ tier: 'fast', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      code: 'NO_MODEL_CONFIGURED',
    });
  });

  it('POST /api/models/test answers with the routed provider', async () => {
    const { runner } = makeRunner('pong');
    const gateway = new LocalModelGateway({ dataDir, runCommand: runner, fetch: makeFetch().fetchFn });
    const app = buildServer({ storage: new InMemoryStorageAdapter(), gateway, dataDir });
    const res = await app.inject({ method: 'POST', url: '/api/models/test', payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, text: 'pong', provider: 'claude-cli', tier: 'fast' });
    await app.close();
  });
});

describe('OpenRouter PKCE', () => {
  it('exchanges the code for a key and stores it', async () => {
    const { fetchFn, calls } = makeFetch();
    const key = await exchangeOpenRouterCode('the-code', 'the-verifier', fetchFn);
    expect(key).toBe('sk-or-v1-secret9876');
    expect(calls[0].body).toMatchObject({ code: 'the-code', code_verifier: 'the-verifier', code_challenge_method: 'S256' });

    const gateway = new LocalModelGateway({ dataDir, runCommand: makeRunner().runner, fetch: fetchFn });
    const app = buildServer({ storage: new InMemoryStorageAdapter(), gateway, dataDir });
    const res = await app.inject({
      method: 'POST',
      url: '/api/models/openrouter/exchange',
      payload: { code: 'c', codeVerifier: 'v' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('sk-or-v1-secret9876');
    expect(res.json().settings.providers.openrouter.apiKey).toBe('****9876');
    await app.close();
  });
});
