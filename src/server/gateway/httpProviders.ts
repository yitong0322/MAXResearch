// HTTP model providers: one OpenAI-compatible transport (OpenAI, OpenRouter, DeepSeek, Ollama), plus native
// Anthropic Messages and Google Gemini. `fetch` is injectable so tests never touch the network.
import { ApiError } from '../http';
import type { ChatImage } from '../../shared/types';
import { base64Of, lastUserIndex, type ProviderCall, type ProviderTransport, splitSystem } from './types';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const DEFAULT_BASE_URLS = {
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  deepseek: 'https://api.deepseek.com/v1',
  ollama: 'http://127.0.0.1:11434/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
} as const;

const DEFAULT_MAX_TOKENS = 8192;
const trimSlash = (u: string) => u.replace(/\/+$/, '');

async function postJson(fetchFn: FetchLike, label: string, url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new ApiError('MODEL_ERROR', `${label} request failed: ${(err as Error).message}`);
  }
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 400);
    } catch {
      /* ignore */
    }
    throw new ApiError('MODEL_ERROR', `${label} HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  return res;
}

/** Yield the `data:` payload of each SSE event in a fetch response body. */
export async function* readSseData(res: Response): AsyncIterable<string> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const flushEvent = function* (raw: string) {
    const data = raw
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data) yield data;
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.search(/\r?\n\r?\n/)) >= 0) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx).replace(/^\r?\n\r?\n/, '');
      yield* flushEvent(raw);
    }
  }
  buf += decoder.decode();
  if (buf.trim()) yield* flushEvent(buf);
}

function safeJson(s: string): any {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

export interface HttpProviderOptions {
  label: string;
  apiKey?: string;
  baseUrl?: string;
  fetch: FetchLike;
  extraHeaders?: Record<string, string>;
}

/** Pictures as Anthropic image blocks (the Messages API, and `claude -p` with stream-json input). */
export const anthropicImages = (images: ChatImage[]) => images.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mime, data: base64Of(img) } }));

/** POST {base}/chat/completions — OpenAI, OpenRouter, DeepSeek, Ollama (/v1). */
export class OpenAiCompatibleTransport implements ProviderTransport {
  constructor(private readonly opts: HttpProviderOptions & { baseUrl: string }) {}

  private request(call: ProviderCall, stream: boolean) {
    const { system, messages } = splitSystem(call);
    const headers: Record<string, string> = { ...(this.opts.extraHeaders ?? {}) };
    if (this.opts.apiKey) headers.authorization = `Bearer ${this.opts.apiKey}`;
    const last = lastUserIndex(messages);
    const withImages = messages.map((m, i) =>
      i === last && call.images?.length
        ? { role: m.role, content: [{ type: 'text', text: m.content }, ...call.images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mime};base64,${base64Of(img)}` } }))] }
        : m,
    );
    const body: Record<string, unknown> = {
      model: call.model,
      messages: [...(system ? [{ role: 'system', content: system }] : []), ...withImages],
      stream,
    };
    if (call.maxTokens) body.max_tokens = call.maxTokens;
    if (call.temperature !== undefined) body.temperature = call.temperature;
    return postJson(this.opts.fetch, this.opts.label, `${trimSlash(this.opts.baseUrl)}/chat/completions`, headers, body, call.signal);
  }

  async generate(call: ProviderCall): Promise<string> {
    const json: any = await (await this.request(call, false)).json();
    const text = json?.choices?.[0]?.message?.content;
    if (typeof text !== 'string') throw new ApiError('MODEL_ERROR', `${this.opts.label} returned no text`);
    return text;
  }

  async *stream(call: ProviderCall): AsyncIterable<string> {
    const res = await this.request(call, true);
    for await (const data of readSseData(res)) {
      if (data.trim() === '[DONE]') break;
      const json = safeJson(data);
      if (json?.error) throw new ApiError('MODEL_ERROR', `${this.opts.label}: ${json.error.message ?? 'stream error'}`);
      const delta = json?.choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta) yield delta;
    }
  }
}

/** Anthropic Messages API (raw HTTP; no SDK dependency is installed in this project). */
export class AnthropicTransport implements ProviderTransport {
  constructor(private readonly opts: HttpProviderOptions) {}

  private request(call: ProviderCall, stream: boolean) {
    const { system, messages } = splitSystem(call);
    const headers: Record<string, string> = { 'anthropic-version': '2023-06-01' };
    if (this.opts.apiKey) headers['x-api-key'] = this.opts.apiKey;
    const last = lastUserIndex(messages);
    const body: Record<string, unknown> = {
      model: call.model,
      max_tokens: call.maxTokens ?? DEFAULT_MAX_TOKENS,
      messages: messages.map((m, i) => (i === last && call.images?.length ? { role: m.role, content: [...anthropicImages(call.images), { type: 'text', text: m.content }] } : m)),
      stream,
    };
    if (system) body.system = system;
    const base = trimSlash(this.opts.baseUrl ?? DEFAULT_BASE_URLS.anthropic);
    return postJson(this.opts.fetch, this.opts.label, `${base}/messages`, headers, body, call.signal);
  }

  async generate(call: ProviderCall): Promise<string> {
    const json: any = await (await this.request(call, false)).json();
    if (json?.stop_reason === 'refusal') throw new ApiError('MODEL_ERROR', 'Anthropic declined the request');
    const blocks: any[] = Array.isArray(json?.content) ? json.content : [];
    return blocks.filter((b) => b?.type === 'text').map((b) => b.text).join('');
  }

  async *stream(call: ProviderCall): AsyncIterable<string> {
    const res = await this.request(call, true);
    for await (const data of readSseData(res)) {
      const json = safeJson(data);
      if (json?.type === 'error') throw new ApiError('MODEL_ERROR', `Anthropic: ${json.error?.message ?? 'stream error'}`);
      if (json?.type === 'content_block_delta' && json.delta?.type === 'text_delta' && json.delta.text) yield json.delta.text;
    }
  }
}

/** Google Gemini generateContent / streamGenerateContent (SSE). */
export class GeminiTransport implements ProviderTransport {
  constructor(private readonly opts: HttpProviderOptions) {}

  private request(call: ProviderCall, stream: boolean) {
    const { system, messages } = splitSystem(call);
    const headers: Record<string, string> = {};
    if (this.opts.apiKey) headers['x-goog-api-key'] = this.opts.apiKey;
    const body: Record<string, unknown> = {
      contents: messages.map((m, i) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }, ...(i === lastUserIndex(messages) ? (call.images ?? []).map((img) => ({ inline_data: { mime_type: img.mime, data: base64Of(img) } })) : [])],
      })),
      generationConfig: {
        maxOutputTokens: call.maxTokens ?? DEFAULT_MAX_TOKENS,
        ...(call.temperature !== undefined ? { temperature: call.temperature } : {}),
      },
    };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    const base = trimSlash(this.opts.baseUrl ?? DEFAULT_BASE_URLS.gemini);
    const model = encodeURIComponent(call.model);
    const url = stream ? `${base}/models/${model}:streamGenerateContent?alt=sse` : `${base}/models/${model}:generateContent`;
    return postJson(this.opts.fetch, this.opts.label, url, headers, body, call.signal);
  }

  private static textOf(json: any): string {
    const parts: any[] = json?.candidates?.[0]?.content?.parts ?? [];
    return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
  }

  async generate(call: ProviderCall): Promise<string> {
    return GeminiTransport.textOf(await (await this.request(call, false)).json());
  }

  async *stream(call: ProviderCall): AsyncIterable<string> {
    const res = await this.request(call, true);
    for await (const data of readSseData(res)) {
      const text = GeminiTransport.textOf(safeJson(data));
      if (text) yield text;
    }
  }
}

/** OpenRouter OAuth PKCE: exchange the authorization code for a user-scoped API key. */
export async function exchangeOpenRouterCode(code: string, codeVerifier: string, fetchFn: FetchLike = fetch): Promise<string> {
  const res = await postJson(fetchFn, 'OpenRouter', `${DEFAULT_BASE_URLS.openrouter}/auth/keys`, {}, {
    code,
    code_verifier: codeVerifier,
    code_challenge_method: 'S256',
  });
  const json: any = await res.json();
  if (typeof json?.key !== 'string' || !json.key) throw new ApiError('MODEL_ERROR', 'OpenRouter returned no key');
  return json.key;
}
