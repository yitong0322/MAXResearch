// What a conversation of the chat remembers: every earlier turn of it goes to the model with the next
// message, newest kept first, up to a number of characters that depends on the account that answers. The oldest turns
// are left out first rather than summarised: a summary would be another model call before every message, and slower.
// The newest turn is always kept, cut to fit.
import type { ProviderId } from '../../shared/types';
import type { Earlier } from './askService';

/** Characters of earlier turns given to a model with a message. Large-context accounts get the default (about 24k
 * characters is roughly 8–24k tokens, small beside the 128k–1M those models take, and leaves room for the paper's
 * pages); DeepSeek's 64k context gets less, and a local Ollama model, often 8k, much less. */
export const DEFAULT_MEMORY_CHARS = 24_000;
export const MEMORY_CHARS: Record<ProviderId, number> = {
  'claude-cli': DEFAULT_MEMORY_CHARS,
  'codex-cli': DEFAULT_MEMORY_CHARS,
  'antigravity-cli': DEFAULT_MEMORY_CHARS,
  openrouter: DEFAULT_MEMORY_CHARS,
  anthropic: DEFAULT_MEMORY_CHARS,
  openai: DEFAULT_MEMORY_CHARS,
  gemini: DEFAULT_MEMORY_CHARS,
  deepseek: 16_000,
  ollama: 6_000,
};

const sizeOf = (t: Earlier) => t.question.length + t.answer.length;

/** The earlier turns that fit in `chars`, in their order: the newest ones. */
export function fitMemory(before: readonly Earlier[], chars: number): Earlier[] {
  const kept: Earlier[] = [];
  let used = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    const turn = before[i];
    if (used + sizeOf(turn) <= chars) {
      kept.unshift(turn);
      used += sizeOf(turn);
      continue;
    }
    if (!kept.length) {
      const question = turn.question.slice(0, Math.floor(chars / 2));
      kept.unshift({ question, answer: `${turn.answer.slice(0, Math.max(0, chars - question.length - 1))}…`.slice(0, Math.max(0, chars - question.length)) });
    }
    break;
  }
  return kept;
}
