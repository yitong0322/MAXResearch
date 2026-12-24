// The trash of the document sidebar. Contract: src/shared/api.ts.
import type { FastifyInstance } from 'fastify';
import { routePatterns, type RestoreTrashResponse, type TrashResponse } from '../../shared/api';
import type { ServerDeps } from '../deps';
import { ApiError } from '../http';
import { trashServiceFor } from '../library/trash';

export default async function trashRoutes(app: FastifyInstance, deps: ServerDeps) {
  const trash = trashServiceFor(deps.storage);

  app.get(routePatterns.trash, async (): Promise<TrashResponse> => ({ items: await trash.list() }));

  app.post<{ Params: { itemId: string } }>(routePatterns.trashRestore, async (req): Promise<RestoreTrashResponse> => {
    const result = await trash.restore(req.params.itemId);
    if (!result) throw new ApiError('NOT_FOUND', `Nothing in the trash is ${req.params.itemId}`);
    return result;
  });

  app.delete(routePatterns.trash, async (): Promise<TrashResponse> => {
    await trash.empty();
    return { items: [] };
  });
}
