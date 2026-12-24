// Read-next queue. Endpoints and bodies: src/shared/api.ts.
import type { FastifyInstance } from 'fastify';
import type { ReadNextItemResponse, ReadNextListResponse } from '../../shared/api';
import { routePatterns } from '../../shared/api';
import { createReadNextItem, nowIso } from '../../shared/factories';
import { ReadNextCreateBodySchema, ReadNextUpdateBodySchema } from '../../shared/schemas';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';

export default async function routes(app: FastifyInstance, deps: ServerDeps) {
  const { storage } = deps;
  const requireWorkspace = async (id: string) => {
    if (!(await storage.getWorkspaceSnapshot(id))) throw new ApiError('NOT_FOUND', `Workspace ${id} not found`);
  };

  app.get<{ Params: { id: string } }>(routePatterns.readNextList, async (req): Promise<ReadNextListResponse> => {
    await requireWorkspace(req.params.id);
    return { items: await storage.listReadNext(req.params.id) };
  });

  app.get(routePatterns.readNextAll, async (): Promise<ReadNextListResponse> => ({ items: await storage.listReadNext() }));

  app.post<{ Params: { id: string } }>(routePatterns.readNextList, async (req, reply) => {
    const body = parseBody(ReadNextCreateBodySchema, req.body);
    await requireWorkspace(req.params.id);
    const item = await storage.upsertReadNext(
      createReadNextItem({
        workspaceId: req.params.id,
        kind: body.kind,
        label: body.label,
        reason: body.reason ?? null,
        referenceIndex: body.kind === 'paper' ? (body.referenceIndex ?? null) : null,
        paper: body.kind === 'paper' ? (body.paper ?? null) : null,
        conceptText: body.kind === 'concept' ? (body.conceptText ?? body.label) : null,
        anchor: body.anchor ?? null,
      }),
    );
    const res: ReadNextItemResponse = { item };
    return reply.status(201).send(res);
  });

  app.patch<{ Params: { itemId: string } }>(routePatterns.readNextItem, async (req): Promise<ReadNextItemResponse> => {
    const body = parseBody(ReadNextUpdateBodySchema, req.body);
    const item = await storage.getReadNext(req.params.itemId);
    if (!item) throw new ApiError('NOT_FOUND', `Read-next item ${req.params.itemId} not found`);
    const next = { ...item };
    if (body.reason !== undefined) next.reason = body.reason;
    if (body.openedWorkspaceId !== undefined) next.openedWorkspaceId = body.openedWorkspaceId;
    if (body.status !== undefined && body.status !== item.status) {
      next.status = body.status;
      next.doneAt = body.status === 'done' ? nowIso() : null;
    }
    return { item: await storage.upsertReadNext(next) };
  });

  app.delete<{ Params: { itemId: string } }>(routePatterns.readNextItem, async (req, reply) => {
    await storage.deleteReadNext(req.params.itemId);
    return reply.status(204).send();
  });
}
