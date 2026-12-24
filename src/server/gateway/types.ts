// Internal transport contract shared by CLI and HTTP providers.
import { readFileSync } from 'node:fs';
import type { ChatImage, ChatMessage } from '../../shared/types';

export interface ProviderCall {
  model: string;
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
  signal?: AbortSignal;
  /** Pictures for the last user message (only to transports of accounts that take them). */
  images?: ChatImage[];
}

/** A picture as base64, read from its file. */
export const base64Of = (image: ChatImage): string => readFileSync(image.path).toString('base64');

/** The place of the last user message, which the pictures go with; -1 when there is none. */
export const lastUserIndex = (messages: { role: string }[]): number => messages.map((m) => m.role).lastIndexOf('user');

export interface ProviderTransport {
  generate(call: ProviderCall): Promise<string>;
  stream(call: ProviderCall): AsyncIterable<string>;
}

/** Merge `system` and any system-role messages into one system string; keep user/assistant turns. */
export function splitSystem(call: Pick<ProviderCall, 'system' | 'messages'>): {
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
} {
  const sys: string[] = call.system ? [call.system] : [];
  const messages: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of call.messages) {
    if (m.role === 'system') sys.push(m.content);
    else messages.push({ role: m.role, content: m.content });
  }
  return { system: sys.join('\n\n'), messages };
}
