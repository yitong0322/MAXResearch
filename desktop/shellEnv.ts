// A Mac app opened from Finder or the Dock is started by launchd with a bare environment:
// PATH=/usr/bin:/bin:/usr/sbin:/sbin and none of what the user's shell profile sets.
// `claude` and `codex` (the local-subscription model bridge) are found through the shell's PATH (Homebrew,
// ~/.local/bin, an nvm folder…), and they may need the shell's proxy or API settings. So before the server starts,
// the app asks the user's login shell for its environment once, and falls back to the usual install folders when
// the shell cannot be asked.
//
// Windows gives an app the user's own environment, so there the usual folders are only added to PATH.
import { execFile } from 'node:child_process';

export const ENV_MARK_START = '__MAXRESEARCH_ENV_START__';
export const ENV_MARK_END = '__MAXRESEARCH_ENV_END__';

/** Runs `shell args…` and resolves with its stdout. Rejects on a spawn error or timeout. */
export type ShellRunner = (shell: string, args: string[], opts: { timeoutMs: number; env: NodeJS.ProcessEnv }) => Promise<string>;

/**
 * The variables a shell printed between the two markers with `env -0` (NUL after each KEY=VALUE).
 * null when it printed none. Profile banners around the markers are ignored.
 */
export function parseShellEnv(stdout: string): Record<string, string> | null {
  const start = stdout.lastIndexOf(ENV_MARK_START);
  if (start < 0) return null;
  const from = start + ENV_MARK_START.length;
  const end = stdout.indexOf(ENV_MARK_END, from);
  if (end < 0) return null;
  const vars: Record<string, string> = {};
  for (const entry of stdout.slice(from, end).split('\0')) {
    const eq = entry.indexOf('=');
    if (eq > 0) vars[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  return Object.keys(vars).length ? vars : null;
}

/** Folders where the model CLIs and Node are usually installed on a Mac. */
export function wellKnownBinDirs(home: string): string[] {
  return [
    `${home}/.local/bin`,
    `${home}/.claude/local`,
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    `${home}/.npm-global/bin`,
    `${home}/.bun/bin`,
    `${home}/.volta/bin`,
    `${home}/.cargo/bin`,
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ];
}

/** Joins PATH lists in order; an entry keeps the place of its first appearance. */
export function mergePaths(...lists: (string | null | undefined)[]): string {
  const seen = new Set<string>();
  for (const list of lists) {
    for (const dir of (list ?? '').split(':')) {
      if (dir) seen.add(dir);
    }
  }
  return [...seen].join(':');
}

/** The same folders on Windows. */
function windowsBinDirs(home: string, env: NodeJS.ProcessEnv): string[] {
  return [
    `${home}\\.local\\bin`,
    `${env.APPDATA ?? `${home}\\AppData\\Roaming`}\\npm`,
    `${env.LOCALAPPDATA ?? `${home}\\AppData\\Local`}\\Microsoft\\WinGet\\Links`,
    `${home}\\.bun\\bin`,
    `${home}\\.volta\\bin`,
    `${home}\\.cargo\\bin`,
    `${env.ProgramFiles ?? 'C:\\Program Files'}\\nodejs`,
  ];
}

/** What the app was started with, and the usual folders after its PATH. Windows writes the name as Path: one stays. */
export function windowsEnv(env: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = {};
  let path = '';
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === 'PATH') path = value ?? '';
    else merged[key] = value;
  }
  merged.PATH = [...new Set([...path.split(';'), ...windowsBinDirs(home, env)].filter(Boolean))].join(';');
  return merged;
}

/** Not taken from the shell: its own bookkeeping, and switches that change how the server process itself runs. */
const NOT_FROM_SHELL = new Set(['_', 'PWD', 'OLDPWD', 'SHLVL', 'ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE']);

const defaultRunner: ShellRunner = (shell, args, opts) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      shell,
      args,
      { timeout: opts.timeoutMs, env: opts.env, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
    child.stdin?.end(); // an interactive shell must not wait for input
  });

export interface ResolveShellEnvOptions {
  /** The environment the app was started with. */
  env: NodeJS.ProcessEnv;
  home: string;
  run?: ShellRunner;
  timeoutMs?: number;
  platform?: NodeJS.Platform;
}

/**
 * The environment the app's server process should run with: what the app was started with, overlaid with the login
 * shell's variables; PATH is the shell's, then the app's, then the usual install folders. Never rejects.
 */
export async function resolveShellEnv(options: ResolveShellEnvOptions): Promise<NodeJS.ProcessEnv> {
  const { env, home } = options;
  if ((options.platform ?? process.platform) === 'win32') return windowsEnv(env, home);
  const run = options.run ?? defaultRunner;
  const shell = env.SHELL || '/bin/zsh';
  let fromShell: Record<string, string> | null = null;
  try {
    // -i and -l: read the same profile files (~/.zprofile, ~/.zshrc) a terminal window reads.
    const script = `printf '%s' '${ENV_MARK_START}'; /usr/bin/env -0; printf '%s' '${ENV_MARK_END}'`;
    const stdout = await run(shell, ['-ilc', script], {
      timeoutMs: options.timeoutMs ?? 4000,
      env: { ...env, DISABLE_AUTO_UPDATE: 'true' }, // oh-my-zsh: no update prompt
    });
    fromShell = parseShellEnv(stdout);
  } catch {
    fromShell = null;
  }
  const merged: NodeJS.ProcessEnv = { ...env };
  for (const [key, value] of Object.entries(fromShell ?? {})) {
    if (!NOT_FROM_SHELL.has(key) && key !== 'DISABLE_AUTO_UPDATE') merged[key] = value;
  }
  merged.PATH = mergePaths(fromShell?.PATH, env.PATH, wellKnownBinDirs(home).join(':'));
  return merged;
}
