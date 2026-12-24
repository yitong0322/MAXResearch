import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { InMemoryStorageAdapter } from '../helpers';

// W0 smoke test: the app boots, unknown routes 404 with the ApiErrorBody shape.
// Placeholder routes answer 501 until their workstream replaces them; this test does not depend on that.
describe('server skeleton', () => {
  it('boots and answers health and 404 in the API error shape', async () => {
    const app = buildServer({ storage: new InMemoryStorageAdapter() });
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    const missing = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } });
    await app.close();
  });
});
