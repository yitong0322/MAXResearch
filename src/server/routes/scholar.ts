// Scholar lookup. Never 404: unmatched / offline results come back unverified.
import type { FastifyInstance } from 'fastify';
import type { ScholarLookupResponse } from '../../shared/api';
import { routePatterns } from '../../shared/api';
import { emptyPaperMeta, unverifiedPaper } from '../../shared/factories';
import { ScholarLookupBodySchema } from '../../shared/schemas';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';

export default async function routes(app: FastifyInstance, deps: ServerDeps) {
  app.post(routePatterns.scholarLookup, async (req): Promise<ScholarLookupResponse> => {
    const body = parseBody(ScholarLookupBodySchema, req.body);
    if (!body.doi && !body.arxivId && !body.title) throw new ApiError('BAD_REQUEST', 'Give at least one of doi, arxivId or title');
    const fallback = {
      ...emptyPaperMeta(body.title ?? ''),
      authors: body.authors ?? [],
      year: body.year ?? null,
      doi: body.doi ?? null,
      arxivId: body.arxivId ?? null,
    };
    const paper = deps.scholar ? await deps.scholar.verify(body, fallback) : unverifiedPaper(fallback);
    return { paper };
  });
}
