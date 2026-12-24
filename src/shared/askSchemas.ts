// Runtime checks for 问 AI: what is asked of the server, and the records kept with a paper (zod drops what it does
// not name, so every field of them is here).
import { z, type ZodType } from 'zod';
import { ATTACH_LIMITS, MAX_MEMORY_TURNS, type AskAnswer, type AskEdit, type AskExcerpt, type AskRecord, type AskScope, type ChatAttachment } from './ask';
import type { ProviderId } from './types';
import { MAX_SUMMARY_CARDS } from './summaryAsk';
import { CanvasBriefSchema, EDIT_OP_NAMES, REFUSAL_WHYS } from './edits';
import { RELATION_TYPES } from './types';

export const AskScopeSchema: ZodType<AskScope> = z.object({
  documentIds: z.array(z.string().min(1)).min(1).max(100),
  sectionId: z.string().nullable(),
});

export const AskExcerptSchema: ZodType<AskExcerpt> = z.object({
  documentId: z.string(),
  sourceId: z.string().nullable(),
  page: z.number().int().nullable(),
  cardId: z.string().optional(),
  text: z.string(),
});

export const AskAnswerSchema: ZodType<AskAnswer> = z.object({
  excerpts: z.array(AskExcerptSchema),
  said: z.array(z.object({ text: z.string(), from: z.array(z.number().int().nonnegative()) })),
  outside: z.array(z.string()),
});

export const AskEditSchema: ZodType<AskEdit> = z.object({
  reply: z.string(),
  changes: z.array(
    z.object({
      op: z.enum(EDIT_OP_NAMES),
      id: z.string(),
      target: z.enum(['box', 'section', 'link', 'none']),
      title: z.string(),
      was: z.string().optional(),
      to: z.string().optional(),
      kind: z.enum(RELATION_TYPES).optional(),
      count: z.number().int().optional(),
    }),
  ),
  refused: z.array(z.object({ index: z.number().int(), op: z.string(), why: z.enum(REFUSAL_WHYS), id: z.string().optional() })),
  undone: z.literal(true).optional(),
  from: z.array(z.string()).optional(),
});

export const ChatAttachmentSchema: ZodType<ChatAttachment> = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['image', 'document']),
  mime: z.string(),
  size: z.number().int().nonnegative(),
});

export const AskRecordSchema: ZodType<AskRecord> = z.object({
  id: z.string(),
  question: z.string(),
  scope: AskScopeSchema,
  answer: AskAnswerSchema,
  createdAt: z.string(),
  pinnedId: z.string().optional(),
  edit: AskEditSchema.optional(),
  attachments: z.array(ChatAttachmentSchema).optional(),
  // any name: a record of an account a later version may drop still loads
  by: z.object({ provider: z.custom<ProviderId>((v) => typeof v === 'string'), model: z.string() }).optional(),
  thread: z.string().optional(),
  threadTitle: z.string().max(200).optional(),
});

export const AskStreamBodySchema = z.object({
  question: z.string().trim().min(1).max(4000),
  scope: AskScopeSchema,
  /** The questions just before, for one that goes on from them. */
  before: z.array(z.object({ question: z.string().max(4000), answer: z.string().max(20_000) })).max(4).optional(),
});

/** A message of the chat (POST /api/chat/stream): a question, or something to change on the canvas, which the model
 * tells apart. `canvas`: the paper that is open, as the model is shown it. */
export const ChatStreamBodySchema = z.object({
  question: z.string().trim().min(1).max(4000),
  scope: AskScopeSchema,
  /** The earlier turns of this conversation, oldest first; the server keeps as many as the model is given. */
  before: z.array(z.object({ question: z.string().max(4000), answer: z.string().max(20_000) })).max(MAX_MEMORY_TURNS).optional(),
  canvas: CanvasBriefSchema,
  /** Files sent with it (POST /api/workspaces/:id/chat-files), kept with the lecture or course the chat is in. */
  attachments: z.object({ workspaceId: z.string().min(1), ids: z.array(z.string().regex(/^[\w-]+$/)).min(1).max(ATTACH_LIMITS.files) }).optional(),
  /** Make cards of these replies (总结成卡片): no telling apart, it is a change of the canvas. `n`: its number in the chat;
   * `in`: the section the cards go in (the one in sight), null for the top level; `after`: the card in sight. */
  summarize: z
    .object({
      replies: z.array(z.object({ n: z.number().int().positive(), question: z.string().max(4000), answer: z.string().max(20_000) })).min(1).max(100),
      count: z.union([z.number().int().min(1).max(MAX_SUMMARY_CARDS), z.literal('some')]),
      in: z.string().nullable(),
      /** Beside this card (the one in sight) rather than at the end of `in`. */
      after: z.string().optional(),
    })
    .optional(),
});
