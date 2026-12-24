// Workspaces: list / create / load / save snapshot / rename / delete. Endpoints and bodies: src/shared/api.ts.
// A workspace is a document of the sidebar: creating one also gives it its place there (library/libraryService.ts).
import type { FastifyInstance } from 'fastify';
import type {
  CreateWorkspaceResponse,
  GetWorkspaceResponse,
  ListWorkspacesResponse,
  RenameWorkspaceResponse,
  SaveSnapshotResponse,
} from '../../shared/api';
import { routePatterns } from '../../shared/api';
import { CreateWorkspaceBodySchema, RenameWorkspaceBodySchema, SaveSnapshotBodySchema } from '../../shared/schemas';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';
import { libraryServiceFor } from '../library/libraryService';
import { trashServiceFor } from '../library/trash';
import { findPagesAgain } from '../pipeline/findPagesAgain';
import { dropRepeats } from '../pipeline/repeats';

type IdParams = { Params: { id: string } };

export default async function routes(app: FastifyInstance, deps: ServerDeps) {
  const { storage } = deps;
  const library = libraryServiceFor(storage);

  app.get(routePatterns.workspaces, async (): Promise<ListWorkspacesResponse> => ({ workspaces: await storage.listWorkspaces() }));

  app.post(routePatterns.workspaces, async (req, reply) => {
    const body = parseBody(CreateWorkspaceBodySchema, req.body);
    const workspace = await library.createDocument({ title: body.title, parentFolderId: body.parentFolderId, guide: body.guide });
    const snapshot = await storage.getWorkspaceSnapshot(workspace.id);
    const res: CreateWorkspaceResponse = { workspace, snapshot: snapshot! };
    return reply.status(201).send(res);
  });

  app.get<IdParams>(routePatterns.workspace, async (req): Promise<GetWorkspaceResponse> => {
    const snapshot = await storage.getWorkspaceSnapshot(req.params.id);
    if (!snapshot) throw new ApiError('NOT_FOUND', `Workspace ${req.params.id} not found`);
    return { snapshot: await findPagesAgain(await dropRepeats(snapshot, storage), storage, deps.parser) };
  });

  app.put<IdParams>(routePatterns.snapshot, async (req): Promise<SaveSnapshotResponse> => {
    const snapshot = parseBody(SaveSnapshotBodySchema, req.body);
    if (snapshot.workspace.id !== req.params.id) throw new ApiError('BAD_REQUEST', 'Snapshot workspace id does not match the URL');
    if (!(await storage.getWorkspaceSnapshot(req.params.id))) throw new ApiError('NOT_FOUND', `Workspace ${req.params.id} not found`);
    const saved = await storage.saveWorkspaceSnapshot(snapshot);
    return { workspace: saved.workspace };
  });

  // The user renames a document in the sidebar. From then on the name is theirs: an import no longer replaces it.
  app.patch<IdParams>(routePatterns.workspace, async (req): Promise<RenameWorkspaceResponse> => {
    const body = parseBody(RenameWorkspaceBodySchema, req.body);
    return { workspace: await storage.updateWorkspace(req.params.id, { title: body.title, titleSetByUser: true }) };
  });

  app.delete<IdParams>(routePatterns.workspace, async (req, reply) => {
    await trashServiceFor(storage).deleteDocument(req.params.id);
    return reply.status(204).send();
  });
}
