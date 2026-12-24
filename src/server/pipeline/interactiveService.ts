// InteractiveBox generation. The strong model writes one self-contained HTML document; the server
// returns it raw. The web wraps it with wrapHtmlWithErrorBridge (src/shared/sandboxBridge.ts) and renders it in
// <iframe sandbox="allow-scripts">.
import type { ModelGatewayAdapter } from '../../shared/adapters';
import { ApiError } from '../http';
import { toModelError } from './llm';
import { INTERACTIVE_SYSTEM_PROMPT } from './prompts';

export interface InteractiveBundleParams {
  topic: string;
  sourceFormulaOrText: string;
  contextText: string;
  prompt: string;
  /** Present when revising: the current code. */
  previousHtml?: string;
  /** Runtime error reported by the sandbox bridge (auto-fix). */
  runtimeError?: string;
  /** Free-form change request (incremental tweak). */
  instruction?: string;
  signal?: AbortSignal;
}

const MAX_CONTEXT_CHARS = 8000;
const MAX_PREVIOUS_HTML_CHARS = 60_000;

export function buildInteractiveUserPrompt(p: InteractiveBundleParams): string {
  const parts = [`Topic: ${p.topic}`];
  if (p.sourceFormulaOrText.trim()) parts.push(`Formula or mechanism from the paper:\n${p.sourceFormulaOrText}`);
  if (p.contextText.trim()) parts.push(`Paper excerpt:\n<<<\n${p.contextText.slice(0, MAX_CONTEXT_CHARS)}\n>>>`);
  parts.push(`Demo request: ${p.prompt}`);
  if (p.previousHtml) {
    parts.push(`Current code of the demo:\n<<<\n${p.previousHtml.slice(0, MAX_PREVIOUS_HTML_CHARS)}\n>>>`);
    if (p.runtimeError) parts.push(`The demo throws this runtime error in the browser:\n${p.runtimeError}\nFix the cause.`);
    if (p.instruction) parts.push(`Change request: ${p.instruction}`);
    parts.push('Return the full updated HTML document, keeping everything that already works.');
  } else {
    if (p.instruction) parts.push(`Extra request: ${p.instruction}`);
    if (p.runtimeError) parts.push(`Avoid this error seen before: ${p.runtimeError}`);
  }
  return parts.join('\n\n');
}

/** Pull one HTML document out of model text (fences, prose around it). Throws MODEL_ERROR when there is none. */
export function extractHtmlDocument(text: string): string {
  const fenced = [...text.matchAll(/```(?:html|HTML)?\s*\n?([\s\S]*?)```/g)].map((m) => m[1].trim());
  const candidates = [...fenced, text.trim()];
  for (const c of candidates) {
    const start = c.search(/<!doctype html|<html[\s>]/i);
    if (start >= 0) {
      const endIdx = c.toLowerCase().lastIndexOf('</html>');
      return endIdx > start ? c.slice(start, endIdx + '</html>'.length) : c.slice(start);
    }
  }
  for (const c of candidates) {
    if (/<(div|svg|canvas|script|style|body|main|section)[\s>]/i.test(c)) {
      return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"></head><body>\n${c}\n</body></html>`;
    }
  }
  throw new ApiError('MODEL_ERROR', 'The model did not return an HTML document');
}

export async function generateInteractiveBundle(gateway: ModelGatewayAdapter, params: InteractiveBundleParams): Promise<string> {
  let text: string;
  try {
    const res = await gateway.generateText({
      tier: 'strong',
      system: INTERACTIVE_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildInteractiveUserPrompt(params) }],
      maxTokens: 16000,
      signal: params.signal,
    });
    text = res.text;
  } catch (err) {
    throw toModelError(err);
  }
  return extractHtmlDocument(text);
}
