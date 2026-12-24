// Backups, in the settings. Contract: src/shared/api.ts.
import type { FastifyInstance } from 'fastify';
import { routePatterns, type BackupsResponse, type CreateBackupResponse, type RestoreBackupResponse } from '../../shared/api';
import type { ServerDeps } from '../deps';
import { ApiError } from '../http';

export default async function backupsRoutes(app: FastifyInstance, deps: ServerDeps) {
  const service = () => {
    if (!deps.backups) throw new ApiError('NOT_IMPLEMENTED', 'Backups are not set up for this server');
    return deps.backups;
  };

  app.get(routePatterns.backups, async (): Promise<BackupsResponse> => service().list());

  app.post(routePatterns.backups, async (_req, reply) => {
    const res: CreateBackupResponse = { backup: await service().backUp('manual') };
    return reply.status(201).send(res);
  });

  app.post<{ Params: { backupId: string } }>(routePatterns.backupRestore, async (req): Promise<RestoreBackupResponse> => {
    const backups = service();
    // this request is one of them
    if (backups.writing > 1) throw new ApiError('BUSY', 'Something that changes the data is under way: an import or an answer');
    return backups.restore(req.params.backupId);
  });
}
