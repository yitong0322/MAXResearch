// PaperParserAdapter (route A): arXiv HTML first (arxiv.org/html, then ar5iv), the original PDF downloaded alongside,
// local PDF parsing with two-column reflow as the fallback. `fetch` is injectable so tests never touch the network.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import type { PaperImportResult, PaperParserAdapter } from '../../shared/adapters';
import type { ParsedPaper, ResolvedPaperInput } from '../../shared/types';
import { looksLikeLatexml, parseArxivHtml } from './arxivHtml';
import { PaperParseError } from './errors';
import { resolveIdentifier, type ResolvedWithVersion } from './identifiers';
import { assignPageNumbers, PAGES_FOUND_BY } from './pages';
import { parsePdfBuffer, parsePdfFile } from './pdfPaper';

export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

export interface PaperParserOptions {
  fetch?: FetchLike;
  /** Per request; default 30 s (PDFs can be large). */
  timeoutMs?: number;
  /** Max figure images downloaded per paper. */
  maxFigures?: number;
  userAgent?: string;
}

const MAX_HTML_BYTES = 40 * 1024 * 1024;
const MAX_PDF_BYTES = 150 * 1024 * 1024;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const IMAGE_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'image/webp': '.webp',
};

/** PDF.js takes the bytes it is given: it gets a copy. */
const textOfPages = async (bytes: Uint8Array) => extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: false });

export class PaperParser implements PaperParserAdapter {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly maxFigures: number;
  private readonly userAgent: string;

  constructor(options: PaperParserOptions = {}) {
    this.fetchImpl = options.fetch ?? ((url, init) => fetch(url, init));
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxFigures = options.maxFigures ?? 60;
    this.userAgent = options.userAgent ?? 'MaxResearch/0.1 (local paper reader)';
  }

  resolveIdentifier(input: string): ResolvedPaperInput {
    const { version: _version, ...resolved } = resolveIdentifier(input);
    return resolved;
  }

  async parsePdf(filePath: string, destDir: string): Promise<ParsedPaper> {
    return parsePdfFile(filePath, { destDir });
  }

  async findPages(pdfPath: string, parsed: ParsedPaper): Promise<ParsedPaper | null> {
    if (parsed.origin !== 'arxiv_html' || (parsed.pagesFoundBy ?? 0) >= PAGES_FOUND_BY) return null;
    const found = structuredClone(parsed);
    assignPageNumbers(found, (await textOfPages(await readFile(pdfPath))).text);
    return found;
  }

  async importByIdentifier(input: string, destDir: string): Promise<PaperImportResult> {
    let resolved = resolveIdentifier(input);
    if (!resolved.arxivId && resolved.doi) resolved = await this.arxivForDoi(resolved);
    const arxivId = resolved.arxivId!;
    const idWithVersion = `${arxivId}${resolved.version ?? ''}`;
    await mkdir(destDir, { recursive: true });

    const [html, pdf] = await Promise.all([this.fetchHtml(idWithVersion), this.fetchPdf(resolved.pdfUrl!, destDir)]);

    let parsed: ParsedPaper;
    if (html) {
      const { parsed: fromHtml, figureImageUrls } = parseArxivHtml(html.text, html.url, arxivId);
      parsed = fromHtml;
      await this.downloadFigures(parsed, figureImageUrls, destDir);
      if (pdf) {
        parsed.pageCount = pdf.pageCount;
        assignPageNumbers(parsed, pdf.pageTexts);
      }
    } else if (pdf) {
      parsed = await parsePdfBuffer(pdf.bytes, { destDir });
      parsed.meta.arxivId = arxivId;
      parsed.meta.url = `https://arxiv.org/abs/${arxivId}`;
    } else {
      throw new PaperParseError('FETCH_FAILED', `无法从 arXiv 获取 ${arxivId}（网页和 PDF 都下载失败），请检查网络后重试。`);
    }
    if (resolved.doi && !parsed.meta.doi) parsed.meta.doi = resolved.doi;
    if (!parsed.meta.year && /^\d{4}\./.test(arxivId)) parsed.meta.year = 2000 + Number(arxivId.slice(0, 2));

    const { version: _v, ...plain } = resolved;
    return { resolved: plain, parsed, pdfPath: pdf?.path ?? null, pageCount: pdf?.pageCount ?? parsed.pageCount };
  }

  // -------------------------------------------------------------------------

  private async get(url: string, accept: string): Promise<Response | null> {
    try {
      const res = await this.fetchImpl(url, {
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: { 'user-agent': this.userAgent, accept },
      });
      return res.ok ? res : null;
    } catch {
      return null;
    }
  }

  private async readLimited(res: Response, limit: number): Promise<Uint8Array | null> {
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > limit) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.byteLength > limit ? null : buf;
  }

  /** arxiv.org/html first, ar5iv second; null when neither has a LaTeXML rendering. */
  private async fetchHtml(id: string): Promise<{ text: string; url: string } | null> {
    for (const url of [`https://arxiv.org/html/${id}`, `https://ar5iv.labs.arxiv.org/html/${id}`]) {
      const res = await this.get(url, 'text/html');
      if (!res) continue;
      const bytes = await this.readLimited(res, MAX_HTML_BYTES);
      if (!bytes) continue;
      const text = new TextDecoder().decode(bytes);
      if (looksLikeLatexml(text)) return { text, url: res.url || url };
    }
    return null;
  }

  private async fetchPdf(
    url: string,
    destDir: string,
  ): Promise<{ path: string; bytes: Uint8Array; pageCount: number; pageTexts: string[] } | null> {
    const res = await this.get(url, 'application/pdf');
    if (!res) return null;
    const bytes = await this.readLimited(res, MAX_PDF_BYTES);
    if (!bytes || !(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) return null;
    const path = join(destDir, 'paper.pdf');
    await writeFile(path, bytes);
    try {
      const { totalPages, text } = await textOfPages(bytes);
      return { path, bytes, pageCount: totalPages, pageTexts: text };
    } catch {
      return { path, bytes, pageCount: 0, pageTexts: [] };
    }
  }

  private async downloadFigures(parsed: ParsedPaper, urls: Map<string, string>, destDir: string) {
    const targets = parsed.figures.filter((f) => urls.has(f.id)).slice(0, this.maxFigures);
    if (!targets.length) return;
    const dir = join(destDir, 'figures');
    await mkdir(dir, { recursive: true });
    const queue = [...targets];
    const worker = async () => {
      for (let fig = queue.shift(); fig; fig = queue.shift()) {
        const url = urls.get(fig.id)!;
        const res = await this.get(url, 'image/*');
        if (!res) continue;
        const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
        const ext = IMAGE_EXT[type] ?? (/\.(png|jpe?g|gif|svg|webp)$/i.exec(new URL(url).pathname)?.[0].toLowerCase() ?? '');
        if (!ext || (type && !type.startsWith('image/'))) continue;
        const bytes = await this.readLimited(res, MAX_IMAGE_BYTES);
        if (!bytes) continue;
        const path = join(dir, `${fig.id}${ext === '.jpeg' ? '.jpg' : ext}`);
        await writeFile(path, bytes);
        fig.imagePath = path;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }

  /** DOI → arXiv id via Semantic Scholar, then the arXiv API. Throws NOT_ON_ARXIV when neither knows one. */
  private async arxivForDoi(resolved: ResolvedWithVersion): Promise<ResolvedWithVersion> {
    const doi = resolved.doi!;
    let arxivId: string | null = null;
    let reachable = false;
    const s2 = await this.get(`https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(doi)}?fields=externalIds`, 'application/json');
    if (s2) {
      reachable = true;
      try {
        const json = (await s2.json()) as { externalIds?: { ArXiv?: string } };
        arxivId = json.externalIds?.ArXiv ?? null;
      } catch {
        /* ignore */
      }
    }
    if (!arxivId) {
      const res = await this.get(`https://export.arxiv.org/api/query?search_query=${encodeURIComponent(`doi:"${doi}"`)}&max_results=1`, 'application/atom+xml');
      if (res) {
        reachable = true;
        const xml = await res.text();
        const m = /<id>\s*https?:\/\/arxiv\.org\/abs\/([^<\s]+?)(v\d+)?\s*<\/id>/.exec(xml);
        if (m) arxivId = m[1];
      }
    }
    if (!arxivId) {
      if (!reachable) throw new PaperParseError('FETCH_FAILED', `无法查询 DOI ${doi} 的 arXiv 版本（网络不可用），请稍后重试。`);
      throw new PaperParseError('NOT_ON_ARXIV', `DOI ${doi} 没有找到对应的 arXiv 版本。请下载论文 PDF 后直接上传。`);
    }
    return { ...resolveIdentifier(arxivId), doi };
  }
}

/** Extension of a stored figure image (for content-type when serving). */
export function imageMime(path: string): string {
  const ext = extname(path).toLowerCase();
  return { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp' }[ext] ?? 'application/octet-stream';
}
