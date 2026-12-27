// Local subscription bridge: detect and call the user's own logged-in `claude` (Claude Code), `codex` and `antigravity`
// (Gemini through Google's Antigravity CLI) CLIs non-interactively. The command runner is injectable so tests never spawn real processes.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelOption, ModelProviderStatus } from '../../shared/types';
import { ApiError } from '../http';
import { anthropicImages } from './httpProviders';
import { type ProviderCall, type ProviderTransport, splitSystem } from './types';
import { killWindowsTree, resolveWindowsCommand, tooLongForWindows } from './windowsCommand';

export interface RunOptions {
  input?: string;
  cwd?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Called with each stdout chunk as it arrives (for streaming). */
  onStdout?: (chunk: string) => void;
}

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs a command without a shell. Rejects (e.g. code 'ENOENT') when the command cannot be started. */
export type CommandRunner = (command: string, args: string[], opts?: RunOptions) => Promise<CommandResult>;

export const defaultCommandRunner: CommandRunner = (command, args, opts = {}) =>
  new Promise((resolve, reject) => {
    const windows = process.platform === 'win32';
    const program = windows ? resolveWindowsCommand(command) : { file: command, args: [] }; // a throw rejects
    const child = spawn(program.file, [...program.args, ...args], {
      cwd: opts.cwd ?? tmpdir(),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
      windowsHide: true, // no console window beside the app
    });
    const end = () => {
      if (windows) killWindowsTree(child.pid);
      else child.kill('SIGTERM');
    };
    let stdout = '';
    let stderr = '';
    let settled = false;
    const onAbort = () => {
      end();
      finish(() => reject(Object.assign(new Error(`${command} aborted`), { name: 'AbortError' })));
    };
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          end();
          finish(() => reject(new Error(`${command} timed out after ${opts.timeoutMs} ms`)));
        }, opts.timeoutMs)
      : undefined;
    function finish(fn: () => void) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      fn();
    }
    if (opts.signal?.aborted) return onAbort();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      opts.onStdout?.(chunk);
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (err) => finish(() => reject(err)));
    child.on('close', (code) => finish(() => resolve({ code, stdout, stderr })));
    child.stdin.on('error', () => {}); // EPIPE when the CLI exits early
    child.stdin.end(opts.input ?? '');
  });

export type CliProviderId = 'claude-cli' | 'codex-cli';

/** Probed by detectCliProviders; Antigravity is found its own way (detectAntigravity). */
const CLI_COMMANDS: Record<CliProviderId, { command: string; label: string }> = {
  'claude-cli': { command: 'claude', label: 'Claude Code' },
  'codex-cli': { command: 'codex', label: 'Codex' },
};

/** Probe `<cli> --version` for each local CLI. */
export async function detectCliProviders(run: CommandRunner): Promise<ModelProviderStatus[]> {
  return Promise.all(
    (Object.keys(CLI_COMMANDS) as CliProviderId[]).map(async (id): Promise<ModelProviderStatus> => {
      const { command, label } = CLI_COMMANDS[id];
      try {
        const res = await run(command, ['--version'], { timeoutMs: 8000 });
        const available = res.code === 0;
        const firstLine = (s: string) => s.trim().split('\n')[0];
        return {
          id,
          channel: 'local-subscription',
          label,
          available,
          configured: available,
          detail: available ? firstLine(res.stdout) : firstLine(res.stderr) || `exit ${res.code}`,
        };
      } catch (err) {
        const code = (err as { code?: string }).code;
        return {
          id,
          channel: 'local-subscription',
          label,
          available: false,
          configured: false,
          detail: code === 'ENOENT' ? `${command} not installed` : (err as Error).message,
        };
      }
    }),
  );
}

/** Flatten a chat into one prompt for CLIs that take a single prompt. */
export function formatPrompt(call: ProviderCall, includeSystem: boolean): string {
  const { system, messages } = splitSystem(call);
  const parts: string[] = [];
  if (includeSystem && system) parts.push(`<instructions>\n${system}\n</instructions>`);
  if (messages.length === 1 && messages[0].role === 'user') {
    parts.push(messages[0].content);
  } else {
    parts.push('Conversation so far:');
    for (const m of messages) parts.push(`[${m.role === 'user' ? 'User' : 'Assistant'}]\n${m.content}`);
    parts.push('Reply to the last user message as the assistant. Output only the reply.');
  }
  return parts.join('\n\n');
}

const CLI_TIMEOUT_MS = 10 * 60 * 1000;

function cliError(label: string, res: CommandResult): ApiError {
  const out = (res.stderr || res.stdout).trim();
  // A CLI's log can run long before the line that says what went wrong (codex prints its hooks and MCP servers
  // first): the last line that reports an error is the reason, else the start of the output.
  const errorLine = out.split('\n').reverse().find((l) => /^(error|fatal)\b/i.test(l.trim()));
  const why = (errorLine ? readableError(errorLine.trim()) : out).slice(0, 400) || `exit code ${res.code}`;
  return new ApiError('MODEL_ERROR', `${label} failed: ${why}`);
}

/** `ERROR: {"error":{"message":"…"}}` → the message; any other line as it is. */
function readableError(line: string): string {
  const json = line.replace(/^(error|fatal):?\s*/i, '');
  try {
    const parsed = JSON.parse(json) as { error?: { message?: unknown }; message?: unknown };
    const message = parsed?.error?.message ?? parsed?.message;
    if (typeof message === 'string' && message) return message;
  } catch {
    // not JSON
  }
  return line;
}

function wrapSpawnError(label: string, err: unknown): Error {
  if (err instanceof ApiError || (err as Error)?.name === 'AbortError') return err as Error;
  return new ApiError('MODEL_ERROR', `${label} failed: ${(err as Error).message}`);
}

/** Bridge an `onStdout` callback into an async iterable. */
export async function* streamFromCallback(start: (onChunk: (c: string) => void) => Promise<void>): AsyncIterable<string> {
  const queue: string[] = [];
  let done = false;
  let error: unknown;
  let wake: (() => void) | null = null;
  const notify = () => {
    const w = wake;
    wake = null;
    w?.();
  };
  start((c) => {
    queue.push(c);
    notify();
  }).then(
    () => {
      done = true;
      notify();
    },
    (err) => {
      error = err ?? new Error('stream failed');
      done = true;
      notify();
    },
  );
  while (true) {
    if (queue.length) {
      yield queue.shift()!;
      continue;
    }
    if (done) break;
    await new Promise<void>((r) => (wake = r));
  }
  if (error) throw error;
}

/**
 * What makes `claude -p` a plain model call. Left to itself the CLI loads everything the user has set up for
 * coding (plugins, hooks, skills, every MCP server): on a real setup that measured about 260k tokens of context per
 * call against about 3k with these flags (under 1k when the caller gives its own system prompt), and it started
 * helper programs from the user's Documents folder, which makes macOS ask for permission in the name of whatever
 * app made the call.
 *   --safe-mode               no CLAUDE.md, skills, plugins, hooks, MCP servers; sign-in works as usual
 *   --strict-mcp-config       only the MCP servers named on the command line (none)
 *   --disable-slash-commands  no skill list
 * An older CLI that does not know one of them is called again without it (see runPlain).
 */
const CLAUDE_PLAIN_FLAGS = ['--safe-mode', '--strict-mcp-config', '--disable-slash-commands'];

/** `claude -p`: prompt on stdin, plain text out, no tools, no saved session, none of the user's customizations. */
export class ClaudeCliTransport implements ProviderTransport {
  /**
   * @param unsupported flags of CLAUDE_PLAIN_FLAGS the installed CLI turned down; share one set between transports
   *                    so the question is asked once
   */
  constructor(
    private readonly run: CommandRunner,
    private readonly unsupported: Set<string> = new Set(),
  ) {}

  /** `streaming`: the answer as it is written, as text deltas in stream-json (`--include-partial-messages`); `--output-format
   * text` prints it only when it is done. */
  private args(call: ProviderCall, streaming = false): string[] {
    const { system } = splitSystem(call);
    // pictures go as an image block of one stream-json user message, which the CLI answers only in stream-json
    const input = call.images?.length ? ['--input-format', 'stream-json'] : [];
    const partial = streaming && !this.unsupported.has(PARTIAL_FLAG) ? [PARTIAL_FLAG] : [];
    const format = streaming || call.images?.length ? [...input, '--output-format', 'stream-json', '--verbose', ...partial] : ['--output-format', 'text'];
    const args = ['-p', ...format, '--no-session-persistence', '--tools', ''];
    for (const flag of CLAUDE_PLAIN_FLAGS) if (!this.unsupported.has(flag)) args.push(flag);
    if (call.model) args.push('--model', call.model);
    if (system) args.push('--system-prompt', tooLongForWindows(system) ? SYSTEM_IN_MESSAGE : system);
    return args;
  }

  /** Runs claude. When it turns one of the plain-mode flags down as unknown, runs it again without that flag. */
  private async runPlain(call: ProviderCall, onStdout?: (chunk: string) => void, streaming = false): Promise<CommandResult> {
    const withSystem = tooLongForWindows(splitSystem(call).system ?? ''); // on standard input, which has no such limit
    for (;;) {
      const res = await this.run('claude', this.args(call, streaming), {
        input: call.images?.length ? claudeImageInput(call, withSystem) : formatPrompt(call, withSystem),
        timeoutMs: CLI_TIMEOUT_MS,
        signal: call.signal,
        onStdout,
      });
      const unknown = res.code === 0 ? undefined : /unknown option '(--[\w-]+)'/.exec(res.stderr)?.[1];
      if (!unknown || ![...CLAUDE_PLAIN_FLAGS, PARTIAL_FLAG].includes(unknown) || this.unsupported.has(unknown)) return res;
      this.unsupported.add(unknown);
    }
  }

  async generate(call: ProviderCall): Promise<string> {
    try {
      const res = await this.runPlain(call);
      if (res.code !== 0) throw cliError('claude CLI', res);
      return call.images?.length ? claudeResult(res.stdout) : res.stdout.trim();
    } catch (err) {
      throw wrapSpawnError('claude CLI', err);
    }
  }

  /** The answer piece by piece as the model writes it: the text deltas of stream-json; where the CLI gave none (one too
   * old for partial messages), the whole answer once it is done. */
  stream(call: ProviderCall): AsyncIterable<string> {
    let line = '';
    let sent = false;
    return streamFromCallback(async (onChunk) => {
      const read = (chunk: string) => {
        const lines = (line + chunk).split('\n');
        line = lines.pop() ?? '';
        for (const l of lines) {
          const text = textDelta(l);
          if (text) {
            sent = true;
            onChunk(text);
          }
        }
      };
      try {
        const res = await this.runPlain(call, read, true);
        if (res.code !== 0) throw cliError('claude CLI', res);
        const result = claudeResult(res.stdout);
        if (!sent) onChunk(result);
      } catch (err) {
        throw wrapSpawnError('claude CLI', err);
      }
    });
  }
}

/** The system prompt when the real one is too long for a command line on Windows and goes with the message instead. */
const SYSTEM_IN_MESSAGE = 'Follow the text between <instructions> and </instructions> in the message as your system prompt.';

/** Asks `claude -p` for the answer as it is written (stream-json only); an older CLI that does not know it is asked again
 * without it, and then answers all at once. */
const PARTIAL_FLAG = '--include-partial-messages';

/** The text of one stream-json line that carries a piece of the answer; '' for any other line. */
function textDelta(line: string): string {
  if (!line.includes('text_delta')) return '';
  try {
    const parsed = JSON.parse(line) as { type?: string; event?: { type?: string; delta?: { type?: string; text?: unknown } } };
    const delta = parsed.type === 'stream_event' && parsed.event?.type === 'content_block_delta' ? parsed.event.delta : undefined;
    return delta?.type === 'text_delta' && typeof delta.text === 'string' ? delta.text : '';
  } catch {
    return '';
  }
}

/** One stream-json user message: the pictures, then the prompt. */
function claudeImageInput(call: ProviderCall, withSystem: boolean): string {
  const content = [...anthropicImages(call.images ?? []), { type: 'text', text: formatPrompt(call, withSystem) }];
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

/** The answer in stream-json output: the `result` line. */
function claudeResult(stdout: string): string {
  for (const line of stdout.split('\n').reverse()) {
    let parsed: { type?: string; result?: unknown; is_error?: boolean } | null = null;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (parsed?.type !== 'result') continue;
    if (parsed.is_error || typeof parsed.result !== 'string') throw new ApiError('MODEL_ERROR', `claude CLI failed: ${String(parsed.result ?? 'no answer').slice(0, 400)}`);
    return parsed.result.trim();
  }
  throw new ApiError('MODEL_ERROR', 'claude CLI failed: no answer');
}

/**
 * What makes `codex exec` a plain model call: without the user's config.toml, whose default model, hooks and MCP
 * servers are set up for coding. Its default model can be one the user's ChatGPT account may not use for Codex,
 * and then every call failed. Sign-in still comes from the user's Codex folder. An older CLI that does not know the
 * flag is called again without it.
 */
const CODEX_PLAIN_FLAGS = ['--ignore-user-config'];

/** `codex exec`: prompt on stdin, read-only sandbox, final message written to a temp file. */
export class CodexCliTransport implements ProviderTransport {
  /** @param unsupported flags of CODEX_PLAIN_FLAGS the installed CLI turned down; shared between transports */
  constructor(
    private readonly run: CommandRunner,
    private readonly unsupported: Set<string> = new Set(),
  ) {}

  async generate(call: ProviderCall): Promise<string> {
    const dir = mkdtempSync(join(tmpdir(), 'maxresearch-codex-'));
    const outFile = join(dir, 'last-message.txt');
    const args = () => {
      const a = ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--ephemeral', '--color', 'never', '-o', outFile];
      for (const flag of CODEX_PLAIN_FLAGS) if (!this.unsupported.has(flag)) a.push(flag);
      if (call.model) a.push('-m', call.model);
      // `--image a.png -` would read the `-` as another picture
      for (const img of call.images ?? []) a.push(`--image=${img.path}`);
      a.push('-');
      return a;
    };
    try {
      let res: CommandResult;
      for (;;) {
        res = await this.run('codex', args(), {
          input: formatPrompt(call, true),
          cwd: dir,
          timeoutMs: CLI_TIMEOUT_MS,
          signal: call.signal,
        });
        const unknown = res.code === 0 ? undefined : /unexpected argument '(--[\w-]+)'/.exec(res.stderr)?.[1];
        if (!unknown || !CODEX_PLAIN_FLAGS.includes(unknown) || this.unsupported.has(unknown)) break;
        this.unsupported.add(unknown);
      }
      if (res.code !== 0) throw cliError('codex CLI', res);
      let text: string;
      try {
        text = readFileSync(outFile, 'utf8');
      } catch {
        text = res.stdout;
      }
      return text.trim();
    } catch (err) {
      throw wrapSpawnError('codex CLI', err);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  async *stream(call: ProviderCall): AsyncIterable<string> {
    yield await this.generate(call);
  }
}

// ---------------------------------------------------------------------------
// Gemini through Google's Antigravity CLI
// ---------------------------------------------------------------------------
//
// Signed in with the user's Google account inside the CLI itself; MaxResearch never signs in for them and never opens its
// interactive screen. What is known of it comes from its --help, its errors when nobody is signed in, and its
// changelog (1.6.1): `--print <prompt>` is one turn, `--output-format text` prints only the answer, `login --status`
// exits 0 when signed in and 1 otherwise, `models` lists the models, a failed turn exits non-zero with an
// `AGY_ERROR: {json}` line on stderr.

/** Where OpenBot keeps its copies of the CLI: <dir>/<version>/bin/antigravity. */
export const OPENBOT_ANTIGRAVITY_DIR = join(
  homedir(),
  'Library',
  'Application Support',
  'OpenBot',
  'provider-runtimes',
  'antigravity',
  `${process.platform}-${process.arch}`,
);

/** The name in the settings; the Chinese keeps the product names in English. */
export const antigravityLabel = () => 'Gemini（Antigravity）';

/** Newest first, by version number: 1.10.0 before 1.9.3. */
function byVersionDesc(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** `antigravity` or `agy` on the PATH, then OpenBot's copies, newest first. */
function antigravityCandidates(runtimesDir: string): string[] {
  const out = ['antigravity', 'agy'];
  try {
    const versions = readdirSync(runtimesDir).sort(byVersionDesc);
    for (const v of versions) {
      const file = join(runtimesDir, v, 'bin', 'antigravity');
      if (existsSync(file)) out.push(file);
    }
  } catch {
    // no OpenBot, or no copies
  }
  return out;
}

export interface AntigravityDetection {
  /** What to run, or null when there is no CLI. */
  command: string | null;
  status: ModelProviderStatus;
}

/**
 * Finds the CLI and asks it whether someone is signed in. Found but not signed in is not available (it could not
 * answer, and would only be picked automatically to fail), and is marked signedIn: false so the settings say so. Only
 * the CLI's own "not signed in" answer counts as that: an older CLI that does not know `login --status` is taken as
 * signed in, and a real call says if it is not.
 */
export async function detectAntigravity(run: CommandRunner, opts: { runtimesDir?: string } = {}): Promise<AntigravityDetection> {
  const base = { id: 'antigravity-cli' as const, channel: 'local-subscription' as const, label: antigravityLabel() };
  for (const command of antigravityCandidates(opts.runtimesDir ?? OPENBOT_ANTIGRAVITY_DIR)) {
    let version: CommandResult;
    try {
      version = await run(command, ['--version'], { timeoutMs: 8000 });
    } catch {
      continue;
    }
    if (version.code !== 0) continue;
    let signedIn = true;
    try {
      const res = await run(command, ['login', '--status'], { timeoutMs: 8000 });
      signedIn = !(res.code === 1 && /sign(ed)?[ -]?in|log(ged)?[ -]?in/i.test(`${res.stderr}\n${res.stdout}`));
    } catch {
      // could not ask: leave it to a real call
    }
    const firstLine = version.stdout.trim().split('\n')[0];
    return {
      command,
      status: { ...base, available: signedIn, configured: signedIn, signedIn, detail: signedIn ? firstLine : 'not signed in' },
    };
  }
  return { command: null, status: { ...base, available: false, configured: false, detail: 'antigravity not installed' } };
}

/** Bullets and marks a list line may carry in front, and notes after a name. */
const LIST_BULLET = /^[\s*\-•›>✓✔→]+/;
const LIST_NOTE = /\s*\((current|default|selected|active)\)\s*$|\s+\*$/i;
const SLUG = /^[\w.:@/-]+$/;

/**
 * The models in what `antigravity models` prints. Its exact layout was not seen (it needs a signed-in account), so this
 * reads what such a list usually looks like: one model per line, as a slug, as a name (names such as
 * "Gemini 4 Neon (High)" are accepted by --model too), or as a slug and a name in two columns (tab or two spaces), in
 * either order. Headers, progress and error lines are left out.
 */
export function parseAntigravityModels(text: string): ModelOption[] {
  const out: ModelOption[] = [];
  const seen = new Set<string>();
  for (const raw of text.split('\n')) {
    const line = raw.replace(LIST_BULLET, '').replace(LIST_NOTE, '').trim();
    if (!line || /:$/.test(line) || /^(fetching|error|warning|usage|please|loading|no models)\b/i.test(line)) continue;
    const cols = line.split(/\t+|\s{2,}/).map((c) => c.trim()).filter(Boolean);
    if (cols.length >= 2 && cols.every((c) => /^[A-Z_ ]+$/.test(c))) continue; // a header such as "NAME  ID"
    let id: string;
    let label: string;
    if (cols.length >= 2) {
      const slugAt = SLUG.test(cols[0]) ? 0 : SLUG.test(cols[1]) ? 1 : 0;
      id = cols[slugAt];
      label = cols[slugAt === 0 ? 1 : 0].replace(LIST_NOTE, '');
    } else {
      id = label = cols[0];
    }
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label });
  }
  return out.slice(0, 24);
}

/** The models `antigravity models` lists for the signed-in account; [] when it cannot list them. */
export async function listAntigravityModels(run: CommandRunner, command: string): Promise<ModelOption[]> {
  try {
    const res = await run(command, ['models'], { timeoutMs: 20_000 });
    return res.code === 0 ? parseAntigravityModels(res.stdout) : [];
  } catch {
    return [];
  }
}

/**
 * The prompt goes in one argument (`--print=<prompt>`, so a prompt starting with "-" is not read as a flag): the CLI
 * reads standard input only in its stream-json mode, whose message format is not documented. macOS allows about 1 MiB
 * for all arguments and the environment together, so a longer prompt is refused here with a clear message. Windows allows
 * far less (windowsCommand.ts): there only a short prompt can be asked of it.
 */
export const ANTIGRAVITY_PROMPT_MAX_BYTES = 768 * 1024;

/** `AGY_ERROR: {"message": …}` → the message; else the CLI's own error line, else the start of its output. */
function antigravityError(res: CommandResult): ApiError {
  const out = `${res.stderr}\n${res.stdout}`;
  const agy = out
    .split('\n')
    .reverse()
    .find((l) => l.trim().startsWith('AGY_ERROR:'));
  if (agy) {
    const json = agy.trim().slice('AGY_ERROR:'.length).trim();
    let why = json;
    try {
      const parsed = JSON.parse(json) as { message?: unknown; error?: { message?: unknown } | string; status?: unknown };
      const msg = parsed.message ?? (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ?? parsed.status;
      if (typeof msg === 'string' && msg) why = msg;
    } catch {
      // not JSON: the line as it is
    }
    return new ApiError('MODEL_ERROR', `antigravity CLI failed: ${why.slice(0, 400)}`);
  }
  return cliError('antigravity CLI', res);
}

/**
 * `antigravity --print`: one turn, plain text out, in an empty folder of its own, with its terminal sandbox on and
 * slash commands off. Nothing is approved for it (no --dangerously-skip-permissions), so in print mode a tool that
 * needs permission is turned down.
 */
export class AntigravityCliTransport implements ProviderTransport {
  constructor(
    private readonly run: CommandRunner,
    private readonly command: string,
  ) {}

  private async runOnce(call: ProviderCall, onStdout?: (chunk: string) => void): Promise<CommandResult> {
    const prompt = formatPrompt(call, true);
    if (Buffer.byteLength(prompt, 'utf8') > ANTIGRAVITY_PROMPT_MAX_BYTES || tooLongForWindows(prompt)) {
      throw new ApiError('MODEL_ERROR', 'antigravity CLI failed: the prompt is too long to pass to the CLI');
    }
    const dir = mkdtempSync(join(tmpdir(), 'maxresearch-antigravity-'));
    try {
      const args = ['--output-format', 'text', '--sandbox', '--disable-slash-commands'];
      if (call.model) args.push(`--model=${call.model}`);
      args.push(`--print=${prompt}`);
      return await this.run(this.command, args, { cwd: dir, timeoutMs: CLI_TIMEOUT_MS, signal: call.signal, onStdout });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  async generate(call: ProviderCall): Promise<string> {
    try {
      const res = await this.runOnce(call);
      if (res.code !== 0) throw antigravityError(res);
      return res.stdout.trim();
    } catch (err) {
      throw wrapSpawnError('antigravity CLI', err);
    }
  }

  stream(call: ProviderCall): AsyncIterable<string> {
    return streamFromCallback(async (onChunk) => {
      try {
        const res = await this.runOnce(call, onChunk);
        if (res.code !== 0) throw antigravityError(res);
      } catch (err) {
        throw wrapSpawnError('antigravity CLI', err);
      }
    });
  }
}
