import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { buildInteractiveUserPrompt, extractHtmlDocument } from '../../src/server/pipeline/interactiveService';
import { INTERACTIVE_SYSTEM_PROMPT } from '../../src/server/pipeline/prompts';
import { FakeModelGateway, InMemoryStorageAdapter, makeSampleSnapshot, SAMPLE_IDS, SAMPLE_WS_ID } from '../helpers';

const HTML = '<!DOCTYPE html><html><body><input type="range"></body></html>';

function setup() {
  const storage = new InMemoryStorageAdapter([makeSampleSnapshot()]);
  const gateway = new FakeModelGateway();
  return { storage, gateway, app: buildServer({ storage, gateway }) };
}

describe('interactive service', () => {
  it('extracts one HTML document from fenced model output, or wraps a fragment', () => {
    expect(extractHtmlDocument(`Here you go:\n\`\`\`html\n${HTML}\n\`\`\`\nEnjoy`)).toBe(HTML);
    expect(extractHtmlDocument('<div id="x"></div>')).toContain('<!DOCTYPE html>');
    expect(() => extractHtmlDocument('sorry, no code')).toThrow(/HTML/);
  });

  it('revision prompt carries the current code, runtime error and change request', () => {
    const p = buildInteractiveUserPrompt({ topic: 't', sourceFormulaOrText: 'N \\times N', contextText: 'ctx', prompt: 'demo', previousHtml: HTML, runtimeError: 'x is undefined', instruction: '加一个滑块' });
    expect(p).toContain(HTML);
    expect(p).toContain('x is undefined');
    expect(p).toContain('加一个滑块');
    expect(p).toContain('N \\times N');
  });
});

describe('interactive routes', () => {
  it('generate returns the raw HTML from the strong tier, made from what the box stands with', async () => {
    const { app, gateway } = setup();
    gateway.enqueue('```html\n' + HTML + '\n```');
    const res = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${SAMPLE_WS_ID}/interactive/generate`,
      payload: { boxId: SAMPLE_IDS.interactive, topic: 'Recomputation', sourceFormulaOrText: 'N \\times N', prompt: '用滑块调 N' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ htmlBundle: HTML });
    expect(gateway.calls[0].tier).toBe('strong');
    expect(gateway.calls[0].system).toBe(INTERACTIVE_SYSTEM_PROMPT);
    expect(gateway.calls[0].messages[0].content).toContain('We recompute attention in the backward pass');
    const gone = await app.inject({ method: 'POST', url: `/api/workspaces/${SAMPLE_WS_ID}/interactive/generate`, payload: { boxId: 'nope', topic: 't', sourceFormulaOrText: '', prompt: 'p' } });
    expect(gone.statusCode).toBe(404);
  });

  it('revise uses the saved box, its source FoldBox text and the runtime error', async () => {
    const { app, gateway } = setup();
    gateway.enqueue(HTML);
    const res = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${SAMPLE_WS_ID}/interactive/revise`,
      payload: { boxId: SAMPLE_IDS.interactive, runtimeError: 'ReferenceError: foo' },
    });
    expect(res.statusCode).toBe(200);
    const prompt = gateway.calls[0].messages[0].content;
    expect(prompt).toContain('ReferenceError: foo');
    expect(prompt).toContain('We recompute attention in the backward pass');
    expect(prompt).toContain('<input type="range">');
  });

  it('revise rejects an empty request, an unknown box, and maps a non-HTML answer to 502', async () => {
    const { app, gateway } = setup();
    const base = `/api/workspaces/${SAMPLE_WS_ID}/interactive/revise`;
    expect((await app.inject({ method: 'POST', url: base, payload: { boxId: SAMPLE_IDS.interactive } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: base, payload: { boxId: 'nope', instruction: 'x' } })).statusCode).toBe(404);
    gateway.enqueue('I cannot do that.');
    const bad = await app.inject({ method: 'POST', url: base, payload: { boxId: SAMPLE_IDS.interactive, instruction: 'x' } });
    expect(bad.statusCode).toBe(502);
    expect(bad.json().error.code).toBe('MODEL_ERROR');
  });
});
