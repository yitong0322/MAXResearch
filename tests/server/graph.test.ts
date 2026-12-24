import { describe, expect, it } from 'vitest';
import { buildGraph, localGraph, type GraphInput } from '../../src/server/graph/buildGraph';
import { loadGraphInput, snapshotWikilinks } from '../../src/server/graph';
import {
  createReadNextItem,
  createTermEntry,
  createVocabEntry,
  createWorkspace,
  emptyPaperMeta,
  unverifiedPaper,
} from '../../src/shared/factories';
import type { PaperMeta, ParsedPaper, ParsedReference, Workspace } from '../../src/shared/types';
import { InMemoryStorageAdapter, makeSampleSnapshot } from '../helpers';

const meta = (title: string, over: Partial<PaperMeta> = {}): PaperMeta => ({ ...emptyPaperMeta(title), ...over });

function ws(id: string, paper: PaperMeta, createdAt = `2026-12-0${id.slice(-1)}T00:00:00.000Z`): Workspace {
  return { ...createWorkspace(paper.title, id, paper), createdAt };
}

let refIndex = 0;
const ref = (title: string | null, over: Partial<ParsedReference> = {}): ParsedReference => ({
  index: ++refIndex,
  key: `ref-${refIndex}`,
  rawText: `${title ?? ''} raw`,
  title,
  authors: [],
  year: null,
  doi: null,
  arxivId: null,
  ...over,
});

const parsed = (references: ParsedReference[]): ParsedPaper => ({
  origin: 'pdf',
  meta: emptyPaperMeta(''),
  paragraphs: [],
  figures: [],
  references,
  citationMentions: [],
  pageCount: 1,
});

const FLASH = meta('FlashAttention: Fast and Memory-Efficient Exact Attention', { arxivId: '2205.14135' });
const FLASH2 = meta('FlashAttention-2: Faster Attention with Better Parallelism', { arxivId: '2307.08691' });
const MAMBA = meta('Mamba: Linear-Time Sequence Modeling with Selective State Spaces', { arxivId: '2312.00752' });

function base(): GraphInput {
  return {
    workspaces: [ws('ws1', FLASH), ws('ws2', FLASH2), ws('ws3', MAMBA)],
    parsedPapers: [
      { workspaceId: 'ws1', parsed: parsed([ref('Attention is all you need', { arxivId: '1706.03762' }), ref('Only cited once by one paper')]) },
      {
        workspaceId: 'ws2',
        parsed: parsed([
          ref('Attention Is All You Need.'), // same paper, title only: merges with the arXiv-keyed reference
          ref('FlashAttention: fast and memory-efficient exact attention'), // the read paper ws1
        ]),
      },
      { workspaceId: 'ws3', parsed: parsed([ref('Some unrelated paper about state spaces')]) },
    ],
    relations: [
      { workspaceId: 'ws2', targetKey: 'arxiv:2205.14135', targetMeta: FLASH, relation: 'improves_on', referenceIndex: null },
    ],
    readNext: [],
    dictionary: [],
    links: [],
    wikilinks: [],
  };
}

const byId = (g: ReturnType<typeof buildGraph>, id: string) => g.nodes.find((n) => n.id === id);

describe('buildGraph', () => {
  it('makes one read_paper per read paper and merges citations of it into that node', () => {
    const g = buildGraph(base());
    const read = g.nodes.filter((n) => n.kind === 'read_paper');
    expect(read.map((n) => [n.id, n.workspaceId])).toEqual([
      ['paper:arxiv:2205.14135', 'ws1'],
      ['paper:arxiv:2307.08691', 'ws2'],
      ['paper:arxiv:2312.00752', 'ws3'],
    ]);
    const rel = g.edges.filter((e) => e.kind === 'paper_relation' && e.target === 'paper:arxiv:2205.14135');
    // the reference "cites" and the AI relation "improves_on" collapse into one edge with the stronger relation
    expect(rel).toEqual([
      { id: 'paper_relation:paper:arxiv:2307.08691->paper:arxiv:2205.14135', source: 'paper:arxiv:2307.08691', target: 'paper:arxiv:2205.14135', kind: 'paper_relation', relation: 'improves_on' },
    ]);
  });

  it('shows a ghost only when cited by ≥ 2 read papers, merging title-only and id references', () => {
    const g = buildGraph(base());
    const ghosts = g.nodes.filter((n) => n.kind === 'ghost_paper');
    expect(ghosts.map((n) => [n.id, n.label, n.linkedReadPaperCount, n.queuedForReading])).toEqual([
      ['paper:arxiv:1706.03762', 'Attention is all you need', 2, false],
    ]);
    expect(g.nodes.some((n) => n.label.startsWith('Only cited once'))).toBe(false);
    expect(g.edges.filter((e) => e.target === 'paper:arxiv:1706.03762').map((e) => e.source).sort()).toEqual([
      'paper:arxiv:2205.14135',
      'paper:arxiv:2307.08691',
    ]);
  });

  it('adds queued ("+ 读后拓展") papers as ghosts with explore_queue edges, even when cited once', () => {
    const input = base();
    input.readNext = [
      createReadNextItem({ workspaceId: 'ws1', kind: 'paper', label: 'Only cited once by one paper', paper: unverifiedPaper(meta('Only cited once by one paper')) }),
      createReadNextItem({ workspaceId: 'ws3', kind: 'paper', label: 'Never cited', paper: unverifiedPaper(meta('A queued paper nobody cites', { doi: '10.1/x' })) }),
    ];
    const g = buildGraph(input);
    const once = byId(g, 'paper:title:only cited once by one paper')!;
    expect(once).toMatchObject({ kind: 'ghost_paper', queuedForReading: true, linkedReadPaperCount: 1 });
    expect(byId(g, 'paper:doi:10.1/x')).toMatchObject({ kind: 'ghost_paper', queuedForReading: true });
    expect(g.edges.filter((e) => e.kind === 'explore_queue').map((e) => `${e.source} ${e.target}`)).toEqual([
      'paper:arxiv:2205.14135 paper:title:only cited once by one paper',
      'paper:arxiv:2312.00752 paper:doi:10.1/x',
    ]);
  });

  it('turns a ghost into the read paper once it is opened (same paperKey)', () => {
    const input = base();
    input.readNext = [createReadNextItem({ workspaceId: 'ws1', kind: 'paper', label: 'Attention', paper: unverifiedPaper(meta('Attention is all you need', { arxivId: '1706.03762' })), openedWorkspaceId: 'ws4' })];
    input.workspaces.push(ws('ws4', meta('Attention Is All You Need', { arxivId: '1706.03762v7' })));
    const g = buildGraph(input);
    expect(g.nodes.filter((n) => n.id === 'paper:arxiv:1706.03762')).toMatchObject([{ kind: 'read_paper', workspaceId: 'ws4', queuedForReading: false }]);
    expect(g.nodes.filter((n) => n.kind === 'ghost_paper')).toEqual([]);
  });

  it('adds domain_term concepts with shares_concept edges; never language_vocab', () => {
    const input = base();
    const tiling = createTermEntry({ id: 'term_tiling', canonicalTerm: 'Tiling', intuitionZh: '分块', aliases: ['blocking'] });
    const ssm = createTermEntry({ id: 'term_ssm', canonicalTerm: 'State Space Model', intuitionZh: '状态空间', paperRoles: [{ workspaceId: 'ws3', paperTitle: 'Mamba', roleZh: '核心' }] });
    const orphan = createTermEntry({ id: 'term_orphan', canonicalTerm: 'Orphan', intuitionZh: '无' });
    const vocab = createVocabEntry({ id: 'vocab_x', lemma: 'tiling', contextualMeaningZh: '铺' });
    input.dictionary = [tiling, ssm, orphan, vocab];
    input.links = [
      { workspaceId: 'ws1', entryId: 'term_tiling', firstAnchor: null, addedBy: 'ai', createdAt: '' },
      { workspaceId: 'ws2', entryId: 'term_tiling', firstAnchor: null, addedBy: 'ai', createdAt: '' },
      { workspaceId: 'ws1', entryId: 'vocab_x', firstAnchor: null, addedBy: 'user', createdAt: '' },
    ];
    const g = buildGraph(input);
    const concepts = g.nodes.filter((n) => n.kind === 'domain_concept');
    expect(concepts.map((n) => [n.id, n.label, n.linkedReadPaperCount])).toEqual([
      ['concept:term_tiling', 'Tiling', 2],
      ['concept:term_ssm', 'State Space Model', 1],
    ]);
    expect(g.nodes.some((n) => n.id.includes('vocab'))).toBe(false);
    expect(g.edges.filter((e) => e.kind === 'shares_concept')).toHaveLength(3);

    const papersOnly = buildGraph(input, { includeConcepts: false });
    expect(papersOnly.nodes.some((n) => n.kind === 'domain_concept')).toBe(false);
    expect(papersOnly.edges.some((e) => e.kind === 'shares_concept')).toBe(false);
  });

  it('resolves [[wikilinks]] to concepts (incl. aliases) and papers; ignores unknown targets', () => {
    const input = base();
    input.dictionary = [createTermEntry({ id: 'term_tiling', canonicalTerm: 'Tiling', intuitionZh: '分块', aliases: ['Blocking'] })];
    input.wikilinks = [
      { workspaceId: 'ws3', targets: ['blocking', 'FlashAttention-2: Faster Attention with Better Parallelism', '2205.14135|FA', 'Nothing Here'] },
    ];
    const g = buildGraph(input);
    expect(g.edges.filter((e) => e.kind === 'wikilink').map((e) => [e.source, e.target])).toEqual([
      ['paper:arxiv:2307.08691', 'paper:arxiv:2312.00752'],
      ['paper:arxiv:2205.14135', 'paper:arxiv:2312.00752'],
      ['concept:term_tiling', 'paper:arxiv:2312.00752'],
    ]);
  });

  it('computes degrees from the final edge list', () => {
    const g = buildGraph(base());
    for (const n of g.nodes) {
      expect(n.degree).toBe(g.edges.filter((e) => e.source === n.id || e.target === n.id).length);
    }
  });

  it('local graph: 1 and 2 hops around one read paper', () => {
    const input = base();
    input.dictionary = [createTermEntry({ id: 'term_ssm', canonicalTerm: 'State Space Model', intuitionZh: '状态空间' })];
    input.links = [
      { workspaceId: 'ws3', entryId: 'term_ssm', firstAnchor: null, addedBy: 'ai', createdAt: '' },
      { workspaceId: 'ws2', entryId: 'term_ssm', firstAnchor: null, addedBy: 'ai', createdAt: '' },
    ];
    const g = buildGraph(input);
    const one = localGraph(g, 'ws3', 1);
    expect(one.nodes.map((n) => n.id).sort()).toEqual(['concept:term_ssm', 'paper:arxiv:2312.00752']);
    const two = localGraph(g, 'ws3', 2);
    expect(two.nodes.map((n) => n.id).sort()).toEqual(['concept:term_ssm', 'paper:arxiv:2307.08691', 'paper:arxiv:2312.00752']);
    expect(two.edges.every((e) => two.nodes.some((n) => n.id === e.source) && two.nodes.some((n) => n.id === e.target))).toBe(true);
    expect(localGraph(g, 'nope', 2)).toEqual({ nodes: [], edges: [] });
  });
});

describe('loadGraphInput', () => {
  it('collects workspaces, links and wikilinks from storage', async () => {
    const storage = new InMemoryStorageAdapter();
    const sample = makeSampleSnapshot();
    await storage.saveWorkspaceSnapshot({ ...sample, sources: [] });
    const input = await loadGraphInput(storage);
    expect(input.workspaces.map((w) => w.id)).toEqual([sample.workspace.id]);
    expect(input.wikilinks[0].targets).toEqual(snapshotWikilinks(sample));
    expect(buildGraph(input).nodes.filter((n) => n.kind === 'read_paper')).toHaveLength(1);
  });
});
