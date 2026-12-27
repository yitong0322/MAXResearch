// How the model CLIs are found and started on Windows (src/server/gateway/windowsCommand.ts), and the PATH they are looked for on.
import { describe, expect, it } from 'vitest';
import { windowsEnv } from '../../desktop/shellEnv';
import { resolveWindowsCommand, tooLongForWindows, WINDOWS_ARGUMENT_MAX } from '../../src/server/gateway/windowsCommand';

const NPM = 'C:\\Users\\me\\AppData\\Roaming\\npm';
const NODE = 'C:\\Program Files\\nodejs';
const shim = (target: string) => `@ECHO off\r\nSETLOCAL\r\nCALL :find_dp0\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*\r\n`;
const lookup = (files: Record<string, string>, path = `${NPM};${NODE}`) => ({
  path,
  exists: (file: string) => file in files,
  read: (file: string) => files[file],
});

describe('the program behind a command on Windows', () => {
  it('an .exe on the PATH', () => {
    expect(resolveWindowsCommand('claude', lookup({ [`${NODE}\\claude.exe`]: '' }))).toEqual({ file: `${NODE}\\claude.exe`, args: [] });
  });

  it('the script that the batch file of npm names, with Node', () => {
    const files = { [`${NPM}\\codex.cmd`]: shim('node_modules\\@openai\\codex\\bin\\codex.js'), [`${NODE}\\node.exe`]: '' };
    expect(resolveWindowsCommand('codex', lookup(files))).toEqual({ file: `${NODE}\\node.exe`, args: [`${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`] });
  });

  it('none: the same error as spawn gives', () => {
    expect(() => resolveWindowsCommand('claude', lookup({}))).toThrow(expect.objectContaining({ code: 'ENOENT' }));
  });

  it('a long text is too long for an argument there only', () => {
    const text = 'a'.repeat(WINDOWS_ARGUMENT_MAX + 1);
    expect(tooLongForWindows(text, 'win32')).toBe(true);
    expect(tooLongForWindows(text, 'darwin')).toBe(false);
  });
});

it('on Windows the usual folders come after the PATH the app was started with, under one name', () => {
  const env = windowsEnv({ Path: 'C:\\Windows', APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'C:\\Users\\me');
  expect(env).not.toHaveProperty('Path');
  expect(env.PATH?.split(';')[0]).toBe('C:\\Windows');
  expect(env.PATH?.split(';')).toContain(NPM);
});
