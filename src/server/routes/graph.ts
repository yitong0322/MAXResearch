// Relation graph: global graph and one paper's local neighbourhood.
import type { FastifyInstance } from 'fastify';
import type { GraphResponse } from '../../shared/api';
import { routePatterns } from '../../shared/api';
import type { ServerDeps } from '../deps';
import { buildGraph, loadGraphInput, localGraph } from '../graph';
import { ApiError } from '../http';

export default async function routes(app: FastifyInstance, deps: ServerDeps) {
  app.get<{ Querystring: { includeConcepts?: string } }>(routePatterns.globalGraph, async (req): Promise<GraphResponse> => {
    const includeConcepts = req.query.includeConcepts !== 'false' && req.query.includeConcepts !== '0';
    return { graph: buildGraph(await loadGraphInput(deps.storage), { includeConcepts }) };
  });

  app.get<{ Params: { id: string }; Querystring: { depth?: string } }>(routePatterns.localGraph, async (req): Promise<GraphResponse> => {
    if (!(await deps.storage.getWorkspaceSnapshot(req.params.id))) throw new ApiError('NOT_FOUND', `Workspace ${req.params.id} not found`);
    const depth = req.query.depth === '2' ? 2 : 1;
    if (req.query.depth !== undefined && req.query.depth !== '1' && req.query.depth !== '2') throw new ApiError('BAD_REQUEST', 'depth must be 1 or 2');
    return { graph: localGraph(buildGraph(await loadGraphInput(deps.storage)), req.params.id, depth) };
  });
}
