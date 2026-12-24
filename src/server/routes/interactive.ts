// InteractiveBox generate / revise (strong tier). Returns { htmlBundle } with the raw model HTML; the server does
// not save the box. The web injects the error bridge (src/shared/sandboxBridge.ts) when rendering.
import type { FastifyInstance } from 'fastify';
import { routePatterns, type InteractiveBundleResponse } from '../../shared/api';
import { InteractiveGenerateBodySchema, InteractiveReviseBodySchema } from '../../shared/schemas';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';
import { generateInteractiveBundle } from '../pipeline/interactiveService';
import { materialFor } from '../pipeline/material';
import { requireGateway } from './models';

export default async function interactiveRoutes(app: FastifyInstance, deps: ServerDeps) {
  async function demo(workspaceId: string, boxId: string) {
    const snapshot = await deps.storage.getWorkspaceSnapshot(workspaceId);
    if (!snapshot) throw new ApiError('NOT_FOUND', `Workspace ${workspaceId} not found`);
    const box = snapshot.boxes.find((b) => b.id === boxId);
    if (!box || box.type !== 'interactive') throw new ApiError('NOT_FOUND', `InteractiveBox ${boxId} not found`);
    return { box, contextText: await materialFor(deps.storage, snapshot, box) };
  }

  app.post<{ Params: { id: string } }>(routePatterns.interactiveGenerate, async (req): Promise<InteractiveBundleResponse> => {
    const body = parseBody(InteractiveGenerateBodySchema, req.body);
    const gateway = requireGateway(deps);
    const { contextText } = await demo(req.params.id, body.boxId);
    const htmlBundle = await generateInteractiveBundle(gateway, {
      topic: body.topic,
      sourceFormulaOrText: body.sourceFormulaOrText,
      contextText,
      prompt: body.prompt,
    });
    return { htmlBundle };
  });

  app.post<{ Params: { id: string } }>(routePatterns.interactiveRevise, async (req): Promise<InteractiveBundleResponse> => {
    const body = parseBody(InteractiveReviseBodySchema, req.body);
    const gateway = requireGateway(deps);
    const { box, contextText } = await demo(req.params.id, body.boxId);
    const instruction = body.instruction?.trim() || undefined;
    const runtimeError = body.runtimeError?.trim() || undefined;
    if (!instruction && !runtimeError) throw new ApiError('BAD_REQUEST', 'Provide an instruction or a runtimeError');

    const htmlBundle = await generateInteractiveBundle(gateway, {
      topic: box.payload.title || box.payload.prompt,
      sourceFormulaOrText: box.payload.sourceFormulaOrText,
      contextText,
      prompt: box.payload.prompt || box.payload.title,
      previousHtml: box.payload.htmlBundle || undefined,
      instruction,
      runtimeError,
    });
    return { htmlBundle };
  });
}
