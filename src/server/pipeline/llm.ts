// Small helpers around ModelGatewayAdapter shared by every AI service.
import type { ZodType } from 'zod';
import type { ModelGatewayAdapter } from '../../shared/adapters';
import { extractAndValidateJson, JsonExtractionError } from '../../shared/schemas';
import type { ModelTier } from '../../shared/types';
import { ApiError, isApiErrorCode } from '../http';

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Errors without an API code (network, CLI crash) become MODEL_ERROR so routes answer 502, not 500. */
export function toModelError(err: unknown): Error {
  const code = (err as { code?: unknown })?.code;
  if (err instanceof Error && isApiErrorCode(code)) return err;
  if (err instanceof JsonExtractionError) return err;
  return new ApiError('MODEL_ERROR', errorMessage(err));
}

export interface JsonCall<T> {
  tier: ModelTier;
  system: string;
  user: string;
  schema: ZodType<T>;
  signal?: AbortSignal;
  maxTokens?: number;
  /** Extra check after schema validation; return a problem description to retry once with it, or null. */
  check?: (value: T) => string | null;
}

/**
 * Ask for JSON and validate it. Retries once when the output fails extraction / validation / `check`.
 * After the retry a failing `check` is tolerated (the last valid value is returned); invalid JSON throws.
 */
export async function generateJson<T>(gateway: ModelGatewayAdapter, call: JsonCall<T>): Promise<T> {
  let lastErr: unknown;
  let lastValid: { value: T } | null = null;
  let feedback = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const content = attempt === 0 ? call.user : `${call.user}\n\n${feedback}`;
    let text: string;
    try {
      const res = await gateway.generateText({
        tier: call.tier,
        system: call.system,
        messages: [{ role: 'user', content }],
        jsonMode: true,
        maxTokens: call.maxTokens,
        signal: call.signal,
      });
      text = res.text;
    } catch (err) {
      throw toModelError(err);
    }
    try {
      const value = extractAndValidateJson(text, call.schema);
      const problem = call.check?.(value) ?? null;
      if (!problem) return value;
      lastValid = { value };
      feedback = `Your previous answer broke a rule: ${problem}. Answer again with only the corrected JSON.`;
    } catch (err) {
      if (!(err instanceof JsonExtractionError)) throw err;
      lastErr = err;
      feedback = 'Your previous answer was not valid JSON for the requested shape. Output only the JSON object.';
    }
  }
  if (lastValid) return lastValid.value;
  throw lastErr;
}

/** Plain-text generation with errors mapped to API codes. */
export async function generatePlain(
  gateway: ModelGatewayAdapter,
  req: { tier: ModelTier; system: string; user: string; maxTokens?: number; signal?: AbortSignal },
): Promise<string> {
  try {
    const res = await gateway.generateText({
      tier: req.tier,
      system: req.system,
      messages: [{ role: 'user', content: req.user }],
      maxTokens: req.maxTokens,
      signal: req.signal,
    });
    return res.text.trim();
  } catch (err) {
    throw toModelError(err);
  }
}

/** Run `fn` over items with at most `limit` in flight, in item order. */
export async function mapLimit<T>(items: T[], limit: number, fn: (item: T, index: number) => Promise<void>, signal?: AbortSignal) {
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length && !signal?.aborted) {
      const i = next++;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

export const truncate = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);
