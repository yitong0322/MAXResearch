// Gemini through Google's Antigravity CLI, signed in with the user's Google account, no API key: the same kind of
// local sign-in account as the Claude Code and Codex CLIs. The CLI was not signed in on the machine this was built on,
// so the answers below are recorded from its --help, its not-signed-in errors and its changelog (1.6.1), not from a
// real model call.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AntigravityCliTransport,
  detectAntigravity,
  parseAntigravityModels,
  type CommandResult,
  type CommandRunner,
} from '../../src/server/gateway/cliProviders';
import { LocalModelGateway } from '../../src/server/gateway/modelGateway';
import type { FetchLike } from '../../src/server/gateway/httpProviders';
import type { ProviderCall } from '../../src/server/gateway/types';

const NOT_SIGNED_IN_LOGIN = "Error: not signed in; run 'antigravity login' to sign in\n";
const NOT_SIGNED_IN_MODELS =
  'Fetching available models...\nError: Please sign in to view available models. Launch the CLI without arguments to sign in.\n';

const call = (over: Partial<ProviderCall> = {}): ProviderCall => ({
  model: '',
  messages: [{ role: 'user', content: 'hi there' }],
  ...over,
});

interface FakeOptions {
  /** Commands that start (anything else is not installed). */
  installed?: string[];
  signedIn?: boolean;
  models?: string;
  answer?: string;
  fail?: CommandResult;
}

function fakeAntigravity({ installed = ['antigravity'], signedIn = true, models = '', answer = 'the answer', fail }: FakeOptions = {}) {
  const calls: { command: string; args: string[]; cwd?: string; input?: string }[] = [];
  const runner: CommandRunner = async (command, args, opts): Promise<CommandResult> => {
    calls.push({ command, args, cwd: opts?.cwd, input: opts?.input });
    if (!installed.includes(command)) throw Object.assign(new Error(`spawn ${command} ENOENT`), { code: 'ENOENT' });
    if (args[0] === '--version') return { code: 0, stdout: '1.6.1\n', stderr: '' };
    if (args[0] === 'login') return signedIn ? { code: 0, stdout: 'Signed in as: someone@example.com\n', stderr: '' } : { code: 1, stdout: '', stderr: NOT_SIGNED_IN_LOGIN };
    if (args[0] === 'models') return signedIn ? { code: 0, stdout: models, stderr: 'Fetching available models...\n' } : { code: 1, stdout: '', stderr: NOT_SIGNED_IN_MODELS };
    if (fail) return fail;
    opts?.onStdout?.(answer);
    return { code: 0, stdout: `${answer}\n`, stderr: '' };
  };
  return { runner, calls };
}

let runtimes: string;
beforeEach(() => {
  runtimes = mkdtempSync(join(tmpdir(), 'maxresearch-agy-runtimes-'));
});

/** OpenBot keeps its own copies at <runtimes>/<version>/bin/antigravity. */
function openBotCopy(version: string): string {
  const bin = join(runtimes, version, 'bin');
  mkdirSync(bin, { recursive: true });
  const file = join(bin, 'antigravity');
  writeFileSync(file, '#!/bin/sh\n');
  return file;
}

describe('finding the Antigravity CLI', () => {
  it('uses antigravity on the PATH first', async () => {
    openBotCopy('1.6.1');
    const { runner } = fakeAntigravity();
    const found = await detectAntigravity(runner, { runtimesDir: runtimes });
    expect(found.command).toBe('antigravity');
    expect(found.status).toMatchObject({ id: 'antigravity-cli', channel: 'local-subscription', available: true, signedIn: true });
  });

  it('else its short name agy', async () => {
    const { runner } = fakeAntigravity({ installed: ['agy'] });
    expect((await detectAntigravity(runner, { runtimesDir: runtimes })).command).toBe('agy');
  });

  it("else the newest of OpenBot's copies, by version number and not by spelling", async () => {
    openBotCopy('1.6.1');
    const newest = openBotCopy('1.10.0');
    openBotCopy('1.9.3');
    const { runner } = fakeAntigravity({ installed: [newest] });
    const found = await detectAntigravity(runner, { runtimesDir: runtimes });
    expect(found.command).toBe(newest);
    expect(found.status.available).toBe(true);
  });

  it('is not found when there is none, and says so without a path', async () => {
    const { runner } = fakeAntigravity({ installed: [] });
    const found = await detectAntigravity(runner, { runtimesDir: join(runtimes, 'missing') });
    expect(found.command).toBeNull();
    expect(found.status).toMatchObject({ available: false, configured: false });
    expect(found.status.signedIn).toBeUndefined();
  });

  it('found but not signed in: not usable, and marked as not signed in rather than not found', async () => {
    const { runner } = fakeAntigravity({ signedIn: false });
    const found = await detectAntigravity(runner, { runtimesDir: runtimes });
    expect(found.command).toBe('antigravity');
    expect(found.status).toMatchObject({ available: false, configured: false, signedIn: false });
  });

  it('an older CLI that cannot answer the sign-in question is taken as signed in', async () => {
    const runner: CommandRunner = async (command, args) => {
      if (command !== 'antigravity') throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      if (args[0] === '--version') return { code: 0, stdout: '1.2.0\n', stderr: '' };
      return { code: 2, stdout: '', stderr: 'flags provided but not defined: -status\nUsage of antigravity:\n' };
    };
    const found = await detectAntigravity(runner, { runtimesDir: runtimes });
    expect(found.status).toMatchObject({ available: true, signedIn: true });
  });
});

describe('the models the CLI lists', () => {
  it('reads one model per line, with or without a name beside it, and leaves out headers and progress', () => {
    const text = [
      'Fetching available models...',
      'Available models:',
      '',
      '  * gemini-3.7-pro        Gemini 3.7 Pro (current)',
      '  - gemini-3.7-flash\tGemini 3.7 Flash',
      '  Gemini 4 Neon (High)',
      '  Claude Sonnet 4.5 (Thinking)',
      '  gemini-3.7-flash        Gemini 3.7 Flash',
    ].join('\n');
    expect(parseAntigravityModels(text)).toEqual([
      { id: 'gemini-3.7-pro', label: 'Gemini 3.7 Pro' },
      { id: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash' },
      { id: 'Gemini 4 Neon (High)', label: 'Gemini 4 Neon (High)' },
      { id: 'Claude Sonnet 4.5 (Thinking)', label: 'Claude Sonnet 4.5 (Thinking)' },
    ]);
  });

  it('reads tab-separated records whose name comes first', () => {
    expect(parseAntigravityModels('NAME\tID\nGemini 3.7 Pro\tgemini-3.7-pro\n')).toEqual([{ id: 'gemini-3.7-pro', label: 'Gemini 3.7 Pro' }]);
  });

  it('finds nothing in an error', () => {
    expect(parseAntigravityModels(NOT_SIGNED_IN_MODELS)).toEqual([]);
    expect(parseAntigravityModels('')).toEqual([]);
  });
});

describe('a call through the Antigravity CLI', () => {
  it('one print-mode turn: the prompt as one argument, in an empty folder, sandboxed, no slash commands, no auto-approve', async () => {
    const { runner, calls } = fakeAntigravity({ installed: ['/opt/agy/bin/antigravity'] });
    const text = await new AntigravityCliTransport(runner, '/opt/agy/bin/antigravity').generate(
      call({ system: 'Answer in JSON.', messages: [{ role: 'user', content: '-p is not a flag here' }] }),
    );
    expect(text).toBe('the answer');
    const run = calls[0];
    expect(run.command).toBe('/opt/agy/bin/antigravity');
    const print = run.args.find((a) => a.startsWith('--print='))!;
    expect(print).toContain('Answer in JSON.');
    expect(print).toContain('-p is not a flag here');
    expect(run.args.at(-1)).toBe(print); // nothing after the prompt
    expect(run.args).toEqual(expect.arrayContaining(['--output-format', 'text', '--sandbox', '--disable-slash-commands']));
    expect(run.args.join(' ')).not.toContain('dangerously');
    expect(run.args.some((a) => a.startsWith('--model'))).toBe(false); // '' is the CLI's own default
    expect(run.cwd).toMatch(/maxresearch-antigravity-/);
  });

  it('passes a model chosen in MaxResearch, also one whose name has spaces', async () => {
    const { runner, calls } = fakeAntigravity();
    await new AntigravityCliTransport(runner, 'antigravity').generate(call({ model: 'Gemini 4 Neon (High)' }));
    expect(calls[0].args).toContain('--model=Gemini 4 Neon (High)');
  });

  it('streams what the CLI prints as it comes', async () => {
    const { runner } = fakeAntigravity({ answer: 'streamed' });
    let out = '';
    for await (const chunk of new AntigravityCliTransport(runner, 'antigravity').stream(call())) out += chunk;
    expect(out).toBe('streamed');
  });

  it("says why it failed: the message of the CLI's AGY_ERROR line", async () => {
    const stderr =
      'some log line\nAGY_ERROR: {"status":"RESOURCE_EXHAUSTED","code":429,"retryable":true,"message":"Model quota reached. Try again later.","error_id":"abc"}\n';
    const { runner } = fakeAntigravity({ fail: { code: 3, stdout: 'partial', stderr } });
    await expect(new AntigravityCliTransport(runner, 'antigravity').generate(call())).rejects.toMatchObject({
      code: 'MODEL_ERROR',
      message: expect.stringContaining('Model quota reached'),
    });
  });

  it('not signed in: the CLI says so, and so does the error', async () => {
    const { runner } = fakeAntigravity({ fail: { code: 1, stdout: '', stderr: NOT_SIGNED_IN_LOGIN } });
    await expect(new AntigravityCliTransport(runner, 'antigravity').generate(call())).rejects.toMatchObject({
      code: 'MODEL_ERROR',
      message: expect.stringContaining('not signed in'),
    });
  });

  it('a prompt too long for one argument is refused before the CLI is started', async () => {
    const { runner, calls } = fakeAntigravity();
    const huge = 'x'.repeat(2 * 1024 * 1024);
    await expect(new AntigravityCliTransport(runner, 'antigravity').generate(call({ messages: [{ role: 'user', content: huge }] }))).rejects.toMatchObject({
      code: 'MODEL_ERROR',
    });
    expect(calls).toHaveLength(0);
  });
});

const noFetch: FetchLike = async () => {
  throw new Error('connect ECONNREFUSED');
};

describe('Antigravity in the gateway', () => {
  /** Only antigravity installed: claude and codex are missing. */
  function gateway(opts: FakeOptions = {}) {
    const fake = fakeAntigravity(opts);
    const gw = new LocalModelGateway({
      dataDir: mkdtempSync(join(tmpdir(), 'maxresearch-gw-agy-')),
      runCommand: fake.runner,
      fetch: noFetch,
      codexHome: join(runtimes, 'no-codex'),
      antigravityRuntimesDir: join(runtimes, 'none'),
    });
    return { gw, ...fake };
  }

  it('is picked automatically after Claude Code and Codex, and runs the found command', async () => {
    const { gw, calls } = gateway();
    const res = await gw.generateText({ tier: 'fast', messages: [{ role: 'user', content: 'hi' }] });
    expect(res).toMatchObject({ text: 'the answer', provider: 'antigravity-cli', model: '' });
    expect(calls.find((c) => c.args.some((a) => a.startsWith('--print=')))?.command).toBe('antigravity');
  });

  it('is listed after Codex, before OpenRouter', async () => {
    const { gw } = gateway();
    const ids = (await gw.describeProviders()).map((p) => p.id);
    expect(ids.indexOf('antigravity-cli')).toBe(ids.indexOf('codex-cli') + 1);
    expect(ids.indexOf('openrouter')).toBe(ids.indexOf('antigravity-cli') + 1);
  });

  it('offers the default model first, then what the CLI lists, and asks the CLI once', async () => {
    const { gw, calls } = gateway({ models: 'gemini-3.7-pro  Gemini 3.7 Pro\ngemini-3.7-flash  Gemini 3.7 Flash\n' });
    const p = (await gw.describeProviders()).find((x) => x.id === 'antigravity-cli')!;
    expect(p.label).toBe('Gemini（Antigravity）');
    expect(p.models).toEqual([
      { id: '', label: '默认型号' },
      { id: 'gemini-3.7-pro', label: 'Gemini 3.7 Pro' },
      { id: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash' },
    ]);
    expect(p.defaultModels).toEqual({ fast: '', strong: '' });
    await gw.describeProviders();
    expect(calls.filter((c) => c.args[0] === 'models')).toHaveLength(1);
  });

  it('only the default model when the CLI lists nothing', async () => {
    const { gw } = gateway({ models: '' });
    const p = (await gw.describeProviders()).find((x) => x.id === 'antigravity-cli')!;
    expect(p.models).toEqual([{ id: '', label: '默认型号' }]);
  });

  it('not signed in: not picked automatically, and no models asked for', async () => {
    const { gw, calls } = gateway({ signedIn: false });
    await expect(gw.generateText({ tier: 'fast', messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({
      code: 'NO_MODEL_CONFIGURED',
    });
    const p = (await gw.describeProviders()).find((x) => x.id === 'antigravity-cli')!;
    expect(p).toMatchObject({ available: false, signedIn: false });
    expect(p.models).toBeUndefined();
    expect(calls.some((c) => c.args[0] === 'models')).toBe(false);
  });

  it('a tier saved on Antigravity runs it even before anything was detected', async () => {
    const { gw, calls } = gateway();
    await gw.updateSettings({ tiers: { strong: { provider: 'antigravity-cli', model: 'gemini-3.7-pro' } } });
    const res = await gw.generateText({ tier: 'strong', messages: [{ role: 'user', content: 'hi' }] });
    expect(res).toMatchObject({ provider: 'antigravity-cli', model: 'gemini-3.7-pro' });
    expect(calls.find((c) => c.args.some((a) => a.startsWith('--print=')))?.args).toContain('--model=gemini-3.7-pro');
  });

  it('a tier saved on Antigravity when it is gone says so', async () => {
    const { gw } = gateway({ installed: [] });
    await gw.updateSettings({ tiers: { strong: { provider: 'antigravity-cli', model: '' } } });
    await expect(gw.generateText({ tier: 'strong', messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({
      code: 'MODEL_ERROR',
    });
  });
});
