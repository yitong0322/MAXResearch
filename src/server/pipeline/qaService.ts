// Branching Q&A context. A QABox sees only: the card, figure, cited paper or page its branch tree started from,
// with the words of it that it was asked about, and the conversation of each ancestor QABox from the root down to itself.
// Sibling branches are never included.
import type { ModelGatewayAdapter, StorageAdapter } from '../../shared/adapters';
import { asWritten, isOnPage } from '../../shared/cardText';
import type { CanvasBox, ChatMessage, QABox, Quote, WorkspaceSnapshot } from '../../shared/types';
import { findWords } from '../../shared/words';
import { ApiError } from '../http';
import { materialFor } from './material';
import { QA_SYSTEM_PROMPT } from './prompts';

const MAX_QUOTE_CHARS = 6000;
/** Of something longer than that, so much of its beginning, and the rest around the words in question. */
const HEAD_CHARS = 1000;

function cut(text: string, words = ''): string {
  const at = text.length > MAX_QUOTE_CHARS && words ? (findWords([text], words)[0]?.start ?? 0) : 0;
  const room = MAX_QUOTE_CHARS - HEAD_CHARS;
  if (at < room) return text.slice(0, MAX_QUOTE_CHARS);
  return `${text.slice(0, HEAD_CHARS)}\n[…]\n${text.slice(at - room / 2, at + room / 2)}`;
}

/** What words were taken from: a page, or a card or figure by its name. */
function originOf(snapshot: WorkspaceSnapshot, quote: Quote): string {
  if (isOnPage(quote)) return ` (from page ${quote.page})`;
  const title = boxTitle(snapshot.boxes.find((b) => b.id === quote.boxId));
  return title ? ` (from "${title}")` : '';
}

function boxTitle(box: CanvasBox | undefined): string | null {
  if (!box) return null;
  const p = box.payload as { title?: unknown; label?: unknown };
  if (typeof p.title === 'string' && p.title) return p.title;
  if (typeof p.label === 'string' && p.label) return p.label;
  return null;
}

/** Parent of a QABox: explicit parentQABoxId, or the QABox whose answer its words are in (a fork from a selection). */
function parentOf(snapshot: WorkspaceSnapshot, { payload: { parentQABoxId, quote } }: QABox): QABox | null {
  const id = parentQABoxId ?? (quote && !isOnPage(quote) ? quote.boxId : null);
  if (!id) return null;
  const parent = snapshot.boxes.find((b) => b.id === id);
  return parent?.type === 'qa' ? parent : null;
}

/** Root → … → target chain of QABoxes. */
export function qaAncestorChain(snapshot: WorkspaceSnapshot, qaBoxId: string): QABox[] {
  const target = snapshot.boxes.find((b) => b.id === qaBoxId);
  if (!target || target.type !== 'qa') throw new ApiError('NOT_FOUND', `QABox ${qaBoxId} not found`);
  const chain: QABox[] = [];
  const seen = new Set<string>();
  for (let cur: QABox | null = target; cur && !seen.has(cur.id); cur = parentOf(snapshot, cur)) {
    seen.add(cur.id);
    chain.unshift(cur);
  }
  return chain;
}

type Originals = Pick<StorageAdapter, 'getParsedPaper'>;

export async function buildQaBranchContext(storage: Originals, snapshot: WorkspaceSnapshot, qaBoxId: string): Promise<ChatMessage[]> {
  const chain = qaAncestorChain(snapshot, qaBoxId);
  const root = chain[0];
  const paperTitle = snapshot.workspace.paper?.title || snapshot.workspace.title;
  const sys: string[] = [QA_SYSTEM_PROMPT, `Paper: ${paperTitle}`];
  const add = (what: string, words: string) => words && sys.push(`${what}:\n<<<\n${words}\n>>>`);
  const { quote } = root.payload;
  const said = quote ? asWritten(snapshot.boxes, quote) : '';
  const isFramed = quote !== undefined && isOnPage(quote) && quote.region === true;
  add(quote ? 'The part of the paper it is in' : 'The reader is asking about this part of the paper', cut(await materialFor(storage, snapshot, root), said));
  if (isFramed && !said) sys.push(`The reader framed a part of page ${quote.page} that has no words in it.`);
  else if (quote) add(isFramed ? `The reader framed a part of page ${quote.page}. The words in it` : `Quoted passage${originOf(snapshot, quote)}`, cut(said));
  // a fork may start from a selection inside an ancestor's answer
  for (const { payload } of chain.slice(1)) {
    if (payload.quote && payload.quote.text !== quote?.text) add('Later the reader focused on this excerpt', cut(asWritten(snapshot.boxes, payload.quote)));
  }
  const messages: ChatMessage[] = [{ role: 'system', content: sys.join('\n\n') }];
  for (const box of chain) {
    for (const m of box.payload.messages) if (m.content.trim()) messages.push({ role: m.role, content: m.content });
  }
  return messages;
}

/** Context plus the new question as the final user turn (skipped if the box already ends with it). */
async function buildQaRequestMessages(storage: Originals, snapshot: WorkspaceSnapshot, qaBoxId: string, question: string): Promise<ChatMessage[]> {
  const messages = await buildQaBranchContext(storage, snapshot, qaBoxId);
  const last = messages.at(-1);
  if (!(last?.role === 'user' && last.content === question)) messages.push({ role: 'user', content: question });
  return messages;
}

/** Stream the strong-tier answer for a QABox question. An unknown box is refused before anything is streamed. */
export async function streamQaAnswer(
  { gateway, storage }: { gateway: ModelGatewayAdapter; storage: Originals },
  snapshot: WorkspaceSnapshot,
  params: { qaBoxId: string; question: string; signal?: AbortSignal },
): Promise<AsyncIterable<string>> {
  const messages = await buildQaRequestMessages(storage, snapshot, params.qaBoxId, params.question);
  return gateway.streamText({ tier: 'strong', messages, signal: params.signal });
}
