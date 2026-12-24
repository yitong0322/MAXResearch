// While a backup is being restored nothing may change the data, and a restore never waits on a request that changes
// it: it is refused while one is under way (an import, a model's answer, a save) — see routes/backups.ts.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { toErrorBody } from '../http';
import type { BackupService } from './backupService';

const changesData = (req: FastifyRequest) => !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.url.startsWith('/api/');

export function guardRestore(app: FastifyInstance, backups: BackupService): void {
  app.addHook('onRequest', async (req, reply) => {
    if (!changesData(req)) return;
    if (backups.restoring) return reply.status(503).send(toErrorBody('RESTORING', 'A backup is being restored'));
    backups.writing++;
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      backups.writing--;
    };
    reply.raw.once('finish', end);
    reply.raw.once('close', end);
  });
}
