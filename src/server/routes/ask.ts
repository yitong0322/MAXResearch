// POST /api/ask/stream — 问 AI: SSE of AskStreamEvent: picking (only where the papers are too long to give all of them),
// excerpts, delta* then done{text}; or a single error. A request that cannot start is refused before the stream (400, 404,
// 412). The server keeps nothing; the web keeps the question and its answer with the paper.
// POST /api/chat/stream — the chat on the right: first model{provider, model, fellBack} (which answers it); for a
// question asking (told apart as one: its pages are looked for next), then the same as a question; for a message that
// asks to change the canvas, or makes cards of replies (`summarize`),
// editing, edit{reply, ops, refused}, done (pipeline/chatService.ts). Files sent with it go to the model with it.
// The fast model tells the two apart; what answers or changes is the chat's own model (ModelSettings.chat).
import type { FastifyInstance } from 'fastify';
import type { ModelGatewayAdapter } from '../../shared/adapters';
import type { AskStreamEvent, ChatStreamEvent } from '../../shared/ask';
import { AskStreamBodySchema, ChatStreamBodySchema } from '../../shared/askSchemas';
import { routePatterns } from '../../shared/api';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody, startSse, type SseStream } from '../http';
import { JsonExtractionError } from '../../shared/schemas';
import type { GenerateTextRequest } from '../../shared/types';
import { ASK_LIMITS, askMaterial, excerptsFor, streamAskAnswer, type AskInput, type AskMaterial, type Sent } from '../pipeline/askService';
import { kindOf, planEdits } from '../pipeline/chatService';
import { toModelError } from '../pipeline/llm';
import { DEFAULT_MEMORY_CHARS, fitMemory, MEMORY_CHARS } from '../pipeline/memory';
import { errorEvent } from './ai';
import { sentFiles } from './chatFiles';
import { requireGateway } from './models';

/** The gateway as the chat uses it: what the strong tier would answer goes the chat's own way. */
export function chatGateway(gateway: ModelGatewayAdapter): ModelGatewayAdapter {
  const routed = (req: GenerateTextRequest): GenerateTextRequest => (req.tier === 'strong' ? { ...req, route: 'chat' } : req);
  return Object.assign(Object.create(gateway) as ModelGatewayAdapter, {
    generateText: (req: GenerateTextRequest) => gateway.generateText(routed(req)),
    streamText: (req: GenerateTextRequest) => gateway.streamText(routed(req)),
  });
}

/** The answer of a question, from its material, as events on `out`. */
async function answer(out: SseStream<AskStreamEvent>, gateway: ModelGatewayAdapter, material: AskMaterial, ask: AskInput, signal: AbortSignal): Promise<void> {
  let text = '';
  const excerpts = await excerptsFor({ gateway }, material, ask, () => out.send({ type: 'picking' }), ASK_LIMITS, signal);
  if (out.signal.aborted) return;
  out.send({ type: 'excerpts', excerpts });
  for await (const delta of await streamAskAnswer({ gateway }, excerpts, material, ask, signal)) {
    if (out.signal.aborted) break;
    text += delta;
    out.send({ type: 'delta', text: delta });
  }
  if (!out.signal.aborted) out.send({ type: 'done', text });
}

/** Ends the stream however it went; an error as its last event. */
async function streaming<E>(out: SseStream<E | AskStreamEvent>, run: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const controller = new AbortController();
  out.signal.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    await run(controller.signal);
  } catch (err) {
    if (!out.signal.aborted) out.send(errorEvent(toModelError(err)));
  } finally {
    out.end();
  }
}

export default async function askRoutes(app: FastifyInstance, deps: ServerDeps) {
  app.post(routePatterns.askStream, async (req, reply) => {
    const body = parseBody(AskStreamBodySchema, req.body);
    const gateway = requireGateway(deps);
    const material = await askMaterial(deps.storage, body.scope);
    const out = startSse<AskStreamEvent>(reply);
    await streaming(out, (signal) => answer(out, gateway, material, body, signal));
  });

  app.post(routePatterns.chatStream, async (req, reply) => {
    const body = parseBody(ChatStreamBodySchema, req.body);
    const base = requireGateway(deps);
    const gateway = chatGateway(base);
    // the paper and the files are read before the stream starts, so that one that is not there is a 404 as for a question
    const material = await askMaterial(deps.storage, body.scope);
    const sent: Sent | undefined = body.attachments ? await sentFiles(deps.dataDir ?? 'data', body.attachments.workspaceId, body.attachments.ids) : undefined;
    const out = startSse<ChatStreamEvent>(reply);
    await streaming(out, async (signal) => {
      let memory = DEFAULT_MEMORY_CHARS;
      if (base.chatRoute) {
        const now = await base.chatRoute();
        req.log.info({ provider: now.provider, model: now.model, fellBack: now.fellBack }, 'chat model');
        out.send({ type: 'model', provider: now.provider, model: now.model, fellBack: now.fellBack });
        memory = MEMORY_CHARS[now.provider] ?? DEFAULT_MEMORY_CHARS;
      }
      // the conversation so far, as much of it as the model that answers is given
      const before = fitMemory(body.before ?? [], memory);
      // telling a question from a change needs only the last few messages
      const kind = body.summarize ? 'edit' : await kindOf(gateway, body.question, before.slice(-3), signal, sent);
      if (out.signal.aborted) return;
      if (kind === 'ask') {
        out.send({ type: 'asking' });
        return answer(out as SseStream<AskStreamEvent>, gateway, material, { question: body.question, before, sent }, signal);
      }
      out.send({ type: 'editing' });
      const plan = await planEdits(gateway, { message: body.question, canvas: body.canvas, before, sent, summarize: body.summarize }, signal).catch((err: unknown) => {
        // what the model wrote could not be read as changes: said so the user can act on it, not in the parser's words
        if (err instanceof JsonExtractionError) throw new ApiError('MODEL_ERROR', 'AI 这次没有给出能执行的改动，可以重试。');
        throw err;
      });
      if (out.signal.aborted) return;
      out.send({ type: 'edit', ...plan });
      out.send({ type: 'done', text: plan.reply });
    });
  });
}
