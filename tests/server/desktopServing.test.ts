// Desktop app: the local server also serves the built web UI, and only answers its own pages.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { InMemoryStorageAdapter } from '../helpers';

const INDEX_HTML = '<!doctype html><html><head><title>MaxResearch</title></head><body><div id="root"></div></body></html>';

let webDir: string;

beforeAll(() => {
  webDir = mkdtempSync(join(tmpdir(), 'maxresearch-web-'));
  writeFileSync(join(webDir, 'index.html'), INDEX_HTML);
  mkdirSync(join(webDir, 'assets'));
  writeFileSync(join(webDir, 'assets', 'app.js'), 'console.log("maxresearch")');
});

afterAll(() => rmSync(webDir, { recursive: true, force: true }));

const deps = () => ({ storage: new InMemoryStorageAdapter([]) });

describe('serving the built web UI (webDir)', () => {
  it('serves index.html at / and the files next to it', async () => {
    const app = buildServer(deps(), { webDir });
    const index = await app.inject({ method: 'GET', url: '/' });
    expect(index.statusCode).toBe(200);
    expect(index.headers['content-type']).toMatch(/^text\/html/);
    expect(index.body).toBe(INDEX_HTML);

    const asset = await app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['content-type']).toMatch(/javascript/);
    expect(asset.body).toBe('console.log("maxresearch")');
    await app.close();
  });

  it('answers a page address that is not a file with index.html (the OpenRouter redirect lands on /?code=…)', async () => {
    const app = buildServer(deps(), { webDir });
    const res = await app.inject({ method: 'GET', url: '/?code=abc123' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(INDEX_HTML);

    const deep = await app.inject({ method: 'GET', url: '/some/page', headers: { accept: 'text/html' } });
    expect(deep.statusCode).toBe(200);
    expect(deep.body).toBe(INDEX_HTML);
    await app.close();
  });

  it('keeps JSON errors for the API: an unknown /api path is a 404 body, never the page', async () => {
    const app = buildServer(deps(), { webDir });
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });

    const post = await app.inject({ method: 'POST', url: '/some/page' });
    expect(post.statusCode).toBe(404);
    expect(post.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });

    // a missing file stays a 404: answering it with the page would hide a broken build behind a MIME error
    const missing = await app.inject({ method: 'GET', url: '/assets/missing.js' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });

    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.json()).toEqual({ ok: true });
    await app.close();
  });

  it('serves no page when webDir is not set (dev: vite serves the UI)', async () => {
    const app = buildServer(deps());
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
    await app.close();
  });
});

describe('sameOriginOnly (desktop app)', () => {
  const HOST = '127.0.0.1:43210';
  const get = (app: ReturnType<typeof buildServer>, headers: Record<string, string>) =>
    app.inject({ method: 'GET', url: '/api/health', headers });

  it('answers its own pages and requests without an Origin (curl, a top-level navigation)', async () => {
    const app = buildServer(deps(), { sameOriginOnly: true });
    expect((await get(app, { host: HOST, origin: `http://${HOST}` })).statusCode).toBe(200);
    expect((await get(app, { host: HOST })).statusCode).toBe(200);
    expect((await get(app, { host: 'localhost:43210', origin: 'http://localhost:43210' })).statusCode).toBe(200);
    await app.close();
  });

  it('refuses a request sent by another site, or by a sandboxed frame (Origin: null)', async () => {
    const app = buildServer(deps(), { sameOriginOnly: true });
    const foreign = await get(app, { host: HOST, origin: 'https://evil.example' });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });

    expect((await get(app, { host: HOST, origin: 'null' })).statusCode).toBe(403);
    // another local server's page (a different port) is another origin too
    expect((await get(app, { host: HOST, origin: 'http://127.0.0.1:5173' })).statusCode).toBe(403);
    await app.close();
  });

  it('refuses a request whose Host is not this machine (DNS rebinding)', async () => {
    const app = buildServer(deps(), { sameOriginOnly: true });
    const res = await get(app, { host: 'evil.example:43210' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    await app.close();
  });

  it('is off by default, so the vite dev server (another origin) can still proxy to the API', async () => {
    const app = buildServer(deps());
    expect((await get(app, { host: 'localhost:5173', origin: 'http://localhost:5173' })).statusCode).toBe(200);
    await app.close();
  });
});
