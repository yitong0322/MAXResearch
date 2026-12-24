// ScholarMetadataAdapter: Semantic Scholar Graph API → Crossref → arXiv API, with the StorageAdapter cache.
// Exact lookups by DOI / arXiv id; title lookups only accept a candidate whose normalised title is near-identical.
// Never throws: offline or no match → unverifiedPaper(fallback). Network failures are not cached (a later call
// retries); a real "not found" is cached for MISS_TTL_MS.
import type { ScholarMetadataAdapter, ScholarQuery, StorageAdapter } from '../../shared/adapters';
import { nowIso, unverifiedPaper } from '../../shared/factories';
import { normalizeArxivId, normalizeDoi, normalizeTitle, paperKey } from '../../shared/text';
import type { PaperMeta, ScholarSourceId, VerifiedPaper } from '../../shared/types';

export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

export interface ScholarServiceOptions {
  storage?: StorageAdapter;
  fetch?: FetchLike;
  timeoutMs?: number;
  /** Minimum gap between two requests to the same host (S2 public API ≈ 1 req/s, arXiv asks for 3 s). */
  minIntervalMs?: Partial<Record<ScholarSourceId, number>>;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Optional Semantic Scholar API key (x-api-key header). */
  semanticScholarApiKey?: string;
  userAgent?: string;
}

/** Misses are retried after this long (a paper may appear in a database later). */
export const MISS_TTL_MS = 7 * 24 * 3600 * 1000;
/** Minimum title similarity (Dice over word sets) for a title-only match. */
export const TITLE_MATCH_THRESHOLD = 0.9;

const S2_FIELDS = 'title,authors,year,venue,externalIds,abstract,citationCount,url,publicationVenue';

type Found = { meta: PaperMeta; source: ScholarSourceId; citationCount: number | null; retracted: boolean; correctionNotice: string | null };
/** 'miss' = the source answered and has nothing; 'offline' = it could not be reached. */
type Attempt = Found | 'miss' | 'offline';

class NetworkError extends Error {}

export function titleSimilarity(a: string, b: string): number {
  const ta = new Set(normalizeTitle(a).split(' ').filter(Boolean));
  const tb = new Set(normalizeTitle(b).split(' ').filter(Boolean));
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common++;
  return (2 * common) / (ta.size + tb.size);
}

function cacheKey(query: ScholarQuery, fallback: PaperMeta): string {
  return paperKey({
    arxivId: query.arxivId ?? fallback.arxivId,
    doi: query.doi ?? fallback.doi,
    title: query.title ?? fallback.title,
  });
}

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

const stripTags = (s: string) => decodeXml(s.replace(/<[^>]+>/g, ' '));

/** arXiv's search index drops these words, and an AND query that names one of them matches nothing at all. */
const ARXIV_STOP_WORDS = new Set(
  'a an and are as at be but by for if in into is it no not of on or such that the their then there these they this to was will with'.split(' '),
);

/** Family name of an author as reference lists write them ("Sepp Hochreiter", "S. Hochreiter", "Hochreiter, S."). */
export function familyName(author: string): string | null {
  const s = author.trim();
  if (!s) return null;
  if (s.includes(',')) return s.split(',')[0].trim() || null;
  const words = s.split(/\s+/).filter((w) => !w.endsWith('.') && w.replace(/[^\p{L}]/gu, '').length > 1);
  return words.at(-1) ?? null;
}

export class ScholarService implements ScholarMetadataAdapter {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly minInterval: Record<ScholarSourceId, number>;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly lastCall: Partial<Record<ScholarSourceId, number>> = {};
  private readonly queues: Partial<Record<ScholarSourceId, Promise<unknown>>> = {};

  constructor(private readonly options: ScholarServiceOptions = {}) {
    this.fetchImpl = options.fetch ?? ((url, init) => fetch(url, init));
    this.timeoutMs = options.timeoutMs ?? 12_000;
    this.minInterval = { semantic_scholar: 1100, crossref: 200, arxiv: 3000, ...options.minIntervalMs };
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async verifyMany(items: Array<{ query: ScholarQuery; fallback: PaperMeta }>): Promise<VerifiedPaper[]> {
    const out: VerifiedPaper[] = [];
    for (const item of items) out.push(await this.verify(item.query, item.fallback)); // sequential: rate limits
    return out;
  }

  async verify(query: ScholarQuery, fallback: PaperMeta): Promise<VerifiedPaper> {
    try {
      return await this.verifyUnsafe(query, fallback);
    } catch {
      return unverifiedPaper(fallback);
    }
  }

  private async verifyUnsafe(query: ScholarQuery, fallback: PaperMeta): Promise<VerifiedPaper> {
    const key = cacheKey(query, fallback);
    const storage = this.options.storage;
    const cached = storage ? await storage.getScholarCache(key) : null;
    if (cached) {
      const fresh = cached.verificationStatus === 'verified' || Date.now() - Date.parse(cached.fetchedAt) < MISS_TTL_MS;
      if (fresh) return cached.verificationStatus === 'verified' ? cached : { ...unverifiedPaper(fallback), fetchedAt: cached.fetchedAt };
    }

    const q: ScholarQuery = {
      doi: query.doi ? normalizeDoi(query.doi) : fallback.doi ? normalizeDoi(fallback.doi) : null,
      arxivId: query.arxivId ? normalizeArxivId(query.arxivId) : fallback.arxivId ? normalizeArxivId(fallback.arxivId) : null,
      title: (query.title ?? fallback.title)?.trim() || null,
      authors: query.authors ?? fallback.authors,
      year: query.year ?? fallback.year,
    };
    if (!q.doi && !q.arxivId && !q.title) return unverifiedPaper(fallback);

    const attempts: Attempt[] = [];
    for (const step of [() => this.semanticScholar(q), () => this.crossref(q), () => this.arxiv(q)]) {
      const a = await step().catch((e) => (e instanceof NetworkError ? ('offline' as const) : ('miss' as const)));
      attempts.push(a);
      if (typeof a === 'object') {
        const result = await this.finish(a, q);
        if (storage) await storage.putScholarCache(key, result);
        return result;
      }
    }
    const result = unverifiedPaper(fallback);
    // cache only real misses: when every source was unreachable we are offline and should retry next time
    if (storage && attempts.some((a) => a === 'miss')) await storage.putScholarCache(key, result);
    return result;
  }

  /** Fill gaps from the other sources: official abstract from arXiv, retraction flags from Crossref. */
  private async finish(found: Found, q: ScholarQuery): Promise<VerifiedPaper> {
    const meta = { ...found.meta };
    let { retracted, correctionNotice } = found;
    // Crossref knows the published version only. The paper may still be on arXiv, and opening it as a new reading
    // workspace needs that id (Semantic Scholar already reports it in externalIds).
    if (!meta.arxivId && found.source === 'crossref' && meta.title) {
      const a = await this.arxiv({ title: meta.title, year: meta.year }).catch(() => 'miss' as const);
      if (typeof a === 'object') {
        meta.arxivId = a.meta.arxivId;
        meta.abstract ??= a.meta.abstract;
      }
    }
    if (!meta.abstract && meta.arxivId && found.source !== 'arxiv') {
      const a = await this.arxiv({ arxivId: meta.arxivId }).catch(() => 'miss' as const);
      if (typeof a === 'object') meta.abstract = a.meta.abstract;
    }
    if (meta.doi && found.source !== 'crossref' && !/^10\.48550\//.test(meta.doi)) {
      const c = await this.crossref({ doi: meta.doi }).catch(() => 'miss' as const);
      if (typeof c === 'object') {
        retracted ||= c.retracted;
        correctionNotice ??= c.correctionNotice;
        meta.abstract ??= c.meta.abstract;
        meta.venue ??= c.meta.venue;
      }
    }
    meta.arxivId ??= q.arxivId ?? null;
    meta.doi ??= q.doi ?? null;
    return {
      meta,
      verificationStatus: 'verified',
      retracted,
      correctionNotice,
      matchedBy: found.source,
      citationCount: found.citationCount,
      fetchedAt: nowIso(),
    };
  }

  // -- HTTP with per-source throttling -------------------------------------------------

  private async request(source: ScholarSourceId, url: string, accept: string): Promise<Response | null> {
    const run = async () => {
      const gap = this.minInterval[source];
      const last = this.lastCall[source];
      if (gap > 0 && last != null) {
        const wait = last + gap - Date.now();
        if (wait > 0) await this.sleep(wait);
      }
      this.lastCall[source] = Date.now();
      const headers: Record<string, string> = { accept, 'user-agent': this.options.userAgent ?? 'MaxResearch/0.1 (local paper reader)' };
      if (source === 'semantic_scholar' && this.options.semanticScholarApiKey) headers['x-api-key'] = this.options.semanticScholarApiKey;
      let res: Response;
      try {
        res = await this.fetchImpl(url, { signal: AbortSignal.timeout(this.timeoutMs), headers });
      } catch (error) {
        throw new NetworkError((error as Error).message);
      }
      if (res.status === 404 || res.status === 400) return null;
      if (res.status === 429 || res.status >= 500) throw new NetworkError(`${source} answered ${res.status}`);
      if (!res.ok) return null;
      return res;
    };
    const prev = this.queues[source] ?? Promise.resolve();
    const next = prev.then(run, run);
    this.queues[source] = next.catch(() => undefined);
    return next;
  }

  private titleOk(candidate: string, q: ScholarQuery, year: number | null): boolean {
    if (!q.title) return false;
    if (titleSimilarity(candidate, q.title) < TITLE_MATCH_THRESHOLD) return false;
    if (q.year && year && Math.abs(q.year - year) > 1) return false;
    return true;
  }

  // -- Semantic Scholar -------------------------------------------------------------------

  private async semanticScholar(q: ScholarQuery): Promise<Attempt> {
    const base = 'https://api.semanticscholar.org/graph/v1/paper';
    type S2Paper = {
      title?: string;
      authors?: Array<{ name: string }>;
      year?: number | null;
      venue?: string | null;
      externalIds?: Record<string, string | number>;
      abstract?: string | null;
      citationCount?: number | null;
      url?: string | null;
      publicationVenue?: { name?: string } | null;
    };
    const toFound = (p: S2Paper): Found => {
      const ids = p.externalIds ?? {};
      return {
        meta: {
          title: p.title ?? '',
          authors: (p.authors ?? []).map((a) => a.name),
          year: p.year ?? null,
          venue: p.publicationVenue?.name || p.venue || null,
          doi: ids.DOI ? normalizeDoi(String(ids.DOI)) : null,
          arxivId: ids.ArXiv ? String(ids.ArXiv) : null,
          url: p.url ?? null,
          abstract: p.abstract ?? null,
        },
        source: 'semantic_scholar',
        citationCount: p.citationCount ?? null,
        retracted: false,
        correctionNotice: null,
      };
    };
    for (const id of [q.arxivId ? `arXiv:${q.arxivId}` : null, q.doi ? `DOI:${q.doi}` : null]) {
      if (!id) continue;
      const res = await this.request('semantic_scholar', `${base}/${encodeURIComponent(id)}?fields=${S2_FIELDS}`, 'application/json');
      if (res) {
        const p = (await res.json()) as S2Paper;
        if (p.title) return toFound(p);
      }
    }
    if (q.title) {
      const res = await this.request(
        'semantic_scholar',
        `${base}/search/match?query=${encodeURIComponent(q.title)}&fields=${S2_FIELDS}`,
        'application/json',
      );
      if (res) {
        const body = (await res.json()) as { data?: S2Paper[] };
        const p = body.data?.[0];
        if (p?.title && this.titleOk(p.title, q, p.year ?? null)) return toFound(p);
      }
    }
    return 'miss';
  }

  // -- Crossref ---------------------------------------------------------------------------

  private async crossref(q: ScholarQuery): Promise<Attempt> {
    type Item = {
      DOI?: string;
      title?: string[];
      author?: Array<{ given?: string; family?: string; name?: string }>;
      issued?: { 'date-parts'?: number[][] };
      published?: { 'date-parts'?: number[][] };
      'container-title'?: string[];
      abstract?: string;
      URL?: string;
      'is-referenced-by-count'?: number;
      'updated-by'?: Array<{ type?: string; DOI?: string; label?: string }>;
      relation?: Record<string, unknown>;
    };
    const toFound = (it: Item): Found => {
      const updates = it['updated-by'] ?? [];
      const title = (it.title?.[0] ?? '').replace(/\s+/g, ' ').trim();
      const retracted = updates.some((u) => /retract/i.test(u.type ?? '')) || /^retracted\b/i.test(title);
      const correction = updates.find((u) => /correct|errat|expression.of.concern/i.test(u.type ?? ''));
      const year = it.issued?.['date-parts']?.[0]?.[0] ?? it.published?.['date-parts']?.[0]?.[0] ?? null;
      return {
        meta: {
          title,
          authors: (it.author ?? []).map((a) => a.name ?? [a.given, a.family].filter(Boolean).join(' ')).filter(Boolean),
          year,
          venue: it['container-title']?.[0] ?? null,
          doi: it.DOI ? normalizeDoi(it.DOI) : null,
          arxivId: null,
          url: it.URL ?? (it.DOI ? `https://doi.org/${normalizeDoi(it.DOI)}` : null),
          abstract: it.abstract ? stripTags(it.abstract) : null,
        },
        source: 'crossref',
        citationCount: it['is-referenced-by-count'] ?? null,
        retracted,
        correctionNotice: correction ? `${correction.label ?? correction.type}${correction.DOI ? ` (doi:${correction.DOI})` : ''}` : null,
      };
    };
    if (q.doi && !/^10\.48550\//.test(q.doi)) {
      const res = await this.request('crossref', `https://api.crossref.org/works/${encodeURIComponent(q.doi)}`, 'application/json');
      if (res) {
        const body = (await res.json()) as { message?: Item };
        if (body.message?.title?.length) return toFound(body.message);
      }
    }
    if (q.title) {
      const res = await this.request(
        'crossref',
        // title alone ranks figures and unrelated papers first for short titles; the first author and the year fix that
        `https://api.crossref.org/works?rows=5&query.bibliographic=${encodeURIComponent([q.title, familyName(q.authors?.[0] ?? ''), q.year].filter(Boolean).join(' '))}`,
        'application/json',
      );
      if (res) {
        const body = (await res.json()) as { message?: { items?: Item[] } };
        for (const it of body.message?.items ?? []) {
          const year = it.issued?.['date-parts']?.[0]?.[0] ?? null;
          if (it.title?.[0] && this.titleOk(it.title[0], q, year)) return toFound(it);
        }
      }
    }
    return 'miss';
  }

  // -- arXiv API -------------------------------------------------------------------------------

  private async arxiv(q: ScholarQuery): Promise<Attempt> {
    const parseEntries = (xml: string): Found[] =>
      [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => {
        const e = m[1];
        const tag = (name: string) => {
          const r = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(e);
          return r ? decodeXml(r[1]) : null;
        };
        const idUrl = tag('id') ?? '';
        const id = /arxiv\.org\/abs\/(.+?)(v\d+)?$/.exec(idUrl)?.[1] ?? null;
        const published = tag('published');
        const doi = tag('arxiv:doi');
        return {
          meta: {
            title: tag('title') ?? '',
            authors: [...e.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((a) => decodeXml(a[1])),
            year: published ? Number(published.slice(0, 4)) : null,
            venue: tag('arxiv:journal_ref'),
            doi: doi ? normalizeDoi(doi) : null,
            arxivId: id,
            url: id ? `https://arxiv.org/abs/${id}` : null,
            abstract: tag('summary'),
          },
          source: 'arxiv' as const,
          citationCount: null,
          retracted: false,
          correctionNotice: null,
        };
      });
    // arXiv's API returns an "Error" entry for unknown ids
    const valid = (f: Found) => f.meta.arxivId && f.meta.title && !/^error$/i.test(f.meta.title);
    if (q.arxivId) {
      const res = await this.request('arxiv', `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(q.arxivId)}&max_results=1`, 'application/atom+xml');
      if (res) {
        const found = parseEntries(await res.text()).find(valid);
        if (found) return found;
      }
    }
    if (q.title) {
      const words = normalizeTitle(q.title).split(' ').filter((w) => w.length > 2 && !ARXIV_STOP_WORDS.has(w)).slice(0, 12);
      if (words.length) {
        const search = words.map((w) => `ti:${w}`).join(' AND ');
        const res = await this.request(
          'arxiv',
          `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(search)}&max_results=5`,
          'application/atom+xml',
        );
        if (res) {
          const found = parseEntries(await res.text()).find((f) => valid(f) && this.titleOk(f.meta.title, q, f.meta.year));
          if (found) return found;
        }
      }
    }
    return 'miss';
  }
}
