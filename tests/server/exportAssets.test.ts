// Export CSS assets: in the packaged desktop app the source tree is not there, so the tokens file is looked up
// in the folder the app names.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const saved = process.env.MAXRESEARCH_ASSETS_DIR;
let dir: string | null = null;

afterEach(() => {
  if (saved === undefined) delete process.env.MAXRESEARCH_ASSETS_DIR;
  else process.env.MAXRESEARCH_ASSETS_DIR = saved;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
  vi.resetModules();
});

describe('smartKitTokensCss', () => {
  it('reads the tokens from MAXRESEARCH_ASSETS_DIR when it is set (packaged app)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'maxresearch-assets-'));
    writeFileSync(join(dir, 'smartkit-tokens.css'), ':root{--probe:1}');
    process.env.MAXRESEARCH_ASSETS_DIR = dir;
    vi.resetModules();
    const { smartKitTokensCss } = await import('../../src/server/export/assets');
    expect(smartKitTokensCss()).toBe(':root{--probe:1}');
  });

  it('reads the tokens from the source tree otherwise', async () => {
    delete process.env.MAXRESEARCH_ASSETS_DIR;
    vi.resetModules();
    const { smartKitTokensCss } = await import('../../src/server/export/assets');
    expect(smartKitTokensCss()).toContain('--sk-');
  });
});
