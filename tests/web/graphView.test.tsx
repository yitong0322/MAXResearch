import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { GraphView } from '../../src/web/components/graph/GraphView';
import { LABEL, coCitedText, computeGraphLayout, cutLabel, estimateTextWidth, filterGraph, labelBlock, labelChars, labelPriority, neighborhood, nodeRadius, nodeRects, openableInput, placeLabels, type LabelItem, type Rect } from '../../src/web/utils/graphLayout';
import type { GraphNode, RelationGraph } from '../../src/shared/types';
import { createWorkspace, emptySnapshot, emptyPaperMeta } from '../../src/shared/factories';
import { api } from '../../src/web/api/client';
import { makeSampleSnapshot } from '../helpers';

vi.mock('../../src/web/api/client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/web/api/client')>();
  return {
    ...mod,
    api: {
      getLocalGraph: vi.fn(),
      getGlobalGraph: vi.fn(),
      getWorkspace: vi.fn(),
      openPaper: vi.fn(),
      scholarLookup: vi.fn(),
      ingest: vi.fn(async () => {}),
      listWorkspaces: vi.fn(async () => ({ workspaces: [] })),
      getPaperDictionary: vi.fn(async () => ({ items: [] })),
      listReadNext: vi.fn(async () => ({ items: [] })),
    },
  };
});

const mocked = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

const node = (n: Partial<GraphNode> & Pick<GraphNode, 'id' | 'kind' | 'label'>): GraphNode => ({
  workspaceId: null,
  paperKey: null,
  entryId: null,
  paper: null,
  degree: 1,
  linkedReadPaperCount: 0,
  queuedForReading: false,
  ...n,
});

function fakeGraph(): RelationGraph {
  return {
    nodes: [
      node({ id: 'paper:flash', kind: 'read_paper', label: 'FlashAttention', workspaceId: 'ws_sample', degree: 3 }),
      node({ id: 'paper:other', kind: 'read_paper', label: 'Longformer', workspaceId: 'ws_other', degree: 1 }),
      node({
        id: 'paper:ghost',
        kind: 'ghost_paper',
        label: 'Training deep nets with sublinear memory cost',
        paper: { ...emptyPaperMeta('Training deep nets with sublinear memory cost'), arxivId: '1604.06174' },
        linkedReadPaperCount: 2,
        queuedForReading: true,
      }),
      node({ id: 'concept:attn', kind: 'domain_concept', label: 'Self-Attention', entryId: 'term_attention' }),
    ],
    edges: [
      { id: 'e1', source: 'paper:flash', target: 'paper:ghost', kind: 'paper_relation', relation: 'cites' },
      { id: 'e2', source: 'paper:other', target: 'paper:ghost', kind: 'explore_queue', relation: null },
      { id: 'e3', source: 'paper:flash', target: 'concept:attn', kind: 'shares_concept', relation: null },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
  useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
  mocked.getLocalGraph.mockResolvedValue({ graph: fakeGraph() });
  mocked.getGlobalGraph.mockResolvedValue({ graph: fakeGraph() });
});

describe('graphLayout', () => {
  it('is deterministic and stays inside the canvas', () => {
    const a = computeGraphLayout(fakeGraph(), { width: 400, height: 300 });
    const b = computeGraphLayout(fakeGraph(), { width: 400, height: 300 });
    expect([...a.entries()]).toEqual([...b.entries()]);
    for (const p of a.values()) {
      expect(p.x).toBeGreaterThanOrEqual(24);
      expect(p.x).toBeLessThanOrEqual(376);
      expect(p.y).toBeGreaterThanOrEqual(24);
      expect(p.y).toBeLessThanOrEqual(276);
    }
    // linked nodes end up closer than unlinked ones on average
    const d = (x: string, y: string) => Math.hypot(a.get(x)!.x - a.get(y)!.x, a.get(x)!.y - a.get(y)!.y);
    expect(d('paper:flash', 'concept:attn')).toBeLessThan(d('paper:other', 'concept:attn'));
  });

  it('keeps the spot under every paper free, so its name always has somewhere to go', () => {
    for (const size of [{ width: 1400, height: 720 }, { width: 420, height: 560 }]) {
      const g: RelationGraph = {
        nodes: [
          node({ id: 'p1', kind: 'read_paper', label: 'Attention Is All You Need', workspaceId: 'w1', degree: 30 }),
          node({ id: 'p2', kind: 'read_paper', label: 'Can Active Memory Replace Attention?', workspaceId: 'w2', degree: 20 }),
        ],
        edges: [{ id: 'pp', source: 'p1', target: 'p2', kind: 'paper_relation', relation: 'cites' }],
      };
      const concepts = size.width > 600 ? 24 : 5;
      for (let i = 0; i < concepts; i++) {
        g.nodes.push(node({ id: `c${i}`, kind: 'domain_concept', label: `Concept ${i}` }));
        g.edges.push({ id: `c${i}`, source: i % 2 ? 'p1' : 'p2', target: `c${i}`, kind: 'shares_concept', relation: null });
      }
      for (let i = 0; i < 6; i++) {
        g.nodes.push(node({ id: `g${i}`, kind: 'ghost_paper', label: `A fairly long title of a cited paper number ${i}`, linkedReadPaperCount: 2 }));
        g.edges.push({ id: `g${i}a`, source: 'p1', target: `g${i}`, kind: 'paper_relation', relation: 'cites' });
        g.edges.push({ id: `g${i}b`, source: 'p2', target: `g${i}`, kind: 'paper_relation', relation: 'cites' });
      }
      const pos = computeGraphLayout(g, size);
      const touch = (a: Rect, b: Rect) => a.x < b.x + b.w - 0.5 && a.x + a.w > b.x + 0.5 && a.y < b.y + b.h - 0.5 && a.y + a.h > b.y + 0.5;
      const rooms = g.nodes
        .filter((n) => n.kind !== 'domain_concept')
        .map((n) => {
          const block = labelBlock(n, cutLabel(n.label, labelChars(n.kind, size.width)));
          const p = pos.get(n.id)!;
          return { id: n.id, x: p.x - block.w / 2, y: p.y + nodeRadius(n) + LABEL.gap, ...block };
        });
      const squares = g.nodes.map((n) => ({ id: n.id, x: pos.get(n.id)!.x - nodeRadius(n), y: pos.get(n.id)!.y - nodeRadius(n), w: 2 * nodeRadius(n), h: 2 * nodeRadius(n) }));
      for (const room of rooms) {
        expect(squares.filter((sq) => sq.id !== room.id && touch(sq, room)).map((sq) => sq.id)).toEqual([]);
        expect(rooms.filter((other) => other.id !== room.id && touch(other, room)).map((o) => o.id)).toEqual([]);
      }
    }
  });

  it('filters by node kind, finds one-hop neighbours, and picks an identifier to open', () => {
    const g = fakeGraph();
    const noConcepts = filterGraph(g, { read_paper: true, ghost_paper: true, domain_concept: false });
    expect(noConcepts.nodes.map((n) => n.id)).not.toContain('concept:attn');
    expect(noConcepts.edges.map((e) => e.id)).toEqual(['e1', 'e2']);
    const near = neighborhood(g, 'paper:ghost');
    expect([...near.nodes].sort()).toEqual(['paper:flash', 'paper:ghost', 'paper:other']);
    expect([...near.edges].sort()).toEqual(['e1', 'e2']);
    expect(openableInput(g.nodes[2])).toBe('1604.06174');
    expect(openableInput(g.nodes[3])).toBeNull();
  });
});

describe('graph labels', () => {
  const touch = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const item = (id: string, x: number, y: number, over: Partial<LabelItem> = {}): LabelItem => ({ id, x, y, r: 6, w: 80, h: 14, ...over });

  it('puts a label under its node, and moves it to another side when that spot is taken', () => {
    const a = item('a', 200, 100);
    const b = item('b', 200, 124); // sits right where a's label would go
    const slots = placeLabels([a, b], { width: 400, height: 300 }, nodeRects([a, b]));
    expect(slots.get('a')!.side).toBe('above');
    expect(slots.get('b')!.side).toBe('below');
  });

  it('never lets two labels overlap, cover a node or leave the canvas; what does not fit is left out', () => {
    const items: LabelItem[] = [];
    for (let i = 0; i < 40; i++) items.push(item(`n${i}`, 60 + (i % 8) * 34, 40 + Math.floor(i / 8) * 26));
    const bounds = { width: 360, height: 200 };
    const nodes = nodeRects(items);
    const slots = placeLabels(items, bounds, nodes);
    const placed = [...slots.values()];
    expect(placed.length).toBeGreaterThan(4);
    expect(placed.length).toBeLessThan(items.length); // 40 labels of 80 px cannot all fit in 360 x 200
    for (let i = 0; i < placed.length; i++) {
      const r = placed[i];
      expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= bounds.width && r.y + r.h <= bounds.height).toBe(true);
      expect(nodes.some((n) => touch(n, r))).toBe(false);
      for (let j = i + 1; j < placed.length; j++) expect(touch(r, placed[j])).toBe(false);
    }
    expect(slots.has('n0')).toBe(true); // earlier items win
  });

  it('beside a node, a name may sit a little lower or higher when the middle is taken', () => {
    const a = item('a', 100, 100, { awayX: 1 });
    const inTheWay = { x: 150, y: 84, w: 20, h: 14 }; // covers the middle and the upper spot on the right
    const slot = placeLabels([a], { width: 400, height: 300 }, [...nodeRects([a]), inTheWay]).get('a')!;
    expect(slot.side).toBe('right');
    expect(slot.y).toBe(100);
  });

  it('tries the side facing away from the neighbours first', () => {
    const bounds = { width: 600, height: 400 };
    expect(placeLabels([item('a', 300, 200, { awayX: 1, awayY: 0.1 })], bounds).get('a')!.side).toBe('right');
    expect(placeLabels([item('a', 300, 200, { awayX: -1, awayY: 0.1 })], bounds).get('a')!.side).toBe('left');
    expect(placeLabels([item('a', 300, 200, { awayX: 0.1, awayY: -1 })], bounds).get('a')!.side).toBe('above');
    expect(placeLabels([item('a', 300, 200)], bounds).get('a')!.side).toBe('below');
    // a label that would stick out of the canvas goes to a side where it fits
    expect(placeLabels([item('a', 580, 200, { awayX: 1 })], bounds).get('a')!.side).toBe('below');
    expect(placeLabels([item('a', 300, 390)], bounds).get('a')!.side).toBe('above');
  });

  it('says why a ghost paper is in the graph: how many read papers cite it, or that it was queued for reading', () => {
    const ghost = (linkedReadPaperCount: number, queuedForReading: boolean) => ({ kind: 'ghost_paper' as const, linkedReadPaperCount, queuedForReading });
    expect(coCitedText(ghost(3, false))).toBe('3 篇共引');
    expect(coCitedText(ghost(2, true))).toBe('2 篇共引');
    // one citing paper is not "co-cited": such a ghost is only here because the user queued it
    expect(coCitedText(ghost(1, true))).toBe('读后拓展');
    expect(coCitedText(ghost(0, true))).toBe('读后拓展');
    expect(coCitedText(ghost(1, false))).toBe('1 篇引用');
    expect(coCitedText({ kind: 'read_paper', linkedReadPaperCount: 2, queuedForReading: false })).toBeNull();
  });

  it('estimates CJK as full width and orders labels: open paper, read papers, most co-cited ghosts, concepts', () => {
    expect(estimateTextWidth('注意力', 12)).toBe(36);
    expect(estimateTextWidth('Attention', 12)).toBeGreaterThan(40);
    expect(estimateTextWidth('Attention', 12)).toBeLessThan(70);
    const g = fakeGraph();
    g.nodes.push(node({ id: 'paper:ghost2', kind: 'ghost_paper', label: 'Adam', linkedReadPaperCount: 3 }));
    expect(labelPriority(g.nodes, 'ws_other').map((n) => n.id)).toEqual(['paper:other', 'paper:flash', 'paper:ghost2', 'paper:ghost', 'concept:attn']);
  });

  it('keyword filter keeps matching nodes and the papers they hang on', () => {
    const all = { read_paper: true, ghost_paper: true, domain_concept: true };
    const byConcept = filterGraph(fakeGraph(), all, { keyword: 'self-att' });
    expect(byConcept.nodes.map((n) => n.id).sort()).toEqual(['concept:attn', 'paper:flash']);
    expect(byConcept.edges.map((e) => e.id)).toEqual(['e3']);
    const byPaper = filterGraph(fakeGraph(), all, { keyword: 'LONGFORMER' });
    expect(byPaper.nodes.map((n) => n.id).sort()).toEqual(['paper:ghost', 'paper:other']);
    expect(filterGraph(fakeGraph(), all, { keyword: '  ' }).nodes.length).toBe(4);
    expect(filterGraph(fakeGraph(), all, { keyword: 'no such thing' }).nodes).toEqual([]);
  });

  it('can keep only the concepts that connect things: shared by two read papers or linked by hand', () => {
    const all = { read_paper: true, ghost_paper: true, domain_concept: true };
    const g = fakeGraph();
    g.nodes.push(node({ id: 'concept:shared', kind: 'domain_concept', label: 'KV-Cache', entryId: 't2', linkedReadPaperCount: 2 }));
    g.nodes.push(node({ id: 'concept:linked', kind: 'domain_concept', label: 'IO-Awareness', entryId: 't3', linkedReadPaperCount: 1 }));
    g.edges.push({ id: 'w1', source: 'paper:other', target: 'concept:linked', kind: 'wikilink', relation: null });
    const ids = filterGraph(g, all, { sharedConceptsOnly: true }).nodes.map((n) => n.id);
    expect(ids).toContain('concept:shared');
    expect(ids).toContain('concept:linked');
    expect(ids).not.toContain('concept:attn'); // only FlashAttention uses it
    expect(ids).toContain('paper:ghost');
  });

  it('slides a label sideways to keep it inside the canvas, but never off its node', () => {
    const bounds = { width: 300, height: 200 };
    const edge = placeLabels([item('a', 290, 60, { w: 120 })], bounds).get('a')!;
    expect(edge.side).toBe('below');
    expect(edge.x + edge.w).toBeLessThanOrEqual(300);
    expect(edge.x + edge.w).toBeGreaterThanOrEqual(290 - 6); // still reaches under the node
  });
});

describe('GraphView', () => {
  it('renders the local graph with node styles and re-fetches for 2 degrees', async () => {
    const { container } = render(<GraphView />);
    expect(container).toBeEmptyDOMElement();
    act(() => useWorkspaceStore.getState().setGraphView('local'));
    // the side panel starts with the concepts that connect things; the one only this paper uses is a click away
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(3));
    expect(container.querySelector('[data-node-id="concept:attn"]')).toBeNull();
    expect(screen.getByText('（另有 1 个单篇独有）')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /只看共享概念/ }));
    expect(container.querySelectorAll('[data-node-id]').length).toBe(4);
    expect(mocked.getLocalGraph).toHaveBeenCalledWith('ws_sample', 1);
    const ghost = container.querySelector('[data-node-id="paper:ghost"]')!;
    expect(ghost.querySelector('circle')!.getAttribute('stroke-dasharray')).toBe('4 3');
    expect(ghost).toHaveTextContent('2 篇共引');
    const read = container.querySelector('[data-node-id="paper:flash"] circle')!;
    expect(read.getAttribute('fill')).toBe('var(--sk-blue-solid)');
    expect(read.getAttribute('stroke')).toBe('var(--sk-ink)'); // current paper is outlined
    // a read-next link stands out: dashed, in the colour of the "queued" dot
    expect(container.querySelector('[data-edge-id="e2"]')!.getAttribute('stroke-dasharray')).toBe('4 4');
    expect(container.querySelector('[data-edge-id="e2"]')!.getAttribute('stroke')).toBe('var(--sk-orange-solid)');
    expect(container.querySelector('[data-edge-id="e1"]')!.getAttribute('stroke')).toBe('var(--sk-border)');

    fireEvent.click(screen.getByRole('radio', { name: '2 度关系' }));
    await waitFor(() => expect(mocked.getLocalGraph).toHaveBeenLastCalledWith('ws_sample', 2));
  });

  it('highlights the one-hop neighbourhood on hover and filters by type', async () => {
    act(() => useWorkspaceStore.getState().setGraphView('local'));
    const { container } = render(<GraphView />);
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(3));
    fireEvent.click(screen.getByRole('checkbox', { name: /只看共享概念/ }));
    fireEvent.mouseEnter(container.querySelector('[data-node-id="paper:ghost"]')!);
    expect(container.querySelector('[data-node-id="paper:other"]')!.getAttribute('opacity')).toBe('1');
    expect(container.querySelector('[data-node-id="concept:attn"]')!.getAttribute('opacity')).toBe('0.18');
    expect(container.querySelector('[data-edge-id="e1"]')!.getAttribute('stroke')).toBe('var(--sk-blue-solid)');
    fireEvent.mouseLeave(container.querySelector('[data-node-id="paper:ghost"]')!);

    fireEvent.click(screen.getByRole('checkbox', { name: '专业概念' }));
    expect(container.querySelector('[data-node-id="concept:attn"]')).toBeNull();
  });

  it('switches workspace on a read paper and opens a ghost paper as a new workspace', async () => {
    const other = emptySnapshot(createWorkspace('Longformer'));
    other.workspace.id = 'ws_other';
    mocked.getWorkspace.mockResolvedValue({ snapshot: other });
    act(() => useWorkspaceStore.getState().setGraphView('global'));
    const { container } = render(<GraphView />);
    expect(screen.getByRole('dialog', { name: '全局关系图谱' })).toBeInTheDocument();
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(4));
    expect(mocked.getGlobalGraph).toHaveBeenCalledWith({ includeConcepts: true });

    fireEvent.click(container.querySelector('[data-node-id="paper:other"]')!);
    await waitFor(() => expect(useWorkspaceStore.getState().snapshot!.workspace.id).toBe('ws_other'));
    expect(useWorkspaceStore.getState().ui.graphView).toBeNull();

    const opened = emptySnapshot(createWorkspace('Training deep nets'));
    mocked.openPaper.mockResolvedValue({ source: { id: 'src_new' }, workspace: opened.workspace, snapshot: opened, counts: {} });
    act(() => useWorkspaceStore.getState().setGraphView('global'));
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(4));
    fireEvent.click(container.querySelector('[data-node-id="paper:ghost"]')!);
    await waitFor(() => expect(mocked.openPaper).toHaveBeenCalledWith({ input: '1604.06174', parentFolderId: null }));
    await waitFor(() => expect(mocked.ingest).toHaveBeenCalledWith(opened.workspace.id, 'src_new', expect.any(Function), expect.any(AbortSignal)));
  });

  it('a read paper in the global graph, while the open document cannot be saved: stays on the graph and says why', async () => {
    configureWorkspaceStore({ save: vi.fn(async () => Promise.reject(new Error('disk full'))), saveDebounceMs: 10_000 });
    act(() => useWorkspaceStore.getState().setGraphView('global'));
    const { container } = render(<GraphView />);
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(4));
    act(() => useWorkspaceStore.getState().setBilingualGlobal(true)); // a change the server will not take
    fireEvent.click(container.querySelector('[data-node-id="paper:other"]')!);
    expect(await screen.findByText(/「FlashAttention」有改动没能保存，所以没有切换/)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '全局关系图谱' })).toBeInTheDocument();
    expect(useWorkspaceStore.getState().snapshot!.workspace.id).toBe('ws_sample');
    expect(mocked.getWorkspace).not.toHaveBeenCalled();
  });

  it('the paper that is already open, clicked in the global graph: the graph closes and nothing is read again', async () => {
    act(() => useWorkspaceStore.getState().setGraphView('global'));
    const { container } = render(<GraphView />);
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(4));
    fireEvent.click(container.querySelector('[data-node-id="paper:flash"]')!);
    await waitFor(() => expect(useWorkspaceStore.getState().ui.graphView).toBeNull());
    expect(mocked.getWorkspace).not.toHaveBeenCalled();
    expect(useWorkspaceStore.getState().snapshot!.workspace.id).toBe('ws_sample');
  });

  it('looks a ghost paper up by title when its reference carries no arXiv id or DOI, then opens it', async () => {
    const g = fakeGraph();
    g.nodes[2] = { ...g.nodes[2], paper: { ...emptyPaperMeta('Training deep nets with sublinear memory cost'), authors: ['Tianqi Chen'], year: 2016 } };
    mocked.getGlobalGraph.mockResolvedValue({ graph: g });
    const found = { ...emptyPaperMeta('Training Deep Nets with Sublinear Memory Cost'), arxivId: '1604.06174' };
    mocked.scholarLookup.mockResolvedValue({ paper: { meta: found, verificationStatus: 'verified', retracted: false, correctionNotice: null, matchedBy: 'arxiv', citationCount: null, fetchedAt: '2026-12-18T00:00:00.000Z' } });
    const opened = emptySnapshot(createWorkspace('Training deep nets'));
    mocked.openPaper.mockResolvedValue({ source: { id: 'src_new' }, workspace: opened.workspace, snapshot: opened, counts: {} });
    act(() => useWorkspaceStore.getState().setGraphView('global'));
    const { container } = render(<GraphView />);
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(4));
    fireEvent.click(container.querySelector('[data-node-id="paper:ghost"]')!);
    expect(mocked.scholarLookup).toHaveBeenCalledWith({ title: 'Training deep nets with sublinear memory cost', authors: ['Tianqi Chen'], year: 2016 });
    expect(screen.getByRole('status')).toHaveTextContent('正在学术库里查找');
    await waitFor(() => expect(mocked.openPaper).toHaveBeenCalledWith({ input: '1604.06174', parentFolderId: null }));
    expect(useWorkspaceStore.getState().ui.graphView).toBeNull();
  });

  it('says so, and opens nothing, when the scholar databases do not know a ghost paper', async () => {
    const g = fakeGraph();
    g.nodes[2] = { ...g.nodes[2], paper: emptyPaperMeta('Training deep nets with sublinear memory cost') };
    mocked.getGlobalGraph.mockResolvedValue({ graph: g });
    mocked.scholarLookup.mockResolvedValue({
      // an unverified answer may echo identifiers from the reference list; they must not be trusted to open a paper
      paper: { meta: { ...emptyPaperMeta('Training deep nets'), arxivId: '9999.99999' }, verificationStatus: 'unverified_context_only', retracted: false, correctionNotice: null, matchedBy: null, citationCount: null, fetchedAt: '2026-12-18T00:00:00.000Z' },
    });
    act(() => useWorkspaceStore.getState().setGraphView('global'));
    const { container } = render(<GraphView />);
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(4));
    fireEvent.click(container.querySelector('[data-node-id="paper:ghost"]')!);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('没有查到'));
    expect(mocked.openPaper).not.toHaveBeenCalled();
    expect(useWorkspaceStore.getState().ui.graphView).toBe('global');
  });

  it('leaves out labels that would pile up, shows them on hover, and spreads the nodes when zooming in', async () => {
    const g: RelationGraph = { nodes: [node({ id: 'paper:flash', kind: 'read_paper', label: 'FlashAttention', workspaceId: 'ws_sample', degree: 60 })], edges: [] };
    for (let i = 0; i < 60; i++) {
      g.nodes.push(node({ id: `concept:${i}`, kind: 'domain_concept', label: `A fairly long concept name number ${i}`, entryId: `term_${i}` }));
      g.edges.push({ id: `c${i}`, source: 'paper:flash', target: `concept:${i}`, kind: 'shares_concept', relation: null });
    }
    mocked.getLocalGraph.mockResolvedValue({ graph: g });
    act(() => useWorkspaceStore.getState().setGraphView('local'));
    const { container } = render(<GraphView />);
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(1));
    fireEvent.click(screen.getByRole('checkbox', { name: /只看共享概念/ }));
    expect(container.querySelectorAll('[data-node-id]').length).toBe(61);
    const nodes = [...container.querySelectorAll('[data-node-id]')];
    const labelled = nodes.filter((n) => n.querySelector('text'));
    expect(labelled.length).toBeGreaterThan(2);
    expect(labelled.length).toBeLessThan(61);
    expect(container.querySelector('[data-node-id="paper:flash"]')).toHaveTextContent('FlashAttention'); // papers come first
    const bare = nodes.find((n) => !n.querySelector('text'))!;
    fireEvent.mouseEnter(bare);
    expect(bare.querySelector('text')).not.toBeNull();
    fireEvent.mouseLeave(bare);

    const at = (id: string) => /translate\(([-\d.]+) ([-\d.]+)\)/.exec(container.querySelector(`[data-node-id="${id}"]`)!.getAttribute('transform')!)!.slice(1).map(Number);
    const gap = () => Math.hypot(at('concept:0')[0] - at('concept:30')[0], at('concept:0')[1] - at('concept:30')[1]);
    const before = gap();
    fireEvent.click(screen.getByRole('button', { name: '放大' }));
    expect(gap()).toBeGreaterThan(before * 1.2);
    fireEvent.click(screen.getByRole('button', { name: '复位视图' }));
    expect(gap()).toBeCloseTo(before, 5);
  });

  it('drags the picture around, also when the drag starts on a node, and a drag does not count as a click', async () => {
    const opened = emptySnapshot(createWorkspace('Training deep nets'));
    mocked.openPaper.mockResolvedValue({ source: { id: 'src_new' }, workspace: opened.workspace, snapshot: opened, counts: {} });
    act(() => useWorkspaceStore.getState().setGraphView('global'));
    const { container } = render(<GraphView />);
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(4));
    const ghost = () => container.querySelector('[data-node-id="paper:ghost"]')!;
    const at = (id: string) => /translate\(([-\d.]+) ([-\d.]+)\)/.exec(container.querySelector(`[data-node-id="${id}"]`)!.getAttribute('transform')!)!.slice(1).map(Number);
    const [gx, gy] = at('paper:ghost');
    const [fx, fy] = at('paper:flash');

    fireEvent.pointerDown(ghost(), { button: 0, buttons: 1, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(ghost(), { buttons: 1, clientX: 160, clientY: 130, pointerId: 1 });
    fireEvent.pointerUp(ghost(), { clientX: 160, clientY: 130, pointerId: 1 });
    fireEvent.click(ghost());
    expect(at('paper:ghost')[0]).toBeCloseTo(gx + 60, 5);
    expect(at('paper:ghost')[1]).toBeCloseTo(gy + 30, 5);
    expect(at('paper:flash')[0]).toBeCloseTo(fx + 60, 5);
    expect(at('paper:flash')[1]).toBeCloseTo(fy + 30, 5);
    expect(mocked.openPaper).not.toHaveBeenCalled();
    expect(useWorkspaceStore.getState().ui.graphView).toBe('global');

    // moving without a button held does nothing
    fireEvent.pointerMove(ghost(), { buttons: 0, clientX: 300, clientY: 300, pointerId: 1 });
    expect(at('paper:ghost')[0]).toBeCloseTo(gx + 60, 5);

    // a press that hardly moves is still a click
    fireEvent.pointerDown(ghost(), { button: 0, buttons: 1, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(ghost(), { buttons: 1, clientX: 101, clientY: 101, pointerId: 1 });
    fireEvent.pointerUp(ghost(), { clientX: 101, clientY: 101, pointerId: 1 });
    fireEvent.click(ghost());
    await waitFor(() => expect(mocked.openPaper).toHaveBeenCalledWith({ input: '1604.06174', parentFolderId: null }));
  });

  it('filters the graph by keyword', async () => {
    act(() => useWorkspaceStore.getState().setGraphView('global'));
    const { container } = render(<GraphView />);
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(4));
    fireEvent.change(screen.getByRole('searchbox', { name: '按关键词筛选图谱' }), { target: { value: 'self' } });
    expect([...container.querySelectorAll('[data-node-id]')].map((n) => n.getAttribute('data-node-id')).sort()).toEqual(['concept:attn', 'paper:flash']);
    fireEvent.change(screen.getByRole('searchbox', { name: '按关键词筛选图谱' }), { target: { value: 'zzz' } });
    expect(screen.getByText('没有名字里带「zzz」的节点。')).toBeInTheDocument();
  });

  it('opens a concept in the global dictionary', async () => {
    act(() => useWorkspaceStore.getState().setGraphView('local'));
    const { container } = render(<GraphView />);
    await waitFor(() => expect(container.querySelectorAll('[data-node-id]').length).toBe(3));
    fireEvent.click(screen.getByRole('checkbox', { name: /只看共享概念/ }));
    fireEvent.keyDown(container.querySelector('[data-node-id="concept:attn"]')!, { key: 'Enter' });
    expect(useWorkspaceStore.getState().ui.dictionaryDrawer).toEqual({ scope: 'global', tab: 'domain_term', entryId: 'term_attention' });
    expect(useWorkspaceStore.getState().ui.graphView).toBeNull();
  });
});
