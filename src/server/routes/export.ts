// Export API: offline single-file HTML and PDF, laid out like the view the reader asks for (通读 / 嵌套框 /
// 树状图 at Full, Takeaway or Topic). Contract: src/shared/api.ts.
// The server re-reads the saved snapshot, the paper dictionary and the read-next list; figure images are read only
// from inside the data directory.
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { routePatterns, type ExportPdfFallbackResponse, type ExportRequest } from '../../shared/api';
import { ExportBodySchema } from '../../shared/schemas';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';
import { buildOfflineHtml, buildPrintHtml, collectExportData, generatePdf } from '../export/exportService';

type IdParams = { Params: { id: string } };

/** ASCII fallback plus RFC 5987 UTF-8 name. */
function contentDisposition(title: string, ext: string): string {
  const base = (title || 'MAXResearch').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 80) || 'MAXResearch';
  return `attachment; filename="maxresearch-export.${ext}"; filename*=UTF-8''${encodeURIComponent(`${base}.${ext}`)}`;
}

export default async function routes(app: FastifyInstance, deps: ServerDeps) {
  const dataDir = resolve(deps.dataDir ?? 'data');

  /** Read an image that lives inside the data directory; anything else is not embedded. */
  const readAsset = async (assetPath: string): Promise<string | null> => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(assetPath) || assetPath.startsWith('//')) return null;
    const full = resolve(isAbsolute(assetPath) ? assetPath : resolve(dataDir, assetPath));
    if (!full.startsWith(dataDir + sep)) return null;
    try {
      return (await readFile(full)).toString('base64');
    } catch {
      return null;
    }
  };

  const load = async (id: string, body: unknown) => {
    const options: ExportRequest = parseBody(ExportBodySchema, body ?? {});
    const data = await collectExportData(deps.storage, id, readAsset);
    if (!data) throw new ApiError('NOT_FOUND', `Workspace ${id} not found`);
    data.localPathPrefixes = [dataDir];
    return { data, options };
  };

  app.post<IdParams>(routePatterns.exportHtml, async (req, reply) => {
    const { data, options } = await load(req.params.id, req.body);
    const html = buildOfflineHtml(data, options);
    return reply
      .header('content-type', 'text/html; charset=utf-8')
      .header('content-disposition', contentDisposition(data.snapshot.workspace.title, 'html'))
      .header('cache-control', 'no-store')
      .send(html);
  });

  app.post<IdParams>(routePatterns.exportPdf, async (req, reply) => {
    const { data, options } = await load(req.params.id, req.body);
    const html = buildPrintHtml(data, options);
    const result = await generatePdf(html);
    if (result.pdfBuffer) {
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', contentDisposition(data.snapshot.workspace.title, 'pdf'))
        .header('cache-control', 'no-store')
        .send(result.pdfBuffer);
    }
    const res: ExportPdfFallbackResponse = { printHtmlFallback: result.printHtmlFallback ?? html };
    return res;
  });
}
