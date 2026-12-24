// POST /api/workspaces/:id/qa/stream — SSE of TextStreamEvent: delta* then done{text}, or a single error.
// The new question comes only in body.question; the server does not save the QABox (the web stores Q and A).
import type { FastifyInstance } from 'fastify';
import { routePatterns } from '../../shared/api';
import { QaStreamBodySchema } from '../../shared/schemas';
import type { TextStreamEvent } from '../../shared/types';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody, startSse } from '../http';
import { toModelError } from '../pipeline/llm';
import { streamQaAnswer } from '../pipeline/qaService';
import { errorEvent } from './ai';
import { requireGateway } from './models';

export default async function qaRoutes(app: FastifyInstance, deps: ServerDeps) {
  app.post<{ Params: { id: string } }>(routePatterns.qaStream, async (req, reply) => {
    const body = parseBody(QaStreamBodySchema, req.body);
    const gateway = requireGateway(deps);
    const snapshot = await deps.storage.getWorkspaceSnapshot(req.params.id);
    if (!snapshot) throw new ApiError('NOT_FOUND', `Workspace ${req.params.id} not found`);
    const controller = new AbortController();
    const stream = await streamQaAnswer({ gateway, storage: deps.storage }, snapshot, { ...body, signal: controller.signal });
    const out = startSse<TextStreamEvent>(reply);
    out.signal.addEventListener('abort', () => controller.abort(), { once: true });
    let text = '';
    try {
      for await (const delta of stream) {
        if (out.signal.aborted) break;
        text += delta;
        out.send({ type: 'delta', text: delta });
      }
      if (!out.signal.aborted) out.send({ type: 'done', text });
    } catch (err) {
      if (!out.signal.aborted) out.send(errorEvent(toModelError(err)));
    } finally {
      out.end();
    }
  });
}
