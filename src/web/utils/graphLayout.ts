// Relation graph helpers: d3-force layout, type filters, one-hop neighbourhoods and node styling.
// Pure functions: the layout runs the simulation synchronously for a fixed number of ticks, so the same graph always
// lands in the same place (no animation loop to tear down, easy to test).
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';
import type { GraphEdge, GraphNode, GraphNodeKind, RelationGraph, XY } from '../../shared/types';

export interface GraphLayoutOptions {
  width: number;
  height: number;
  /** Simulation ticks. */
  iterations?: number;
  /** Many-body strength (negative = repel). "力导向参数微调". */
  charge?: number;
  linkDistance?: number;
}

interface SimNode extends SimulationNodeDatum {
  id: string;
  r: number;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  /** A link to a concept (shorter than a link between two papers). */
  short: boolean;
}

/** Node radius: read papers grow a little with their degree, concepts stay small dots. */
export function nodeRadius(node: Pick<GraphNode, 'kind' | 'degree'>): number {
  if (node.kind === 'domain_concept') return 6;
  const base = node.kind === 'read_paper' ? 14 : 11;
  return base + Math.min(10, Math.sqrt(Math.max(0, node.degree)) * 2);
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------------------
// Label metrics. Only used to reserve room for names: the sizes mirror --sk-font-caption (papers) and
// --sk-font-mini (concepts, "N 篇共引"); the text itself is styled with those variables.
// ---------------------------------------------------------------------------

export const LABEL = { paperFont: 13, smallFont: 11, paperLine: 17, smallLine: 14, pad: 3, gap: 5 } as const;

/** Rough width of a label, to lay labels out without measuring the DOM (CJK is full width, capitals are wide). */
export function estimateTextWidth(text: string, fontSize: number): number {
  let em = 0;
  for (const ch of text) {
    if (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch)) em += 1;
    else if (/[A-Z@%&]|[mw]/.test(ch)) em += 0.74;
    else if (/[ijlft.,:;'|!()\s-]/.test(ch)) em += 0.32;
    else em += 0.56;
  }
  return em * fontSize;
}

export const cutLabel = (label: string, max: number) => (label.length > max ? `${label.slice(0, max - 2)}…` : label);

/** How many characters of a name fit by default: fewer in the narrow side panel, where ghost titles are the longest. */
export function labelChars(kind: GraphNodeKind, canvasWidth: number): number {
  if (canvasWidth >= 600) return 36;
  return kind === 'ghost_paper' ? 22 : 26;
}

/** The line under a ghost paper's title that says why it is in the graph: "N 篇共引" when several read
 * papers cite it, "读后拓展" when it is only here because the user queued it. */
export function coCitedText(node: Pick<GraphNode, 'kind' | 'linkedReadPaperCount' | 'queuedForReading'>): string | null {
  if (node.kind !== 'ghost_paper') return null;
  if (node.linkedReadPaperCount >= 2) return `${node.linkedReadPaperCount} 篇共引`;
  if (node.queuedForReading) return '读后拓展';
  return node.linkedReadPaperCount > 0 ? `${node.linkedReadPaperCount} 篇引用` : null;
}

/** Size of the block a node's name takes (one line, two for a ghost paper with the line above). */
export function labelBlock(node: Pick<GraphNode, 'kind' | 'linkedReadPaperCount' | 'queuedForReading'>, text: string): { w: number; h: number } {
  const paper = node.kind !== 'domain_concept';
  const count = coCitedText(node);
  return {
    w: Math.max(estimateTextWidth(text, paper ? LABEL.paperFont : LABEL.smallFont), count ? estimateTextWidth(count, LABEL.smallFont) : 0) + LABEL.pad * 2,
    h: (paper ? LABEL.paperLine : LABEL.smallLine) + (count ? LABEL.smallLine : 0),
  };
}

/** A paper and the room under it where its name goes. */
interface Footprint {
  node: SimNode;
  halfW: number;
  /** Height of the name block (it starts LABEL.gap under the circle). */
  h: number;
}

/**
 * Keeps the spot under every paper free: other nodes are pushed out of it, and two papers are pushed apart until
 * their names no longer overlap. Without it the concepts fan out all around a paper and its own name has nowhere
 * to go. Applied as velocity nudges like d3's collide; `settle` does the same on positions after the last tick.
 */
function labelRoom(prints: Footprint[], all: SimNode[]) {
  const top = (f: Footprint) => f.node.y! + f.node.r + LABEL.gap;
  const apply = (move: (n: SimNode, dx: number, dy: number) => void, share: number) => {
    for (const f of prints) {
      for (const n of all) {
        if (n === f.node) continue;
        const left = f.node.x! - f.halfW - n.r;
        const right = f.node.x! + f.halfW + n.r;
        const up = top(f) - n.r;
        const down = top(f) + f.h + n.r;
        if (n.x! <= left || n.x! >= right || n.y! <= up || n.y! >= down) continue;
        // leave through the nearest of the three open sides (above the name is the paper itself)
        const toLeft = n.x! - left;
        const toRight = right - n.x!;
        const toDown = down - n.y!;
        const m = Math.min(toLeft, toRight, toDown);
        if (m === toDown) move(n, 0, toDown * share);
        else if (m === toLeft) move(n, -toLeft * share, 0);
        else move(n, toRight * share, 0);
      }
    }
    for (let i = 0; i < prints.length; i++) {
      for (let j = i + 1; j < prints.length; j++) {
        const a = prints[i];
        const b = prints[j];
        const ox = Math.min(a.node.x! + a.halfW, b.node.x! + b.halfW) - Math.max(a.node.x! - a.halfW, b.node.x! - b.halfW);
        const oy = Math.min(top(a) + a.h, top(b) + b.h) - Math.max(a.node.y! - a.node.r, b.node.y! - b.node.r);
        if (ox <= 0 || oy <= 0) continue;
        if (ox < oy) {
          const dir = a.node.x! <= b.node.x! ? -1 : 1;
          move(a.node, (dir * ox * share) / 2, 0);
          move(b.node, (-dir * ox * share) / 2, 0);
        } else {
          const dir = a.node.y! <= b.node.y! ? -1 : 1;
          move(a.node, 0, (dir * oy * share) / 2);
          move(b.node, 0, (-dir * oy * share) / 2);
        }
      }
    }
  };
  return {
    force: () => apply((n, dx, dy) => ((n.vx = (n.vx ?? 0) + dx), (n.vy = (n.vy ?? 0) + dy)), 0.5),
    settle: () => {
      // a push can land a node in the next name's spot, so repeat until nothing moves (a chain settles in a few passes)
      for (let pass = 0; pass < 40; pass++) {
        let moved = false;
        apply((n, dx, dy) => {
          n.x = n.x! + dx;
          n.y = n.y! + dy;
          moved ||= Math.abs(dx) + Math.abs(dy) > 0.01;
        }, 1);
        if (!moved) break;
      }
    },
  };
}

/** Deterministic seed positions on a circle so layouts do not depend on Math.random. */
function seed(nodes: GraphNode[], width: number, height: number): SimNode[] {
  const n = Math.max(1, nodes.length);
  const r = Math.min(width, height) / 3;
  return nodes.map((node, i) => ({
    id: node.id,
    r: nodeRadius(node),
    x: width / 2 + r * Math.cos((2 * Math.PI * i) / n),
    y: height / 2 + r * Math.sin((2 * Math.PI * i) / n),
  }));
}

export function computeGraphLayout(graph: RelationGraph, options: GraphLayoutOptions): Map<string, XY> {
  const { width, height } = options;
  const nodes = seed(graph.nodes, width, height);
  const ids = new Set(nodes.map((n) => n.id));
  const concepts = new Set(graph.nodes.filter((n) => n.kind === 'domain_concept').map((n) => n.id));
  const links: SimLink[] = graph.edges
    .filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target)
    .map((e) => ({ source: e.source, target: e.target, short: concepts.has(e.source) || concepts.has(e.target) }));
  const linkDistance = options.linkDistance ?? 90;
  const prints: Footprint[] = graph.nodes.flatMap((n, i) => {
    if (n.kind === 'domain_concept') return [];
    const block = labelBlock(n, cutLabel(n.label, labelChars(n.kind, width)));
    // a little wider and taller than the name, so that a neighbour resting against the spot does not count as on it
    return [{ node: nodes[i], halfW: Math.max(block.w / 2, nodes[i].r) + 2, h: block.h + 3 }];
  });
  const room = labelRoom(prints, nodes);
  // The canvas as a wall: a node may not leave it, and neither may the name under a paper. Applied on every tick,
  // so the other forces arrange the graph inside the canvas instead of being cut off at its edge afterwards.
  const print = new Map(prints.map((f) => [f.node, f]));
  const wall = 18;
  // A paper with a fan of concepts around it stays a fan's length away from the wall: pressed against it, the
  // concepts on that side would line up along the wall with no room for their names.
  const fan = new Map<string, number>();
  for (const l of links) {
    if (!l.short) continue;
    for (const id of [l.source as string, l.target as string]) if (!concepts.has(id)) fan.set(id, (fan.get(id) ?? 0) + 1);
  }
  const charge = options.charge ?? -260;
  // how far a fan reaches: its link length, plus what the repulsion between its concepts stretches it by
  const fanRoom = (n: SimNode) => (linkDistance * 0.85 + 0.2 * Math.abs(charge)) * Math.min(1, (fan.get(n.id) ?? 0) / 6);
  const keepInside = () => {
    for (const n of nodes) {
      const f = print.get(n);
      const reach = n.r + wall + fanRoom(n);
      const side = Math.max((f?.halfW ?? n.r) + wall, reach);
      const loX = Math.min(side, width / 2);
      const hiX = Math.max(width - side, width / 2);
      const loY = Math.min(reach, height / 2);
      const hiY = Math.max(height - Math.max(reach, n.r + wall + (f ? LABEL.gap + f.h : 0)), height / 2);
      if (n.x! < loX) (n.x = loX), (n.vx = Math.max(0, n.vx ?? 0));
      else if (n.x! > hiX) (n.x = hiX), (n.vx = Math.min(0, n.vx ?? 0));
      if (n.y! < loY) (n.y = loY), (n.vy = Math.max(0, n.vy ?? 0));
      else if (n.y! > hiY) (n.y = hiY), (n.vy = Math.min(0, n.vy ?? 0));
    }
  };
  const sim = forceSimulation<SimNode>(nodes)
    // concepts stay close to their paper; papers keep further apart, which leaves room for their names
    .force('link', forceLink<SimNode, SimLink>(links).id((d) => d.id).distance((l) => (l.short ? linkDistance * 0.85 : linkDistance * 1.7)))
    .force('charge', forceManyBody<SimNode>().strength(charge))
    .force('collide', forceCollide<SimNode>().radius((d) => d.r + 10))
    .force('labels', room.force)
    .force('walls', keepInside)
    .force('center', forceCenter(width / 2, height / 2))
    // pull harder along the short side, so the graph spreads along the long one and fills a wide screen
    .force('x', forceX<SimNode>(width / 2).strength(0.04 * clamp(height / width, 0.6, 1.6)))
    .force('y', forceY<SimNode>(height / 2).strength(0.04 * clamp(width / height, 0.6, 1.6)))
    .stop();
  const ticks = options.iterations ?? 300;
  for (let i = 0; i < ticks; i++) sim.tick();
  room.settle();

  // Centre the picture, names included (the forces centre the average node, which leaves a lopsided graph
  // pressed against one edge). A shift only, so the spots kept free for names stay free.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    const f = print.get(n);
    minX = Math.min(minX, n.x! - (f?.halfW ?? n.r));
    maxX = Math.max(maxX, n.x! + (f?.halfW ?? n.r));
    minY = Math.min(minY, n.y! - n.r);
    maxY = Math.max(maxY, n.y! + n.r + (f ? LABEL.gap + f.h : 0));
  }
  // towards the middle, but never so far that the other side leaves the canvas
  const shift = (lo: number, hi: number, size: number) => {
    const middle = size / 2 - (lo + hi) / 2;
    return wall - lo <= size - wall - hi ? clamp(middle, wall - lo, size - wall - hi) : middle;
  };
  const dx = nodes.length ? shift(minX, maxX, width) : 0;
  const dy = nodes.length ? shift(minY, maxY, height) : 0;

  const pad = 24;
  const out = new Map<string, XY>();
  for (const n of nodes) out.set(n.id, { x: clamp(n.x! + dx, pad, width - pad), y: clamp(n.y! + dy, pad, height - pad) });
  return out;
}

export type GraphKindFilter = Record<GraphNodeKind, boolean>;

export interface GraphFilterOptions {
  /** keyword filter. */
  keyword?: string;
  /** Keep only the concepts that connect things: shared by two read papers, or linked by hand with [[...]]. */
  sharedConceptsOnly?: boolean;
}

/** A concept that only one paper uses says nothing about how papers relate; these are the ones that do. */
export function sharedConceptIds(graph: RelationGraph): Set<string> {
  const out = new Set(graph.nodes.filter((n) => n.kind === 'domain_concept' && n.linkedReadPaperCount >= 2).map((n) => n.id));
  for (const e of graph.edges) if (e.kind === 'wikilink') (out.add(e.source), out.add(e.target));
  return out;
}

/** filters: keep nodes of the enabled kinds (and, optionally, of a keyword / the shared concepts) and the edges
 * between kept nodes. `language_vocab` never appears here: the server builds the graph without it. */
export function filterGraph(graph: RelationGraph, kinds: GraphKindFilter, options: GraphFilterOptions = {}): RelationGraph {
  let nodes = graph.nodes.filter((n) => kinds[n.kind]);
  if (options.sharedConceptsOnly) {
    const shared = sharedConceptIds(graph);
    nodes = nodes.filter((n) => n.kind !== 'domain_concept' || shared.has(n.id));
  }
  const word = (options.keyword ?? '').trim().toLowerCase();
  if (word) {
    // keyword filter: the nodes whose name holds the keyword, plus the papers they hang on
    const hit = new Set(nodes.filter((n) => n.label.toLowerCase().includes(word)).map((n) => n.id));
    const paper = new Set(nodes.filter((n) => n.kind !== 'domain_concept').map((n) => n.id));
    const keep = new Set(hit);
    for (const e of graph.edges) {
      if (hit.has(e.source) && paper.has(e.target)) keep.add(e.target);
      if (hit.has(e.target) && paper.has(e.source)) keep.add(e.source);
    }
    nodes = nodes.filter((n) => keep.has(n.id));
  }
  const ids = new Set(nodes.map((n) => n.id));
  return { nodes, edges: graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
}

// ---------------------------------------------------------------------------
// Labels: every node has a name, but drawn all at once they pile on top of each other. Labels are placed one by
// one in order of importance, each on the first side of its node where it covers no node and no earlier label;
// a label with no free side is left out (the view shows it on hover, or once the user zooms in).
// ---------------------------------------------------------------------------

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelItem {
  id: string;
  /** Node centre and radius, in the same space as `bounds`. */
  x: number;
  y: number;
  r: number;
  /** Size of the label block. */
  w: number;
  h: number;
  /** Direction pointing away from the node's neighbours: that side is tried first. */
  awayX?: number;
  awayY?: number;
}

export type LabelSide = 'below' | 'above' | 'right' | 'left';
export interface LabelSlot extends Rect {
  side: LabelSide;
}

const rectsTouch = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** The square around each node, as obstacles for labels. */
export const nodeRects = (items: Array<Pick<LabelItem, 'x' | 'y' | 'r'>>): Rect[] => items.map((n) => ({ x: n.x - n.r, y: n.y - n.r, w: 2 * n.r, h: 2 * n.r }));

/** The label's box on one side of its node. Under / over a node it may slide sideways to stay inside the canvas
 * (so nodes near the edge keep their name), as long as it still sits under / over the node. */
function slotRect(it: LabelItem, side: LabelSide, bounds: { width: number; height: number }): Rect {
  if (side === 'below' || side === 'above') {
    const centred = it.x - it.w / 2;
    const inside = Math.max(0, Math.min(bounds.width - it.w, centred));
    const x = Math.max(it.x + it.r - it.w, Math.min(it.x - it.r, inside));
    return { x, y: side === 'below' ? it.y + it.r + LABEL.gap : it.y - it.r - LABEL.gap - it.h, w: it.w, h: it.h };
  }
  return { x: side === 'right' ? it.x + it.r + LABEL.gap : it.x - it.r - LABEL.gap - it.w, y: it.y - it.h / 2, w: it.w, h: it.h };
}

/** Every spot to try on one side: beside a node the name may also sit a little lower or higher than its centre. */
function slotRects(it: LabelItem, side: LabelSide, bounds: { width: number; height: number }): Rect[] {
  const rect = slotRect(it, side, bounds);
  if (side === 'below' || side === 'above') return [rect];
  return [rect, { ...rect, y: it.y }, { ...rect, y: it.y - it.h }];
}

function sideOrder(it: LabelItem): LabelSide[] {
  const ax = it.awayX ?? 0;
  const ay = it.awayY ?? 0;
  if (Math.abs(ax) > Math.abs(ay) * 1.2) return ax > 0 ? ['right', 'below', 'above', 'left'] : ['left', 'below', 'above', 'right'];
  return ay < 0 ? ['above', 'below', 'right', 'left'] : ['below', 'above', 'right', 'left'];
}

/** Place labels greedily in the given order. `taken` holds what they must not cover (node squares, labels already
 * on screen); it is not modified. Items whose label has no free side inside `bounds` are missing from the result. */
export function placeLabels(items: LabelItem[], bounds: { width: number; height: number }, taken: Rect[] = []): Map<string, LabelSlot> {
  const busy = [...taken];
  const out = new Map<string, LabelSlot>();
  for (const it of items) {
    const spots = sideOrder(it).flatMap((side) => slotRects(it, side, bounds).map((rect) => ({ side, rect })));
    const free = spots.find(({ rect }) => rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= bounds.width && rect.y + rect.h <= bounds.height && !busy.some((b) => rectsTouch(b, rect)));
    if (!free) continue;
    busy.push(free.rect);
    out.set(it.id, { ...free.rect, side: free.side });
  }
  return out;
}

/** Label order: the open paper, the other read papers, ghost papers by how many papers cite them, then concepts. */
export function labelPriority(nodes: GraphNode[], currentWorkspaceId: string | null): GraphNode[] {
  const rank = (n: GraphNode) => (n.kind === 'read_paper' ? (n.workspaceId === currentWorkspaceId ? 0 : 1) : n.kind === 'ghost_paper' ? 2 : 3);
  const weight = (n: GraphNode) => (n.kind === 'ghost_paper' ? n.linkedReadPaperCount * 100 + n.degree : n.degree);
  return [...nodes].sort((a, b) => rank(a) - rank(b) || weight(b) - weight(a) || a.label.localeCompare(b.label));
}

/** The node and its one-hop neighbours, and the edges touching it (hover highlight). */
export function neighborhood(graph: RelationGraph, nodeId: string): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set([nodeId]);
  const edges = new Set<string>();
  for (const e of graph.edges) {
    if (e.source === nodeId || e.target === nodeId) {
      edges.add(e.id);
      nodes.add(e.source);
      nodes.add(e.target);
    }
  }
  return { nodes, edges };
}

/** Identifier to open a paper node as a new reading workspace (arXiv ID first, then DOI); null when there is none. */
export function openableInput(node: Pick<GraphNode, 'paper'>): string | null {
  const p = node.paper;
  if (!p) return null;
  return p.arxivId ?? (p.doi ? p.doi : null) ?? (p.url && /arxiv\.org|doi\.org/.test(p.url) ? p.url : null);
}

export const EDGE_KIND_LABELS: Record<GraphEdge['kind'], string> = {
  paper_relation: '论文关系',
  explore_queue: '读后拓展',
  shares_concept: '核心概念',
  wikilink: '双链',
};

export const NODE_KIND_LABELS: Record<GraphNodeKind, string> = {
  read_paper: '已读论文',
  ghost_paper: '待读论文',
  domain_concept: '专业概念',
};
