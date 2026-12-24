// Relation graph, pure. Nodes: read_paper (one per read paper, merged by paperKey), ghost_paper (queued with
// "+ 读后拓展" or cited by ≥ 2 read papers), domain_concept (global domain_term entries; language_vocab never enters).
// Edges: paper_relation, explore_queue, shares_concept, wikilink.
import { dictionaryKey, normalizeArxivId, normalizeDoi, normalizeTitle, paperKey } from '../../shared/text';
import type {
  DictionaryEntry,
  DomainTermEntry,
  GraphEdge,
  GraphEdgeKind,
  GraphNode,
  PaperDictionaryLink,
  PaperMeta,
  PaperRelation,
  PaperRelationKind,
  ParsedPaper,
  ParsedReference,
  ReadNextItem,
  RelationGraph,
  Workspace,
} from '../../shared/types';

export interface GraphInput {
  workspaces: Workspace[];
  parsedPapers: Array<{ workspaceId: string; parsed: ParsedPaper }>;
  relations: PaperRelation[];
  readNext: ReadNextItem[];
  /** Global dictionary entries (any kind; only domain_term is used). */
  dictionary: DictionaryEntry[];
  links: PaperDictionaryLink[];
  /** [[wikilink]] targets written in each paper's notes, annotations and PDF marks. */
  wikilinks: Array<{ workspaceId: string; targets: string[] }>;
}

export interface BuildGraphOptions {
  includeConcepts?: boolean; // default true
}

/** Minimum number of read papers citing a paper before it shows up as a ghost on its own. */
export const GHOST_MIN_CITING = 2;

const RELATION_RANK: Record<PaperRelationKind, number> = { improves_on: 3, compares_baseline: 2, cites: 1 };

/** Every identity key a paper can be found under (arXiv, DOI, title). */
function keysOf(meta: Pick<PaperMeta, 'arxivId' | 'doi' | 'title'>): string[] {
  const keys: string[] = [];
  if (meta.arxivId) keys.push(`arxiv:${normalizeArxivId(meta.arxivId)}`);
  if (meta.doi) keys.push(`doi:${normalizeDoi(meta.doi)}`);
  const t = normalizeTitle(meta.title ?? '');
  if (t.length >= 8) keys.push(`title:${t}`);
  return keys;
}

function refMeta(ref: ParsedReference): PaperMeta {
  return {
    title: ref.title ?? '', // untitled references are only matched by DOI / arXiv id
    authors: ref.authors,
    year: ref.year,
    venue: null,
    doi: ref.doi,
    arxivId: ref.arxivId,
    url: ref.arxivId ? `https://arxiv.org/abs/${ref.arxivId}` : ref.doi ? `https://doi.org/${ref.doi}` : null,
    abstract: null,
  };
}

function workspacePaper(ws: Workspace): PaperMeta {
  return ws.paper ?? { title: ws.title, authors: [], year: null, venue: null, doi: null, arxivId: null, url: null, abstract: null };
}

interface PaperCandidate {
  id: string;
  key: string;
  meta: PaperMeta;
  read: Workspace | null;
  citedBy: Set<string>; // read node ids
  queuedBy: Set<string>; // read node ids
}

export function buildGraph(input: GraphInput, options: BuildGraphOptions = {}): RelationGraph {
  const includeConcepts = options.includeConcepts ?? true;
  const alias = new Map<string, PaperCandidate>(); // identity key → candidate
  const papers: PaperCandidate[] = [];

  const register = (c: PaperCandidate, meta: PaperMeta) => {
    for (const k of keysOf(meta)) if (!alias.has(k)) alias.set(k, c);
  };
  const find = (meta: PaperMeta): PaperCandidate | null => {
    for (const k of keysOf(meta)) {
      const c = alias.get(k);
      if (c) return c;
    }
    return null;
  };
  const candidate = (meta: PaperMeta): PaperCandidate => {
    const found = find(meta);
    if (found) {
      // fill in identifiers the first sighting lacked
      found.meta = {
        ...found.meta,
        arxivId: found.meta.arxivId ?? meta.arxivId,
        doi: found.meta.doi ?? meta.doi,
        year: found.meta.year ?? meta.year,
        authors: found.meta.authors.length ? found.meta.authors : meta.authors,
      };
      register(found, meta);
      return found;
    }
    const key = paperKey(meta);
    const c: PaperCandidate = { id: `paper:${key}`, key, meta, read: null, citedBy: new Set(), queuedBy: new Set() };
    papers.push(c);
    register(c, meta);
    return c;
  };

  // 1. read papers first so that ghosts of them merge into the read node
  const readByWorkspace = new Map<string, PaperCandidate>();
  const sortedWs = [...input.workspaces].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const ws of sortedWs) {
    const meta = workspacePaper(ws);
    if (!normalizeTitle(meta.title) && !meta.arxivId && !meta.doi) continue;
    const c = candidate(meta);
    if (!c.read) c.read = ws;
    readByWorkspace.set(ws.id, c);
  }

  const edges = new Map<string, GraphEdge>();
  const addEdge = (kind: GraphEdgeKind, source: string, target: string, relation: PaperRelationKind | null = null) => {
    if (source === target) return;
    // undirected kinds are stored once per pair
    const [s, t] = kind === 'paper_relation' || kind === 'explore_queue' ? [source, target] : [source, target].sort();
    const id = `${kind}:${s}->${t}`;
    const existing = edges.get(id);
    if (existing) {
      if (relation && existing.relation && RELATION_RANK[relation] > RELATION_RANK[existing.relation]) existing.relation = relation;
      return;
    }
    edges.set(id, { id, source: s, target: t, kind, relation });
  };

  // 2. citations: explicit relations (from the AI pipeline) and the parsed reference lists
  const cites: Array<{ from: PaperCandidate; to: PaperCandidate; relation: PaperRelationKind }> = [];
  for (const r of input.relations) {
    const from = readByWorkspace.get(r.workspaceId);
    if (!from) continue;
    const to = candidate({ ...r.targetMeta, title: r.targetMeta.title || r.targetKey });
    cites.push({ from, to, relation: r.relation });
  }
  for (const { workspaceId, parsed } of input.parsedPapers) {
    const from = readByWorkspace.get(workspaceId);
    if (!from) continue;
    for (const ref of parsed.references) {
      const meta = refMeta(ref);
      if (!keysOf(meta).length) continue;
      cites.push({ from, to: candidate(meta), relation: 'cites' });
    }
  }
  for (const c of cites) if (c.from !== c.to) c.to.citedBy.add(c.from.id);

  // 3. read-next queue
  const queuedConcepts: Array<{ from: PaperCandidate; text: string }> = [];
  for (const item of input.readNext) {
    const from = readByWorkspace.get(item.workspaceId);
    if (!from) continue;
    if (item.kind === 'paper') {
      const meta = item.paper?.meta ?? { title: item.label, authors: [], year: null, venue: null, doi: null, arxivId: null, url: null, abstract: null };
      const to = item.openedWorkspaceId ? (readByWorkspace.get(item.openedWorkspaceId) ?? candidate(meta)) : candidate(meta);
      if (to !== from) to.queuedBy.add(from.id);
    } else {
      queuedConcepts.push({ from, text: item.conceptText ?? item.label });
    }
  }

  // 4. which papers become nodes
  const visible = (c: PaperCandidate) => c.read != null || c.queuedBy.size > 0 || c.citedBy.size >= GHOST_MIN_CITING;
  const nodes = new Map<string, GraphNode>();
  for (const c of papers) {
    if (!visible(c) || nodes.has(c.id)) continue;
    const linked = new Set([...c.citedBy, ...c.queuedBy]);
    linked.delete(c.id);
    nodes.set(c.id, {
      id: c.id,
      kind: c.read ? 'read_paper' : 'ghost_paper',
      label: (c.read ? c.meta.title || c.read.title : c.meta.title) || c.meta.arxivId || c.meta.doi || c.key,
      workspaceId: c.read?.id ?? null,
      paperKey: c.key,
      entryId: null,
      paper: c.meta,
      degree: 0,
      linkedReadPaperCount: linked.size,
      queuedForReading: !c.read && c.queuedBy.size > 0,
    });
  }

  for (const c of cites) if (nodes.has(c.to.id)) addEdge('paper_relation', c.from.id, c.to.id, c.relation);
  for (const c of papers) {
    if (!nodes.has(c.id)) continue;
    for (const from of c.queuedBy) addEdge('explore_queue', from, c.id);
  }

  // 5. concepts (domain_term only)
  const terms = input.dictionary.filter((e): e is DomainTermEntry => e.kind === 'domain_term');
  const conceptByKey = new Map<string, DomainTermEntry>();
  for (const t of terms) for (const name of [t.canonicalTerm, ...t.aliases]) {
    const k = dictionaryKey(name);
    if (k && !conceptByKey.has(k)) conceptByKey.set(k, t);
  }
  const conceptEdges: Array<{ kind: GraphEdgeKind; from: string; entry: DomainTermEntry }> = [];
  if (includeConcepts) {
    const termIds = new Set(terms.map((t) => t.id));
    const wsIds = new Set<string>();
    for (const l of input.links) {
      const from = readByWorkspace.get(l.workspaceId);
      if (from && termIds.has(l.entryId)) {
        conceptEdges.push({ kind: 'shares_concept', from: from.id, entry: terms.find((t) => t.id === l.entryId)! });
        wsIds.add(`${l.workspaceId}|${l.entryId}`);
      }
    }
    for (const t of terms) for (const role of t.paperRoles) {
      const from = readByWorkspace.get(role.workspaceId);
      if (from && !wsIds.has(`${role.workspaceId}|${t.id}`)) conceptEdges.push({ kind: 'shares_concept', from: from.id, entry: t });
    }
    for (const q of queuedConcepts) {
      const t = conceptByKey.get(dictionaryKey(q.text));
      if (t) conceptEdges.push({ kind: 'explore_queue', from: q.from.id, entry: t });
    }
  }

  // 6. wikilinks: to a concept (term or alias), a read paper or a visible ghost (by title or arXiv id)
  const paperByTitle = new Map<string, string>();
  for (const n of nodes.values()) if (n.paper) {
    paperByTitle.set(normalizeTitle(n.paper.title), n.id);
    if (n.paper.arxivId) paperByTitle.set(normalizeArxivId(n.paper.arxivId).toLowerCase(), n.id);
  }
  for (const { workspaceId, targets } of input.wikilinks) {
    const from = readByWorkspace.get(workspaceId);
    if (!from) continue;
    for (const raw of targets) {
      const target = raw.split('|')[0].trim();
      const term = conceptByKey.get(dictionaryKey(target));
      if (term) {
        if (includeConcepts) conceptEdges.push({ kind: 'wikilink', from: from.id, entry: term });
        continue;
      }
      const paperId = paperByTitle.get(normalizeTitle(target)) ?? paperByTitle.get(normalizeArxivId(target).toLowerCase());
      if (paperId) addEdge('wikilink', from.id, paperId);
    }
  }

  for (const ce of conceptEdges) {
    const id = `concept:${ce.entry.id}`;
    if (!nodes.has(id)) {
      nodes.set(id, {
        id,
        kind: 'domain_concept',
        label: ce.entry.canonicalTerm,
        workspaceId: null,
        paperKey: null,
        entryId: ce.entry.id,
        paper: null,
        degree: 0,
        linkedReadPaperCount: 0,
        queuedForReading: false,
      });
    }
    addEdge(ce.kind, ce.from, id);
  }

  // concept nodes count the read papers they touch
  for (const e of edges.values()) {
    const target = nodes.get(e.target);
    const source = nodes.get(e.source);
    if (target?.kind === 'domain_concept' && source?.kind === 'read_paper') target.linkedReadPaperCount++;
    else if (source?.kind === 'domain_concept' && target?.kind === 'read_paper') source.linkedReadPaperCount++;
  }

  const edgeList = [...edges.values()];
  for (const e of edgeList) {
    nodes.get(e.source)!.degree++;
    nodes.get(e.target)!.degree++;
  }
  return { nodes: [...nodes.values()], edges: edgeList };
}

/** Neighbourhood of one read paper: nodes within `depth` hops (edges taken as undirected) and the edges between them. */
export function localGraph(graph: RelationGraph, workspaceId: string, depth: 1 | 2 = 1): RelationGraph {
  const start = graph.nodes.find((n) => n.kind === 'read_paper' && n.workspaceId === workspaceId);
  if (!start) return { nodes: [], edges: [] };
  const adj = new Map<string, string[]>();
  for (const e of graph.edges) {
    adj.set(e.source, [...(adj.get(e.source) ?? []), e.target]);
    adj.set(e.target, [...(adj.get(e.target) ?? []), e.source]);
  }
  const seen = new Set([start.id]);
  let frontier = [start.id];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const id of frontier) for (const n of adj.get(id) ?? []) if (!seen.has(n)) {
      seen.add(n);
      next.push(n);
    }
    frontier = next;
  }
  const edges = graph.edges.filter((e) => seen.has(e.source) && seen.has(e.target));
  const degree = new Map<string, number>();
  for (const e of edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  const nodes = graph.nodes.filter((n) => seen.has(n.id)).map((n) => ({ ...n, degree: degree.get(n.id) ?? 0 }));
  return { nodes, edges };
}
