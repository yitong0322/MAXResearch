// The desktop app is started by Finder with launchd's bare environment (PATH=/usr/bin:/bin:/usr/sbin:/sbin).
// The model CLIs, and settings such as a proxy, live in the environment of the user's shell.
import { describe, expect, it } from 'vitest';
import {
  ENV_MARK_END,
  ENV_MARK_START,
  mergePaths,
  parseShellEnv,
  resolveShellEnv,
  wellKnownBinDirs,
} from '../../desktop/shellEnv';

const HOME = '/Users/someone';
const printed = (vars: Record<string, string>) =>
  `${ENV_MARK_START}${Object.entries(vars)
    .map(([k, v]) => `${k}=${v}\0`)
    .join('')}${ENV_MARK_END}`;

describe('parseShellEnv', () => {
  it('reads the variables between the markers and ignores what the shell profile printed around them', () => {
    const out = `Last login: Fri Dec 18\n\u001b[32mwelcome\u001b[0m\n${printed({ PATH: '/opt/homebrew/bin:/usr/bin', LANG: 'zh_CN.UTF-8' })}\nbye\n`;
    expect(parseShellEnv(out)).toEqual({ PATH: '/opt/homebrew/bin:/usr/bin', LANG: 'zh_CN.UTF-8' });
  });

  it('keeps "=" and line breaks inside a value', () => {
    expect(parseShellEnv(printed({ A: 'x=y=z', MULTI: 'line1\nline2', EMPTY: '' }))).toEqual({
      A: 'x=y=z',
      MULTI: 'line1\nline2',
      EMPTY: '',
    });
  });

  it('returns null when the markers are missing or nothing is between them', () => {
    expect(parseShellEnv('zsh: command not found: env')).toBeNull();
    expect(parseShellEnv(`${ENV_MARK_START}${ENV_MARK_END}`)).toBeNull();
    expect(parseShellEnv('')).toBeNull();
  });
});

describe('mergePaths', () => {
  it('keeps the first list first, drops duplicates and empty entries', () => {
    expect(mergePaths('/a:/b::/c', null, '/b:/d', undefined, '/a:/e:')).toBe('/a:/b:/c:/d:/e');
  });
});

describe('resolveShellEnv', () => {
  it('asks the login shell once and takes its variables, with its PATH ahead of the bare one', async () => {
    const calls: { shell: string; args: string[] }[] = [];
    const env = await resolveShellEnv({
      env: { SHELL: '/bin/zsh', PATH: '/usr/bin:/bin', TMPDIR: '/var/folders/xx/T/', HOME },
      home: HOME,
      run: async (shell, args) => {
        calls.push({ shell, args });
        return `noise\n${printed({
          PATH: `${HOME}/.local/bin:/opt/homebrew/bin:/usr/bin`,
          HTTPS_PROXY: 'http://127.0.0.1:7890',
          HOME,
        })}\n`;
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].shell).toBe('/bin/zsh');
    expect(calls[0].args[0]).toBe('-ilc'); // interactive login shell: reads the same profile files as a terminal
    expect(calls[0].args[1]).toContain(ENV_MARK_START);

    expect(env.HTTPS_PROXY).toBe('http://127.0.0.1:7890'); // from the shell
    expect(env.TMPDIR).toBe('/var/folders/xx/T/'); // only the app had it: kept
    const dirs = env.PATH!.split(':');
    expect(dirs.slice(0, 4)).toEqual([`${HOME}/.local/bin`, '/opt/homebrew/bin', '/usr/bin', '/bin']);
    expect(new Set(dirs).size).toBe(dirs.length);
  });

  it("does not take the shell's own bookkeeping, nor a switch that would change how the server process runs", async () => {
    const env = await resolveShellEnv({
      env: { SHELL: '/bin/zsh', PATH: '/usr/bin', PWD: '/' },
      home: HOME,
      run: async () =>
        printed({ PATH: '/usr/bin', PWD: HOME, OLDPWD: '/tmp', SHLVL: '2', _: '/usr/bin/env', ELECTRON_RUN_AS_NODE: '1', KEEP: 'yes' }),
    });
    expect(env.KEEP).toBe('yes');
    expect(env.PWD).toBe('/');
    expect(env.OLDPWD).toBeUndefined();
    expect(env.SHLVL).toBeUndefined();
    expect(env._).toBeUndefined();
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
  });

  it('still finds the usual install folders when the shell cannot be asked', async () => {
    const env = await resolveShellEnv({
      env: { SHELL: '/bin/zsh', PATH: '/usr/bin:/bin', TMPDIR: '/t' },
      home: HOME,
      run: async () => {
        throw new Error('shell timed out');
      },
    });
    const dirs = env.PATH!.split(':');
    expect(dirs.slice(0, 2)).toEqual(['/usr/bin', '/bin']);
    for (const dir of wellKnownBinDirs(HOME)) expect(dirs).toContain(dir);
    expect(dirs).toContain('/opt/homebrew/bin');
    expect(dirs).toContain(`${HOME}/.local/bin`);
    expect(env.TMPDIR).toBe('/t');
  });

  it('uses zsh when SHELL is not set', async () => {
    let asked = '';
    await resolveShellEnv({
      env: { PATH: '/usr/bin' },
      home: HOME,
      run: async (shell) => {
        asked = shell;
        return '';
      },
    });
    expect(asked).toBe('/bin/zsh');
  });
});
