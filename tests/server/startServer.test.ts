// startServer: the one way to boot the local server (CLI entry and the desktop app's server process).
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startServer } from '../../src/server/start';

let scratch: string | null = null;
afterEach(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  scratch = null;
});

describe('startServer', () => {
  it('listens on a free port when asked for port 0, reports it, and creates the data folder', async () => {
    scratch = mkdtempSync(join(tmpdir(), 'maxresearch-start-'));
    const dataDir = join(scratch, 'nested', 'data');
    const server = await startServer({ dataDir, port: 0 });
    try {
      expect(server.port).toBeGreaterThan(0);
      expect(server.url).toBe(`http://127.0.0.1:${server.port}`);
      expect(existsSync(dataDir)).toBe(true);

      const health = await fetch(`${server.url}/api/health`);
      expect(await health.json()).toEqual({ ok: true });

      // a real storage is wired in: the workspace list answers
      const list = await fetch(`${server.url}/api/workspaces`);
      expect(list.status).toBe(200);
    } finally {
      await server.close();
    }
    await expect(fetch(`${server.url}/api/health`)).rejects.toThrow();
  });

  it('with fallbackToFreePort, takes another port when the wanted one is in use', async () => {
    scratch = mkdtempSync(join(tmpdir(), 'maxresearch-start-'));
    const first = await startServer({ dataDir: join(scratch, 'a'), port: 0 });
    try {
      const second = await startServer({ dataDir: join(scratch, 'b'), port: first.port, fallbackToFreePort: true });
      try {
        expect(second.port).toBeGreaterThan(0);
        expect(second.port).not.toBe(first.port);
        expect(await (await fetch(`${second.url}/api/health`)).json()).toEqual({ ok: true });
      } finally {
        await second.close();
      }
    } finally {
      await first.close();
    }
  });

  it('with fallbackToFreePort, still takes the wanted port when it is free', async () => {
    scratch = mkdtempSync(join(tmpdir(), 'maxresearch-start-'));
    const probe = await startServer({ dataDir: join(scratch, 'a'), port: 0 });
    const freePort = probe.port;
    await probe.close();
    const server = await startServer({ dataDir: join(scratch, 'b'), port: freePort, fallbackToFreePort: true });
    try {
      expect(server.port).toBe(freePort);
    } finally {
      await server.close();
    }
  });

  it('without it, a port in use is an error', async () => {
    scratch = mkdtempSync(join(tmpdir(), 'maxresearch-start-'));
    const first = await startServer({ dataDir: join(scratch, 'a'), port: 0 });
    try {
      await expect(startServer({ dataDir: join(scratch, 'b'), port: first.port })).rejects.toMatchObject({
        code: 'EADDRINUSE',
      });
    } finally {
      await first.close();
    }
  });
});
