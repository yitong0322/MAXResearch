// Starting the model CLIs on Windows. There, `claude` is claude.exe or, when npm installed it, claude.cmd: a small batch
// file that calls the real program. Node does not start a batch file without a shell, and cmd.exe cannot carry a prompt
// with line breaks in an argument. So the batch file is read, and the program it names is started directly.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { win32 } from 'node:path';

export interface ResolvedCommand {
  file: string;
  /** Before the caller's own arguments: the script, when `file` is Node. */
  args: string[];
}

export interface WindowsLookup {
  path: string;
  exists: (file: string) => boolean;
  read: (file: string) => string;
}

const onThisComputer = (): WindowsLookup => ({
  path: process.env.PATH ?? '',
  exists: existsSync,
  read: (file) => readFileSync(file, 'utf8'),
});

const notFound = (command: string) => Object.assign(new Error(`${command} not found`), { code: 'ENOENT' });

/** What npm's (and pnpm's) batch file starts: the last quoted path under its own folder that is given all arguments (%*). */
export function shimTarget(text: string): string | null {
  const found = [...text.matchAll(/"%(?:~dp0|dp0%)[\\/]*([^"]+)"\s+%\*/gi)];
  return found.length ? found[found.length - 1][1] : null;
}

/** The program to start for a command. Throws with code ENOENT, as spawn does, when there is none. */
export function resolveWindowsCommand(command: string, lookup: WindowsLookup = onThisComputer()): ResolvedCommand {
  if (/[\\/]/.test(command)) return { file: command, args: [] };
  const dirs = lookup.path.split(';').map((dir) => dir.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
  for (const dir of dirs) {
    const exe = win32.join(dir, `${command}.exe`);
    if (lookup.exists(exe)) return { file: exe, args: [] };
    const shim = win32.join(dir, `${command}.cmd`);
    if (!lookup.exists(shim)) continue;
    const target = shimTarget(lookup.read(shim));
    if (!target) continue;
    const program = win32.join(dir, target);
    if (/\.exe$/i.test(program)) return { file: program, args: [] };
    if (!/\.[cm]?js$/i.test(program)) continue;
    const node = [dir, ...dirs].map((d) => win32.join(d, 'node.exe')).find(lookup.exists);
    if (node) return { file: node, args: [program] };
  }
  throw notFound(command);
}

/** Ends a program and what it started: Windows has no SIGTERM, and ending only the first would leave the others. */
export function killWindowsTree(pid: number | undefined): void {
  if (pid === undefined) return;
  spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
}

/** Windows takes at most 32,767 characters for a whole command line; the rest is left for the path and the flags. */
export const WINDOWS_ARGUMENT_MAX = 24_000;

/** Whether a text is too long for one argument on Windows; quotes and backslashes may be written with one more character. */
export const tooLongForWindows = (text: string, platform: NodeJS.Platform = process.platform): boolean =>
  platform === 'win32' && text.length + (text.match(/["\\]/g)?.length ?? 0) > WINDOWS_ARGUMENT_MAX;
