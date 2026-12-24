// Programmable fakes for the parser and scholar adapters. Never touch the network.
import type {
  PaperImportResult,
  PaperParserAdapter,
  ScholarMetadataAdapter,
  ScholarQuery,
} from '../../src/shared/adapters';
import { unverifiedPaper } from '../../src/shared/factories';
import { paperKey } from '../../src/shared/text';
import type { PaperMeta, ParsedPaper, ResolvedPaperInput, VerifiedPaper } from '../../src/shared/types';
import { makeSampleParsedPaper } from './sampleSnapshot';

/** Returns the sample paper for any identifier / PDF unless told otherwise. */
export class FakePaperParser implements PaperParserAdapter {
  parsed: ParsedPaper = makeSampleParsedPaper();
  /** Thrown by the next import / parse when set (e.g. Object.assign(new Error(), { code: 'EMPTY_OR_SCANNED_PDF' })). */
  failWith: Error | null = null;
  readonly calls: Array<{ method: string; arg: string }> = [];

  resolveIdentifier(input: string): ResolvedPaperInput {
    const m = /(\d{4}\.\d{4,5})/.exec(input);
    if (!m) throw Object.assign(new Error(`Not an arXiv id or DOI: ${input}`), { code: 'INVALID_IDENTIFIER' });
    return { arxivId: m[1], doi: null, absUrl: `https://arxiv.org/abs/${m[1]}`, pdfUrl: `https://arxiv.org/pdf/${m[1]}` };
  }

  async importByIdentifier(input: string, _destDir: string): Promise<PaperImportResult> {
    this.calls.push({ method: 'importByIdentifier', arg: input });
    if (this.failWith) throw this.failWith;
    return { resolved: this.resolveIdentifier(input), parsed: structuredClone(this.parsed), pdfPath: null, pageCount: this.parsed.pageCount };
  }

  async parsePdf(filePath: string, _destDir: string): Promise<ParsedPaper> {
    this.calls.push({ method: 'parsePdf', arg: filePath });
    if (this.failWith) throw this.failWith;
    return { ...structuredClone(this.parsed), origin: 'pdf' };
  }
}

/**
 * Verifies papers whose paperKey() was registered with `known(...)`; everything else comes back unverified
 * (the offline behaviour the UI must handle).
 */
export class FakeScholar implements ScholarMetadataAdapter {
  private records = new Map<string, VerifiedPaper>();
  readonly queries: ScholarQuery[] = [];

  known(meta: PaperMeta, extra: Partial<VerifiedPaper> = {}): this {
    this.records.set(paperKey(meta), {
      meta,
      verificationStatus: 'verified',
      retracted: false,
      correctionNotice: null,
      matchedBy: 'semantic_scholar',
      citationCount: 100,
      fetchedAt: '2026-12-18T00:00:00.000Z',
      ...extra,
    });
    return this;
  }

  async verify(query: ScholarQuery, fallback: PaperMeta): Promise<VerifiedPaper> {
    this.queries.push(query);
    const key = paperKey({ arxivId: query.arxivId ?? fallback.arxivId, doi: query.doi ?? fallback.doi, title: query.title ?? fallback.title });
    return structuredClone(this.records.get(key) ?? unverifiedPaper(fallback));
  }

  async verifyMany(items: Array<{ query: ScholarQuery; fallback: PaperMeta }>): Promise<VerifiedPaper[]> {
    return Promise.all(items.map((i) => this.verify(i.query, i.fallback)));
  }
}
