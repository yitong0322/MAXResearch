// The document sidebar's tree of folders and documents. Contract: src/shared/api.ts.
import type { FastifyInstance } from 'fastify';
import { routePatterns, type DeleteFolderResponse, type LibraryResponse } from '../../shared/api';
import { SaveLibraryBodySchema } from '../../shared/schemas';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';
import { libraryServiceFor } from '../library/libraryService';
import { trashServiceFor } from '../library/trash';

export default async function libraryRoutes(app: FastifyInstance, deps: ServerDeps) {
  const library = libraryServiceFor(deps.storage);

  app.get(routePatterns.library, async (): Promise<LibraryResponse> => ({ library: await library.getLibrary() }));

  app.put(routePatterns.library, async (req): Promise<LibraryResponse> => {
    const body = parseBody(SaveLibraryBodySchema, req.body);
    return { library: await library.saveLayout(body.layout) };
  });

  app.delete<{ Params: { folderId: string } }>(routePatterns.libraryFolder, async (req): Promise<DeleteFolderResponse> => {
    const result = await trashServiceFor(deps.storage).deleteFolder(req.params.folderId);
    if (!result) throw new ApiError('NOT_FOUND', `Folder ${req.params.folderId} not found`);
    return result;
  });
}
