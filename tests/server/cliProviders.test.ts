// How the user's own logged-in `claude` and `codex` CLIs are called for a model call: as plain models.
// Left to itself `claude -p` loads everything the user has set up for coding (plugins, hooks, skills, every MCP
// server): on a real setup about 260k tokens of context per call instead of about 3k, and helper programs started
// from the user's Documents folder (macOS then asks for permission). Codex reads the user's own config.toml, whose
// default model can be one their ChatGPT account may not use for Codex, and starts their hooks and MCP servers: on
// one Mac every import then failed with "模型调用失败", and the reason never showed, because only the start of
// codex's log was kept, all hook and MCP noise.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClaudeCliTransport, CodexCliTransport, type CommandResult, type CommandRunner } from '../../src/server/gateway/cliProviders';
import type { ProviderCall } from '../../src/server/gateway/types';

const call = (over: Partial<ProviderCall> = {}): ProviderCall => ({
  model: '',
  system: 'Answer briefly.',
  messages: [{ role: 'user', content: 'What is attention?' }],
  ...over,
});

/** A fake `claude` that does not know the given flags, like an older release. */
function fakeClaude(unknownFlags: string[] = [], answer = 'the answer') {
  const calls: string[][] = [];
  const runner: CommandRunner = async (command, args, opts): Promise<CommandResult> => {
    expect(command).toBe('claude');
    calls.push(args);
    const rejected = args.find((a) => unknownFlags.includes(a));
    if (rejected) return { code: 1, stdout: '', stderr: `error: unknown option '${rejected}'\n` };
    if (args.includes('stream-json')) {
      const out = streamJson(answer);
      // the pipe hands over pieces that need not end at a line
      for (let i = 0; i < out.length; i += 7) opts?.onStdout?.(out.slice(i, i + 7));
      return { code: 0, stdout: out, stderr: '' };
    }
    opts?.onStdout?.(answer);
    return { code: 0, stdout: `${answer}\n`, stderr: '' };
  };
  return { runner, calls };
}

/** What `claude -p --output-format stream-json --verbose --include-partial-messages` prints: the answer as text deltas,
 * then the whole message and the result. */
function streamJson(answer: string): string {
  const half = Math.ceil(answer.length / 2);
  const delta = (text: string) => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
  return [
    { type: 'system', subtype: 'init' },
    { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
    delta(answer.slice(0, half)),
    delta(answer.slice(half)),
    { type: 'assistant', message: { content: [{ type: 'text', text: answer }] } },
    { type: 'result', subtype: 'success', is_error: false, result: answer },
  ]
    .map((l) => JSON.stringify(l))
    .join('\n')
    .concat('\n');
}

describe('ClaudeCliTransport', () => {
  it("runs claude without the user's plugins, hooks, skills and MCP servers, and without tools", async () => {
    const { runner, calls } = fakeClaude();
    const text = await new ClaudeCliTransport(runner).generate(call({ model: 'haiku', system: 'Be brief.' }));
    expect(text).toBe('the answer');
    expect(calls).toHaveLength(1);
    const args = calls[0];
    expect(args).toContain('--safe-mode');
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('--disable-slash-commands');
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args[args.indexOf('--model') + 1]).toBe('haiku');
    expect(args[args.indexOf('--system-prompt') + 1]).toBe('Be brief.');
  });

  it('calls an older claude again without the flag it does not know, and does not send that flag again', async () => {
    const { runner, calls } = fakeClaude(['--safe-mode']);
    const unsupported = new Set<string>();
    const transport = new ClaudeCliTransport(runner, unsupported);

    expect(await transport.generate(call())).toBe('the answer');
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('--safe-mode');
    expect(calls[1]).not.toContain('--safe-mode');
    expect(calls[1]).toContain('--strict-mcp-config'); // the flags it does know are kept
    expect(calls[1]).toContain('--disable-slash-commands');

    // remembered: a later call (the gateway makes a new transport per call, sharing the set) goes straight through
    expect(await new ClaudeCliTransport(runner, unsupported).generate(call())).toBe('the answer');
    expect(calls).toHaveLength(3);
    expect(calls[2]).not.toContain('--safe-mode');
  });

  it('drops every flag an old claude rejects, one after the other', async () => {
    const { runner, calls } = fakeClaude(['--safe-mode', '--strict-mcp-config', '--disable-slash-commands']);
    expect(await new ClaudeCliTransport(runner).generate(call())).toBe('the answer');
    expect(calls).toHaveLength(4);
    const last = calls[3];
    expect(last).not.toContain('--safe-mode');
    expect(last).not.toContain('--strict-mcp-config');
    expect(last).not.toContain('--disable-slash-commands');
    expect(last).toContain('-p');
  });

  it('streams the answer as the model writes it, piece by piece, not all at the end', async () => {
    const { runner, calls } = fakeClaude([], 'first half, second half');
    const pieces: string[] = [];
    for await (const chunk of new ClaudeCliTransport(runner).stream(call())) pieces.push(chunk);
    expect(pieces).toEqual(['first half, ', 'second half']);
    expect(calls[0]).toEqual(expect.arrayContaining(['--output-format', 'stream-json', '--verbose', '--include-partial-messages']));
  });

  it('streams with pictures too', async () => {
    const { runner, calls } = fakeClaude([], 'a picture of a cat');
    const pieces: string[] = [];
    const dir = mkdtempSync(join(tmpdir(), 'maxlec-cat-'));
    writeFileSync(join(dir, 'cat.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    for await (const chunk of new ClaudeCliTransport(runner).stream(call({ images: [{ path: join(dir, 'cat.png'), mime: 'image/png' }] }))) pieces.push(chunk);
    expect(pieces.join('')).toBe('a picture of a cat');
    expect(pieces.length).toBeGreaterThan(1);
    expect(calls[0]).toEqual(expect.arrayContaining(['--input-format', 'stream-json', '--include-partial-messages']));
  });

  it('an older claude without partial messages still answers, all at once', async () => {
    const { runner, calls } = fakeClaude(['--include-partial-messages'], 'whole answer');
    let streamed = '';
    for await (const chunk of new ClaudeCliTransport(runner).stream(call())) streamed += chunk;
    expect(streamed).toBe('whole answer');
    expect(calls.at(-1)).not.toContain('--include-partial-messages');
  });

  it('retries the same way when streaming, before any text has been sent on', async () => {
    const { runner, calls } = fakeClaude(['--safe-mode']);
    let streamed = '';
    for await (const chunk of new ClaudeCliTransport(runner).stream(call())) streamed += chunk;
    expect(streamed).toBe('the answer');
    expect(calls).toHaveLength(2);
  });

  it('reports any other failure as it is, without calling again', async () => {
    const calls: string[][] = [];
    const runner: CommandRunner = async (_command, args) => {
      calls.push(args);
      return { code: 1, stdout: '', stderr: 'Invalid API key · Please run /login\n' };
    };
    await expect(new ClaudeCliTransport(runner).generate(call())).rejects.toMatchObject({
      code: 'MODEL_ERROR',
      message: expect.stringContaining('Please run /login'),
    });
    expect(calls).toHaveLength(1);

    // an unknown option that is not one of ours is a real error, not a reason to retry
    const odd: CommandRunner = async (_command, args) => {
      calls.push(args);
      return { code: 1, stdout: '', stderr: "error: unknown option '--model'\n" };
    };
    await expect(new ClaudeCliTransport(odd).generate(call())).rejects.toMatchObject({ code: 'MODEL_ERROR' });
    expect(calls).toHaveLength(2);
  });
});

/** A fake `codex` that does not know the given flags, or fails the way the given stderr says. */
function fakeCodex({ unknownFlags = [] as string[], stderr = '', answer = 'the answer' } = {}) {
  const calls: string[][] = [];
  const runner: CommandRunner = async (command, args): Promise<CommandResult> => {
    expect(command).toBe('codex');
    calls.push(args);
    const rejected = args.find((a) => unknownFlags.includes(a));
    if (rejected) return { code: 2, stdout: '', stderr: `error: unexpected argument '${rejected}' found\n\nUsage: codex exec [OPTIONS] [PROMPT]\n` };
    if (stderr) return { code: 1, stdout: '', stderr };
    return { code: 0, stdout: `${answer}\n`, stderr: '' };
  };
  return { runner, calls };
}

describe('CodexCliTransport', () => {
  it("runs codex without the user's own config: their default model, hooks and MCP servers are for coding", async () => {
    const { runner, calls } = fakeCodex();
    expect(await new CodexCliTransport(runner).generate(call())).toBe('the answer');
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('exec');
    expect(calls[0]).toContain('--ignore-user-config');
    expect(calls[0]).toContain('--ephemeral');
    expect(calls[0]).not.toContain('-m'); // no model chosen in MaxResearch: codex's own default, not the user's
  });

  it('a model chosen in MaxResearch is still passed on', async () => {
    const { runner, calls } = fakeCodex();
    await new CodexCliTransport(runner).generate(call({ model: 'gpt-x' }));
    expect(calls[0][calls[0].indexOf('-m') + 1]).toBe('gpt-x');
  });

  it('calls an older codex again without the flag it does not know, and remembers', async () => {
    const { runner, calls } = fakeCodex({ unknownFlags: ['--ignore-user-config'] });
    const unsupported = new Set<string>();
    expect(await new CodexCliTransport(runner, unsupported).generate(call())).toBe('the answer');
    expect(calls).toHaveLength(2);
    expect(calls[1]).not.toContain('--ignore-user-config');
    expect(calls[1]).toContain('--ephemeral');
    await new CodexCliTransport(runner, unsupported).generate(call());
    expect(calls).toHaveLength(3); // the next call goes without it at once
  });

  it('an unknown argument that is not one of its own flags is a failure like any other', async () => {
    const { runner, calls } = fakeCodex({ unknownFlags: ['--ephemeral'] });
    await expect(new CodexCliTransport(runner).generate(call())).rejects.toMatchObject({
      code: 'MODEL_ERROR',
      message: expect.stringContaining("unexpected argument '--ephemeral'"),
    });
    expect(calls).toHaveLength(1);
  });

  it("says why it failed: codex's own error line, not the start of its log", async () => {
    const noise = Array.from({ length: 30 }, (_, i) => `hook: SessionStart ${i}\nwarning: MCP client for figma failed to start`).join('\n');
    const stderr = `${noise}\nERROR: {"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account."}}\n`;
    const { runner } = fakeCodex({ stderr });
    await expect(new CodexCliTransport(runner).generate(call())).rejects.toMatchObject({
      code: 'MODEL_ERROR',
      message: "codex CLI failed: The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account.",
    });
  });

  it('an error line that is not JSON is kept as it is; with none, the start of the output', async () => {
    const plain = fakeCodex({ stderr: 'hook: SessionStart\nerror: Not logged in. Run `codex login`.\n' });
    await expect(new CodexCliTransport(plain.runner).generate(call())).rejects.toMatchObject({
      message: 'codex CLI failed: error: Not logged in. Run `codex login`.',
    });
    const none = fakeCodex({ stderr: 'something went wrong\nand more' });
    await expect(new CodexCliTransport(none.runner).generate(call())).rejects.toMatchObject({
      message: 'codex CLI failed: something went wrong\nand more',
    });
  });
});
