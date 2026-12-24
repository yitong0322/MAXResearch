// Reading assists (W2): micro explanation, translation, sentence assist, "收词典", citation card.
// Without deps.scholar every citation is treated as offline (unverified_context_only).
import type { FastifyInstance } from 'fastify';
import {
  routePatterns,
  type CitationCardResponse,
  type CollectDictionaryResponse,
  type MicroExplainResponse,
  type SentenceAssistResponse,
  type TranslateResponse,
} from '../../shared/api';
import {
  CitationCardBodySchema,
  CollectDictionaryBodySchema,
  MicroExplainBodySchema,
  SentenceAssistBodySchema,
  TranslateBodySchema,
} from '../../shared/schemas';
import type { ServerDeps } from '../deps';
import { parseBody } from '../http';
import { createAssistService } from '../pipeline/assistService';
import { requireGateway } from './models';

type P = { Params: { id: string } };

export default async function assistRoutes(app: FastifyInstance, deps: ServerDeps) {
  const service = () => createAssistService({ storage: deps.storage, gateway: requireGateway(deps), scholar: deps.scholar });

  app.post<P>(routePatterns.microExplain, async (req): Promise<MicroExplainResponse> => {
    const body = parseBody(MicroExplainBodySchema, req.body);
    return service().microExplain(req.params.id, body);
  });

  app.post<P>(routePatterns.translate, async (req): Promise<TranslateResponse> => {
    const body = parseBody(TranslateBodySchema, req.body);
    return service().translate(req.params.id, body);
  });

  app.post<P>(routePatterns.sentenceAssist, async (req): Promise<SentenceAssistResponse> => {
    const body = parseBody(SentenceAssistBodySchema, req.body);
    return { zhAssist: await service().sentenceAssist(req.params.id, body.sentence, body.contextText) };
  });

  app.post<P>(routePatterns.collectDictionary, async (req, reply): Promise<CollectDictionaryResponse> => {
    const body = parseBody(CollectDictionaryBodySchema, req.body);
    const result = await service().collect(req.params.id, body);
    reply.status(201);
    return result;
  });

  app.post<P>(routePatterns.citationCard, async (req): Promise<CitationCardResponse> => {
    const body = parseBody(CitationCardBodySchema, req.body ?? {});
    return service().citationCard(req.params.id, body);
  });
}
