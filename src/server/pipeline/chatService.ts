// The chat on the right: one line for
// questions about the paper and for changes of the canvas. The fast model tells the two apart (a question where it cannot
// tell); a question goes the way of 问 AI (askService); for a change the strong model is shown the brief of the paper and
// answers with a reply and edit operations (shared/edits.ts), which are checked against that brief before they go to the
// web.
import { z } from 'zod';
import type { ModelGatewayAdapter } from '../../shared/adapters';
import { briefText, checkOps, EDIT_LIMIT, type CanvasBrief, type EditOp, type Refusal } from '../../shared/edits';
import { extractAndValidateJson } from '../../shared/schemas';
import { MAX_SUMMARY_CARDS } from '../../shared/summaryAsk';
import type { ChatMessage } from '../../shared/types';
import type { Earlier, Sent } from './askService';

export const CLASSIFY_SYSTEM_PROMPT = [
  'A researcher writes to an assistant beside a canvas of cards made from the paper they are reading.',
  'Decide what the message is: "edit" when it asks to change the canvas (add, write, rename, move, merge, link, unlink or',
  'delete cards, sections, notes or links), "ask" for anything else (a question, asking to explain, to compare, to',
  'summarise in the chat).',
  'Output ONLY one JSON object: {"kind": "edit"} or {"kind": "ask"}.',
].join('\n');

const KindSchema = z.object({ kind: z.enum(['edit', 'ask']) });

/** Whether a message asks to change the canvas; a question where that cannot be told. */
export async function kindOf(gateway: ModelGatewayAdapter, message: string, before: Earlier[] = [], signal?: AbortSignal, sent?: Sent): Promise<'edit' | 'ask'> {
  const earlier = before.map((b) => `Earlier message: ${b.question}`);
  const files = sent?.note ? [sent.note] : [];
  try {
    const { text } = await gateway.generateText({ tier: 'fast', system: CLASSIFY_SYSTEM_PROMPT, messages: [{ role: 'user', content: [...earlier, ...files, `Message: ${message}`].join('\n') }], jsonMode: true, signal });
    return extractAndValidateJson(text, KindSchema).kind;
  } catch {
    return 'ask';
  }
}

export const EDIT_SYSTEM_PROMPT = [
  "You change a researcher's canvas of cards about a paper as they ask. You are shown the paper's argument as an outline",
  'with ids in brackets: S a stage of the argument or a section in it (they hold cards and sections), C a card (its title,',
  'one sentence, its key points), N a note, B another block (a figure or table, a cited paper, a question, an interactive',
  'demo), then the links, and what is picked. "This card", "these" mean what is picked; selected words are what the user',
  'marked.',
  'Output ONLY one JSON object: {"reply": "...", "ops": [...]}. "reply" says in one to three short sentences what you did,',
  'or why you could not. "ops" is a list of these operations, done in order:',
  '{"op":"add_section","ref":"s1","title":"...","in":STAGE_OR_SECTION_ID,"after":ID_OR_OMIT}',
  '{"op":"add_card","ref":"c1","title":"...","takeaway":"one sentence","points":["..."],"in":STAGE_OR_SECTION_ID_OR_null,"after":ID_OR_OMIT}',
  '{"op":"add_note","ref":"n1","text":"markdown","on":CARD_OR_BLOCK_ID}',
  '{"op":"write_card","id":CARD_ID,"title":"...","takeaway":"...","points":["..."]} (give only what changes)',
  '{"op":"write_note","id":NOTE_ID,"text":"markdown"}',
  '{"op":"rename","id":STAGE_SECTION_OR_CARD_ID,"title":"..."}',
  '{"op":"move","id":SECTION_OR_CARD_ID,"in":STAGE_OR_SECTION_ID,"after":ID_OR_OMIT}',
  '{"op":"delete","id":SECTION_CARD_NOTE_OR_BLOCK_ID} (a section goes with everything in it)',
  '{"op":"link","from":CARD_OR_BLOCK_ID,"to":CARD_OR_BLOCK_ID,"kind":"supports_claim|ablation_proof|unverified_assumption|custom","label":"only for custom"}',
  '{"op":"unlink","id":LINK_ID}',
  '{"op":"merge","ids":[CARD_ID,...],"title":"...","takeaway":"...","points":["..."]} (into the first; their words, notes and links come along)',
  'Use only ids from the outline, or the "ref" of a thing you add earlier in the same list.',
  'The five stages stay: add to them or rename them, never move or delete them, and put nothing beside them ("in": null',
  'only for a card that belongs to no stage).',
  `At most ${EDIT_LIMIT} operations. Change only what was asked. Write titles, sentences and points as the cards do: in`,
  'Chinese, with technical terms in English.',
  'Never invent what the paper says or what it cites: new text comes from the cards and words you are shown, or is clearly',
  "the user's request (a summary, a question to think about).",
  "For anything else (colours, the original file, interactive demos, the paper's own name, importing), do nothing:",
  '"ops": [] and say in "reply" that the chat cannot do it.',
].join('\n');

/** What the model is told when it makes cards of replies of the chat (总结成卡片). */
export const SUMMARY_RULES = [
  'This time the user asks you to make cards of replies of this chat, shown below as "Reply n".',
  'Use only "add_card" operations: each card a title, one sentence ("takeaway"), and at most 3 short key points, in the',
  'words of the replies (keep their page marks such as P.3 in the points where they say where something is from).',
  'Several replies on one subject make one card; replies on different subjects make different cards. Put the cards where',
  'it says below. In "reply" say in one sentence what cards you made.',
].join('\n');

/** Replies to make cards of: their number in the chat, how many cards, and where they go. */
export interface Summarize {
  replies: Array<{ n: number; question: string; answer: string }>;
  count: number | 'some';
  in: string | null;
  after?: string;
}

const PlanSchema = z.object({ reply: z.string(), ops: z.array(z.unknown()) });

export interface EditPlan {
  reply: string;
  ops: EditOp[];
  refused: Refusal[];
}

/** What the strong model would change for `message`, checked against the canvas it was shown. Throws when its answer
 * cannot be read. */
export async function planEdits(
  gateway: ModelGatewayAdapter,
  { message, canvas, before = [], sent, summarize }: { message: string; canvas: CanvasBrief; before?: Earlier[]; sent?: Sent; summarize?: Summarize },
  signal?: AbortSignal,
): Promise<EditPlan> {
  const earlier = summarize ? [] : before.flatMap((b) => [`User: ${b.question}`, `You: ${b.answer}`]);
  const files = sent?.text ? ['', 'Files the user sent:', sent.text] : sent?.images.length ? ['', 'The user sent pictures (attached).'] : [];
  const replies = summarize
    ? [
        '',
        'Replies to make cards of:',
        ...summarize.replies.flatMap((r) => [`Reply ${r.n}`, `User asked: ${r.question}`, `Reply: ${r.answer}`, '']),
        summarize.count === 'some' ? `Make 1 to ${MAX_SUMMARY_CARDS} cards, as many as the replies have subjects.` : `Make exactly ${summarize.count} card${summarize.count === 1 ? '' : 's'}.`,
        summarize.after
          ? `Put the first card with "after": ${JSON.stringify(summarize.after)}, each next one with "after" the ref of the one made before it.`
          : `Put them in "in": ${JSON.stringify(summarize.in)}.`,
      ]
    : [];
  const content = [briefText(canvas), ...(earlier.length ? ['', 'Earlier in this conversation:', ...earlier] : []), ...replies, ...files, '', `User: ${message}`].join('\n');
  const system = summarize ? `${EDIT_SYSTEM_PROMPT}\n${SUMMARY_RULES}` : EDIT_SYSTEM_PROMPT;
  const messages: ChatMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content },
  ];
  const { text } = await gateway.generateText({ tier: 'strong', messages, jsonMode: true, signal, ...(sent?.images.length ? { images: sent.images } : {}) });
  const plan = extractAndValidateJson(text, PlanSchema);
  return { reply: plan.reply.trim(), ...checkOps(plan.ops, canvas) };
}
