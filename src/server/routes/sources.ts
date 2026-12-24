// Sources and papers: PDF upload, identifier import, original / figure streaming, parsed summary, one-step open.
// Files live under <dataDir>/sources/<workspaceId>/<sourceId>/ (removed with the workspace).
import { createReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { OpenPaperResponse, ParsedPaperResponse, SourceCreatedResponse } from '../../shared/api';
import { apiPaths, routePatterns } from '../../shared/api';
import { newId, nowIso } from '../../shared/factories';
import { OpenPaperBodySchema, SourceIdentifierBodySchema } from '../../shared/schemas';
import type { PaperMeta, ParsedPaper, SourceDocument, Workspace } from '../../shared/types';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';
import { libraryServiceFor } from '../library/libraryService';
import { imageMime } from '../parser/paperParser';
import { safeSegment } from '../storage/sqliteStorage';

const PDF_MAGIC = Buffer.from('%PDF-');

export default async function routes(app: FastifyInstance, deps: ServerDeps) {
  const { storage } = deps;
  const library = libraryServiceFor(storage);
  const sourcesDir = resolve(deps.dataDir ?? 'data', 'sources');

  const parser = () => {
    if (!deps.parser) throw new ApiError('NOT_IMPLEMENTED', 'No paper parser is configured');
    return deps.parser;
  };
  const requireWorkspace = async (id: string): Promise<Workspace> => {
    const snapshot = await storage.getWorkspaceSnapshot(id);
    if (!snapshot) throw new ApiError('NOT_FOUND', `Workspace ${id} not found`);
    return snapshot.workspace;
  };
  const sourceDir = (workspaceId: string, sourceId: string) => join(sourcesDir, safeSegment(workspaceId), safeSegment(sourceId));
  const insideSources = (path: string) => resolve(path).startsWith(sourcesDir + sep);

  /** Persist an import: source row, parsed cache, workspace.paper (and the title while it has no paper yet). */
  async function finishImport(
    workspace: Workspace,
    source: SourceDocument,
    parsed: ParsedPaper,
    ids: { arxivId: string | null; doi: string | null },
  ): Promise<SourceCreatedResponse> {
    const paper: PaperMeta = {
      ...parsed.meta,
      arxivId: parsed.meta.arxivId ?? ids.arxivId,
      doi: parsed.meta.doi ?? ids.doi,
      title: parsed.meta.title || source.title,
    };
    source.title = paper.title || source.title;
    await storage.saveSourceDocument(source);
    await storage.saveParsedPaper(source.id, parsed);
    // The document takes the title of its first paper, unless the user named it. Read again: fetching the paper
    // took a while, and the user may have named the document in the meantime.
    const now = (await storage.getWorkspaceSnapshot(workspace.id))?.workspace ?? workspace;
    const patch: Partial<Pick<Workspace, 'title' | 'paper'>> = { paper };
    if (!now.paper && !now.titleSetByUser && paper.title) patch.title = paper.title;
    const updated = await storage.updateWorkspace(workspace.id, patch);
    return {
      source,
      workspace: updated,
      paragraphCount: parsed.paragraphs.length,
      figureCount: parsed.figures.length,
      referenceCount: parsed.references.length,
      pageCount: source.pageCount,
    };
  }

  async function importIdentifier(workspace: Workspace, input: string): Promise<SourceCreatedResponse> {
    const p = parser();
    const resolved = p.resolveIdentifier(input); // throws INVALID_IDENTIFIER before touching the disk
    const sourceId = newId('src');
    const dir = sourceDir(workspace.id, sourceId);
    await mkdir(dir, { recursive: true });
    try {
      const result = await p.importByIdentifier(input, dir);
      const source: SourceDocument = {
        id: sourceId,
        workspaceId: workspace.id,
        kind: 'arxiv',
        title: result.parsed.meta.title,
        fileName: null,
        mimeType: 'application/pdf',
        url: result.resolved.absUrl ?? resolved.absUrl,
        arxivId: result.resolved.arxivId,
        doi: result.resolved.doi,
        storagePath: result.pdfPath,
        pageCount: result.pageCount ?? result.parsed.pageCount,
        createdAt: nowIso(),
      };
      return await finishImport(workspace, source, result.parsed, { arxivId: result.resolved.arxivId, doi: result.resolved.doi });
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
  }

  async function sendFile(reply: FastifyReply, path: string, type: string) {
    if (!insideSources(path)) throw new ApiError('NOT_FOUND', 'File not found');
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new ApiError('NOT_FOUND', 'File not found');
    return reply
      .header('content-type', type)
      .header('content-length', info.size)
      .header('x-content-type-options', 'nosniff')
      // figure SVGs come from arXiv: never let them run scripts on this origin
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:")
      .header('cache-control', 'private, max-age=3600')
      .send(createReadStream(path));
  }

  // --- upload -----------------------------------------------------------------------------------

  app.post<{ Params: { id: string } }>(routePatterns.sourceUpload, async (req, reply) => {
    const workspace = await requireWorkspace(req.params.id);
    const p = parser();
    if (!req.isMultipart()) throw new ApiError('BAD_REQUEST', 'Expected multipart/form-data with a "file" field');
    const file = await req.file();
    if (!file) throw new ApiError('BAD_REQUEST', 'No file uploaded');
    const bytes = await file.toBuffer();
    if (!bytes.subarray(0, 1024).includes(PDF_MAGIC)) throw new ApiError('UNSUPPORTED_FORMAT', '只支持 PDF 文件。');
    const sourceId = newId('src');
    const dir = sourceDir(workspace.id, sourceId);
    await mkdir(dir, { recursive: true });
    const pdfPath = join(dir, 'original.pdf');
    try {
      await writeFile(pdfPath, bytes);
      const parsed = await p.parsePdf(pdfPath, dir);
      const fileName = (file.filename || 'paper.pdf').replace(/[/\\]/g, '_').slice(0, 255);
      const source: SourceDocument = {
        id: sourceId,
        workspaceId: workspace.id,
        kind: 'pdf',
        title: parsed.meta.title || fileName.replace(/\.pdf$/i, ''),
        fileName,
        mimeType: 'application/pdf',
        url: parsed.meta.url,
        arxivId: parsed.meta.arxivId,
        doi: parsed.meta.doi,
        storagePath: pdfPath,
        pageCount: parsed.pageCount,
        createdAt: nowIso(),
      };
      const res = await finishImport(workspace, source, parsed, { arxivId: null, doi: null });
      return reply.status(201).send(res);
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
  });

  // --- identifier import -------------------------------------------------------------------------

  app.post<{ Params: { id: string } }>(routePatterns.sourceIdentifier, async (req, reply) => {
    const body = parseBody(SourceIdentifierBodySchema, req.body);
    const workspace = await requireWorkspace(req.params.id);
    return reply.status(201).send(await importIdentifier(workspace, body.input));
  });

  app.post(routePatterns.openPaper, async (req, reply) => {
    const body = parseBody(OpenPaperBodySchema, req.body);
    const item = body.fromReadNextItemId ? await storage.getReadNext(body.fromReadNextItemId) : null;
    if (body.fromReadNextItemId && !item) throw new ApiError('NOT_FOUND', `Read-next item ${body.fromReadNextItemId} not found`);
    parser().resolveIdentifier(body.input); // validate before creating anything
    const workspace = await library.createDocument({ title: item?.label ?? body.input.trim(), parentFolderId: body.parentFolderId });
    let created: SourceCreatedResponse;
    try {
      created = await importIdentifier(workspace, body.input);
    } catch (error) {
      await storage.deleteWorkspace(workspace.id);
      throw error;
    }
    if (item) await storage.upsertReadNext({ ...item, openedWorkspaceId: workspace.id });
    const snapshot = await storage.getWorkspaceSnapshot(workspace.id);
    const res: OpenPaperResponse = { ...created, snapshot: snapshot! };
    return reply.status(201).send(res);
  });

  // --- reading back --------------------------------------------------------------------------------

  app.get<{ Params: { sourceId: string } }>(routePatterns.sourceRaw, async (req, reply) => {
    const source = await storage.getSourceDocument(req.params.sourceId);
    if (!source?.storagePath) throw new ApiError('NOT_FOUND', 'No original PDF stored for this source');
    return sendFile(reply, source.storagePath, 'application/pdf');
  });

  app.get<{ Params: { sourceId: string; figureId: string } }>(routePatterns.figureImage, async (req, reply) => {
    const parsed = await storage.getParsedPaper(req.params.sourceId);
    const figure = parsed?.figures.find((f) => f.id === req.params.figureId);
    if (!figure?.imagePath) throw new ApiError('NOT_FOUND', 'Figure image not found');
    return sendFile(reply, figure.imagePath, imageMime(figure.imagePath));
  });

  app.get<{ Params: { sourceId: string } }>(routePatterns.sourceParsed, async (req): Promise<ParsedPaperResponse> => {
    const parsed = await storage.getParsedPaper(req.params.sourceId);
    if (!parsed) throw new ApiError('NOT_FOUND', `Source ${req.params.sourceId} has no parsed paper`);
    return {
      meta: parsed.meta,
      references: parsed.references,
      figures: parsed.figures.map(({ imagePath, ...f }) => ({
        ...f,
        imageUrl: imagePath ? apiPaths.figureImage(req.params.sourceId, f.id) : null,
      })),
      pageCount: parsed.pageCount,
    };
  });
}
