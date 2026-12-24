import { describe, expect, it } from 'vitest';
import { ScholarService, titleSimilarity, type FetchLike } from '../../src/server/scholar/scholarService';
import { emptyPaperMeta } from '../../src/shared/factories';
import type { PaperMeta } from '../../src/shared/types';
import { InMemoryStorageAdapter } from '../helpers';

type Handler = (url: string) => Response | null | Promise<Response | null>;

function fakeFetch(handlers: Handler[]) {
  const urls: string[] = [];
  const fn: FetchLike = async (url) => {
    urls.push(url);
    for (const h of handlers) {
      const res = await h(url);
      if (res) return res;
    }
    return new Response('{}', { status: 404 });
  };
  return { fn, urls };
}

const noSleep = { minIntervalMs: { semantic_scholar: 0, crossref: 0, arxiv: 0 } };

const S2_FLASH = {
  title: 'FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness',
  authors: [{ name: 'Tri Dao' }, { name: 'Daniel Y. Fu' }],
  year: 2022,
  venue: 'NeurIPS',
  externalIds: { ArXiv: '2205.14135', DBLP: 'x' },
  abstract: 'Transformers are slow and memory-hungry on long sequences.',
  citationCount: 1234,
  url: 'https://www.semanticscholar.org/paper/abc',
  publicationVenue: { name: 'Neural Information Processing Systems' },
};

const fallback = (over: Partial<PaperMeta> = {}): PaperMeta => ({ ...emptyPaperMeta('FlashAttention'), ...over });

describe('ScholarService', () => {
  it('verifies an arXiv id through Semantic Scholar and caches the result', async () => {
    const storage = new InMemoryStorageAdapter();
    const { fn, urls } = fakeFetch([(u) => (u.includes('/paper/arXiv%3A2205.14135') ? Response.json(S2_FLASH) : null)]);
    const scholar = new ScholarService({ storage, fetch: fn, ...noSleep });
    const r = await scholar.verify({ arxivId: 'arXiv:2205.14135v2' }, fallback());
    expect(r).toMatchObject({
      verificationStatus: 'verified',
      matchedBy: 'semantic_scholar',
      citationCount: 1234,
      retracted: false,
      meta: { title: S2_FLASH.title, authors: ['Tri Dao', 'Daniel Y. Fu'], year: 2022, arxivId: '2205.14135', venue: 'Neural Information Processing Systems', abstract: S2_FLASH.abstract },
    });
    expect(await storage.getScholarCache('arxiv:2205.14135')).toEqual(r);
    const count = urls.length;
    expect(await scholar.verify({ arxivId: '2205.14135' }, fallback())).toEqual(r);
    expect(urls.length).toBe(count); // served from cache
  });

  it('falls back to Crossref for DOIs and reports retractions and corrections', async () => {
    const { fn } = fakeFetch([
      (u) => (u.startsWith('https://api.semanticscholar.org/') ? new Response('{}', { status: 404 }) : null),
      (u) =>
        u === 'https://api.crossref.org/works/10.1000%2Fretracted'
          ? Response.json({
              message: {
                DOI: '10.1000/RETRACTED',
                title: ['A Study That Was Retracted'],
                author: [{ given: 'Jane', family: 'Roe' }],
                issued: { 'date-parts': [[2019, 5]] },
                'container-title': ['Journal of Tests'],
                abstract: '<jats:p>We show <jats:italic>things</jats:italic>.</jats:p>',
                'is-referenced-by-count': 7,
                'updated-by': [
                  { type: 'retraction', DOI: '10.1000/notice', label: 'Retraction' },
                  { type: 'correction', DOI: '10.1000/fix', label: 'Correction' },
                ],
              },
            })
          : null,
    ]);
    const r = await new ScholarService({ fetch: fn, ...noSleep }).verify({ doi: 'https://doi.org/10.1000/RETRACTED' }, fallback({ title: 'x' }));
    expect(r).toMatchObject({
      verificationStatus: 'verified',
      matchedBy: 'crossref',
      retracted: true,
      correctionNotice: 'Correction (doi:10.1000/fix)',
      citationCount: 7,
      meta: { title: 'A Study That Was Retracted', authors: ['Jane Roe'], year: 2019, doi: '10.1000/retracted', venue: 'Journal of Tests', abstract: 'We show things .' },
    });
  });

  it('accepts a title match only above the similarity threshold', async () => {
    const make = (title: string, year = 2022) =>
      fakeFetch([
        (u) => (u.includes('/paper/search/match') ? Response.json({ data: [{ ...S2_FLASH, title, year }] }) : null),
        (u) => (u.includes('api.crossref.org') ? Response.json({ message: { items: [] } }) : null),
        (u) => (u.includes('export.arxiv.org') ? new Response('<feed></feed>') : null),
      ]).fn;
    const query = { title: 'FlashAttention: fast and memory-efficient exact attention with IO-awareness', year: 2022 };
    const good = await new ScholarService({ fetch: make(S2_FLASH.title), ...noSleep }).verify(query, fallback());
    expect(good.verificationStatus).toBe('verified');
    const other = await new ScholarService({ fetch: make('FlashAttention-2: Faster attention with better parallelism'), ...noSleep }).verify(query, fallback());
    expect(other.verificationStatus).toBe('unverified_context_only');
    const wrongYear = await new ScholarService({ fetch: make(S2_FLASH.title, 2015), ...noSleep }).verify(query, fallback());
    expect(wrongYear.verificationStatus).toBe('unverified_context_only');
  });

  it('uses the arXiv API when Semantic Scholar and Crossref miss', async () => {
    const atom = `<?xml version="1.0"?><feed><entry><id>http://arxiv.org/abs/1706.03762v7</id>
      <published>2017-06-12T17:57:34Z</published><title>Attention Is All
      You Need</title><summary>The dominant sequence transduction models &amp; more.</summary>
      <author><name>Ashish Vaswani</name></author><author><name>Noam Shazeer</name></author></entry></feed>`;
    const { fn } = fakeFetch([
      (u) => (u.startsWith('https://export.arxiv.org/api/query?id_list=1706.03762') ? new Response(atom) : null),
    ]);
    const r = await new ScholarService({ fetch: fn, ...noSleep }).verify({ arxivId: '1706.03762' }, fallback());
    expect(r).toMatchObject({
      matchedBy: 'arxiv',
      meta: { title: 'Attention Is All You Need', authors: ['Ashish Vaswani', 'Noam Shazeer'], year: 2017, arxivId: '1706.03762', abstract: 'The dominant sequence transduction models & more.' },
    });
  });

  it('searches arXiv by title without stop words, which make its AND query return nothing', async () => {
    const atom = `<feed><entry><id>http://arxiv.org/abs/1412.6980v9</id><published>2014-12-22T13:54:29Z</published>
      <title>Adam: A Method for Stochastic Optimization</title><summary>We introduce Adam.</summary>
      <author><name>Diederik P. Kingma</name></author></entry></feed>`;
    const { fn, urls } = fakeFetch([
      (u) => (u.includes('api.crossref.org') ? Response.json({ message: { items: [] } }) : null),
      (u) => {
        if (!u.startsWith('https://export.arxiv.org/api/query?search_query=')) return null;
        const query = decodeURIComponent(u.split('search_query=')[1].split('&')[0]);
        return new Response(/\bti:(for|a|the|and|with)\b/.test(query) ? '<feed></feed>' : atom);
      },
    ]);
    const r = await new ScholarService({ fetch: fn, ...noSleep }).verify({ title: 'Adam: A method for stochastic optimization', year: 2015 }, fallback());
    expect(r).toMatchObject({ verificationStatus: 'verified', matchedBy: 'arxiv', meta: { arxivId: '1412.6980', year: 2014 } });
    const arxivUrl = urls.find((u) => u.includes('export.arxiv.org'))!;
    expect(decodeURIComponent(arxivUrl)).toContain('ti:adam AND ti:method AND ti:stochastic AND ti:optimization');
  });

  it('gives Crossref the first author and the year, so a short generic title finds the right record', async () => {
    const lstm = { DOI: '10.1162/neco.1997.9.8.1735', title: ['Long Short-Term Memory'], author: [{ given: 'Sepp', family: 'Hochreiter' }], issued: { 'date-parts': [[1997, 11]] }, 'container-title': ['Neural Computation'] };
    const { fn, urls } = fakeFetch([
      (u) => {
        if (!u.startsWith('https://api.crossref.org/works?')) return null;
        const q = decodeURIComponent(u.split('query.bibliographic=')[1] ?? '');
        return Response.json({ message: { items: /hochreiter/i.test(q) && q.includes('1997') ? [lstm] : [{ title: ['Figure 4: Long short-term memory.'], DOI: '10.7717/fig-4' }] } });
      },
    ]);
    const scholar = new ScholarService({ fetch: fn, ...noSleep });
    for (const authors of [['S. Hochreiter', 'J. Schmidhuber'], ['Hochreiter, S.', 'Schmidhuber, J.'], ['Sepp Hochreiter']]) {
      const r = await scholar.verify({ title: 'Long short-term memory', authors, year: 1997 }, fallback());
      expect(r).toMatchObject({ verificationStatus: 'verified', matchedBy: 'crossref', meta: { doi: '10.1162/neco.1997.9.8.1735', venue: 'Neural Computation' } });
    }
    expect(urls.filter((u) => u.includes('api.crossref.org/works?')).every((u) => /query\.bibliographic=Long%20short-term%20memory%20Hochreiter%201997/.test(u))).toBe(true);
  });

  it('adds the arXiv id when Crossref matched a paper that is also on arXiv', async () => {
    const resnet = { DOI: '10.1109/CVPR.2016.90', title: ['Deep Residual Learning for Image Recognition'], author: [{ given: 'Kaiming', family: 'He' }], issued: { 'date-parts': [[2016, 6]] }, 'container-title': ['CVPR'] };
    const atom = `<feed><entry><id>http://arxiv.org/abs/1512.03385v1</id><published>2015-12-10T19:51:55Z</published>
      <title>Deep Residual Learning for Image Recognition</title><summary>Deeper neural networks are more difficult to train.</summary>
      <author><name>Kaiming He</name></author></entry></feed>`;
    const { fn } = fakeFetch([
      (u) => (u.startsWith('https://api.crossref.org/works?') ? Response.json({ message: { items: [resnet] } }) : null),
      (u) => (u.startsWith('https://api.crossref.org/works/') ? Response.json({ message: resnet }) : null),
      (u) => (u.startsWith('https://export.arxiv.org/api/query?search_query=') ? new Response(atom) : null),
    ]);
    const r = await new ScholarService({ fetch: fn, ...noSleep }).verify({ title: 'Deep residual learning for image recognition', authors: ['K. He'], year: 2016 }, fallback());
    expect(r).toMatchObject({
      verificationStatus: 'verified',
      matchedBy: 'crossref',
      meta: { doi: '10.1109/cvpr.2016.90', arxivId: '1512.03385', year: 2016, abstract: 'Deeper neural networks are more difficult to train.' },
    });
  });

  it('never throws: offline returns the fallback unverified and does not cache it', async () => {
    const storage = new InMemoryStorageAdapter();
    const fn: FetchLike = async () => {
      throw new TypeError('fetch failed');
    };
    const fb = fallback({ title: 'Some cited paper', authors: ['A. Smith'], year: 2020 });
    const r = await new ScholarService({ storage, fetch: fn, ...noSleep }).verify({ title: 'Some cited paper' }, fb);
    expect(r).toMatchObject({ verificationStatus: 'unverified_context_only', meta: fb, matchedBy: null });
    expect(await storage.getScholarCache('title:some cited paper')).toBeNull();
  });

  it('caches real misses so the next lookup does not hit the network', async () => {
    const storage = new InMemoryStorageAdapter();
    const { fn, urls } = fakeFetch([
      (u) => (u.includes('api.crossref.org') ? Response.json({ message: { items: [] } }) : null),
      (u) => (u.includes('export.arxiv.org') ? new Response('<feed></feed>') : null),
    ]);
    const scholar = new ScholarService({ storage, fetch: fn, ...noSleep });
    const fb = fallback({ title: 'Quora question pairs' });
    expect((await scholar.verify({}, fb)).verificationStatus).toBe('unverified_context_only');
    const count = urls.length;
    expect(count).toBeGreaterThan(0);
    expect((await scholar.verify({}, fb)).meta).toEqual(fb);
    expect(urls.length).toBe(count);
    expect((await storage.getScholarCache('title:quora question pairs'))?.verificationStatus).toBe('unverified_context_only');
  });

  it('returns the fallback without any request when there is nothing to look up', async () => {
    const { fn, urls } = fakeFetch([]);
    const r = await new ScholarService({ fetch: fn, ...noSleep }).verify({}, emptyPaperMeta(''));
    expect(r.verificationStatus).toBe('unverified_context_only');
    expect(urls).toEqual([]);
  });

  it('rate-limits Semantic Scholar requests', async () => {
    const waits: number[] = [];
    const { fn } = fakeFetch([(u) => (u.startsWith('https://api.semanticscholar.org/') ? Response.json(S2_FLASH) : null)]);
    const scholar = new ScholarService({
      fetch: fn,
      minIntervalMs: { semantic_scholar: 1000, crossref: 0, arxiv: 0 },
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    const out = await scholar.verifyMany([
      { query: { arxivId: '2205.14135' }, fallback: fallback() },
      { query: { arxivId: '2205.14136' }, fallback: fallback() },
    ]);
    expect(out.map((r) => r.verificationStatus)).toEqual(['verified', 'verified']);
    expect(waits.length).toBeGreaterThanOrEqual(1);
    expect(waits[0]).toBeGreaterThan(900);
  });

  it('titleSimilarity', () => {
    expect(titleSimilarity('Attention is all you need', 'ATTENTION IS ALL YOU NEED.')).toBe(1);
    expect(titleSimilarity('Attention is all you need', 'Attention is not all you need')).toBeLessThan(0.95);
    expect(titleSimilarity('', 'x')).toBe(0);
  });
});
