// Relation graph: d3-force layout drawn as SVG. Local graph (sidebar, 1 / 2 degrees around this paper) and
// global graph (fullscreen), both driven by ui.graphView. Read papers are solid, ghost papers hollow + dashed with
// 「N 篇共引」, domain concepts small dots. Hover highlights the one-hop neighbourhood. Clicking a read paper switches
// workspace, a ghost paper opens it as a new reading workspace, a concept opens it in the global dictionary.
//
// Names are laid out so that they never pile up: a name with no free spot is left out until the user hovers the
// node or zooms in (scroll to zoom, drag the background to pan; zooming moves nodes apart, text keeps its size).
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, Minimize2, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { GraphNode, GraphNodeKind, RelationGraph } from '../../../shared/types';
import { api } from '../../api/client';
import { useWorkspaceStore } from '../../store/workspaceStore';
import {
  coCitedText,
  computeGraphLayout,
  cutLabel,
  filterGraph,
  labelBlock,
  labelChars,
  labelPriority,
  neighborhood,
  nodeRadius,
  nodeRects,
  openableInput,
  placeLabels,
  sharedConceptIds,
  EDGE_KIND_LABELS,
  LABEL,
  NODE_KIND_LABELS,
  type GraphKindFilter,
  type LabelItem,
  type LabelSlot,
  type Rect,
} from '../../utils/graphLayout';
import { GlassSurface } from '../ui/GlassSurface';
import { SegmentedPills } from '../ui/SegmentedPills';
import { IconButton, Notice, inputStyle } from '../panels/controls';
import { describeError, openPaperAsWorkspace, openWorkspace } from '../panels/workbench';

const NODE_KINDS: GraphNodeKind[] = ['read_paper', 'ghost_paper', 'domain_concept'];
const NODE_FAMILY: Record<GraphNodeKind, string> = { read_paper: 'blue', ghost_paper: 'gray', domain_concept: 'purple' };

const DEFAULT_CHARGE = -260;
/** The full-screen graph has the room to spread out more; there the slider changes it. */
const GLOBAL_CHARGE = -400;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
/** How far a press has to move before it is a drag instead of a click. */
const DRAG_START = 4;

interface View {
  k: number;
  x: number;
  y: number;
}
const HOME: View = { k: 1, x: 0, y: 0 };

const touches = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export interface GraphCanvasProps {
  graph: RelationGraph;
  width: number;
  height: number;
  currentWorkspaceId: string | null;
  onNodeClick(node: GraphNode): void;
  /** Many-body strength of the layout (force tuning). */
  charge?: number;
  /** Where the zoom buttons go: outside the drawing, so that every part of it is free for nodes and names. */
  controlsHost?: HTMLElement | null;
}

/** The SVG itself (pure rendering of a graph; layout is memoised per graph and size). */
export function GraphCanvas({ graph, width, height, currentWorkspaceId, onNodeClick, charge = DEFAULT_CHARGE, controlsHost }: GraphCanvasProps) {
  const positions = useMemo(() => computeGraphLayout(graph, { width, height, charge }), [graph, width, height, charge]);
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState<View>(HOME);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number; moving: boolean } | null>(null);
  /** Set when a drag ends: the click the browser sends after it is not a click on a node. */
  const dragged = useRef(false);
  const [panning, setPanning] = useState(false);

  // a new graph or a new size starts from the whole picture again
  useEffect(() => {
    setView(HOME);
    setHover(null);
  }, [graph, width, height]);

  const near = useMemo(() => (hover && positions.has(hover) ? neighborhood(graph, hover) : null), [graph, hover, positions]);
  const dim = (on: boolean) => (near && !on ? 0.18 : 1);

  const zoomAt = (factor: number, cx = width / 2, cy = height / 2) =>
    setView((v) => {
      const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.k * factor));
      const f = k / v.k;
      return { k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
    });

  // React attaches wheel listeners passively, so the page would scroll along; listen natively instead
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.002), e.clientX - rect.left, e.clientY - rect.top);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
    // zoomAt only reads width / height
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height]);

  // Dragging pans from anywhere, names and nodes included (in a dense graph there is little bare background).
  // A press only becomes a drag once it has moved a few pixels, so a click on a node stays a click.
  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    dragged.current = false;
    drag.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y, moving: false };
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!(e.buttons & 1)) return endPan(); // released somewhere this element did not hear about
    if (!d.moving) {
      if (Math.hypot(e.clientX - d.px, e.clientY - d.py) < DRAG_START) return;
      d.moving = true;
      setPanning(true);
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    setView((v) => ({ ...v, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py }));
  };
  const endPan = () => {
    if (drag.current?.moving) dragged.current = true;
    drag.current = null;
    setPanning(false);
  };

  /** Where each node is on screen. Zooming moves nodes apart; circles and text keep their size. */
  const screen = useMemo(() => {
    const out = new Map<string, { x: number; y: number }>();
    for (const [id, p] of positions) out.set(id, { x: p.x * view.k + view.x, y: p.y * view.k + view.y });
    return out;
  }, [positions, view]);

  const labels = useMemo(() => {
    // which way is "away from the neighbours": names read best on the outside of a cluster
    const pull = new Map<string, { x: number; y: number; n: number }>();
    const add = (id: string, other: string) => {
      const p = positions.get(other);
      if (!p) return;
      const s = pull.get(id) ?? { x: 0, y: 0, n: 0 };
      pull.set(id, { x: s.x + p.x, y: s.y + p.y, n: s.n + 1 });
    };
    for (const e of graph.edges) {
      add(e.source, e.target);
      add(e.target, e.source);
    }
    // a hovered node shows as much of its name as the canvas is wide
    const hoverChars = Math.max(36, Math.floor((width - 24) / (LABEL.paperFont * 0.6)));
    const text = new Map<string, { label: string; count: string | null }>();
    const items = new Map<string, LabelItem>();
    const full = new Map<string, { label: string; item: LabelItem }>();
    for (const n of graph.nodes) {
      const p = positions.get(n.id);
      const at = screen.get(n.id);
      if (!p || !at) continue;
      const c = pull.get(n.id);
      // a paper's name goes under it (the layout keeps that spot free); a concept's name goes on its outer side
      const paper = n.kind !== 'domain_concept';
      const make = (label: string): LabelItem => ({
        id: n.id,
        x: at.x,
        y: at.y,
        r: nodeRadius(n),
        ...labelBlock(n, label),
        awayX: c && !paper ? p.x - c.x / c.n : 0,
        awayY: c && !paper ? p.y - c.y / c.n : 0,
      });
      const label = cutLabel(n.label, labelChars(n.kind, width));
      text.set(n.id, { label, count: coCitedText(n) });
      items.set(n.id, make(label));
      const whole = cutLabel(n.label, hoverChars);
      full.set(n.id, { label: whole, item: make(whole) });
    }
    const ordered = labelPriority(graph.nodes, currentWorkspaceId).flatMap((n) => items.get(n.id) ?? []);
    // names keep clear of every node
    const squares = nodeRects(ordered);
    return { text, full, ordered, squares, base: placeLabels(ordered, { width, height }, squares) };
  }, [graph, positions, screen, width, height, currentWorkspaceId]);

  const { slots, wholeName } = useMemo(() => {
    const own = hover ? labels.full.get(hover) : null;
    const short = hover ? labels.ordered.find((item) => item.id === hover) : null;
    if (!near || !hover || !own || !short) return { slots: labels.base, wholeName: null };
    // Hovering: the hovered node shows its whole name where that fits without covering a node (its short name
    // otherwise), then every node of its neighbourhood gets one. Names already on screen stay where they are
    // unless the new ones need the spot; dimmed names give way.
    const bounds = { width, height };
    const out = new Map<string, LabelSlot>();
    const whole = placeLabels([own.item], bounds, labels.squares).get(hover);
    const mine: LabelSlot =
      whole ??
      labels.base.get(hover) ??
      placeLabels([short], bounds, labels.squares).get(hover) ??
      // no free side at all: under the node, inside the canvas
      { side: 'below', x: Math.max(0, Math.min(width - short.w, short.x - short.w / 2)), y: Math.min(height - short.h, short.y + short.r + 5), w: short.w, h: short.h };
    out.set(hover, mine);
    for (const [id, slot] of labels.base) if (id !== hover && near.nodes.has(id) && !touches(slot, mine)) out.set(id, slot);
    const missing = labels.ordered.filter((item) => near.nodes.has(item.id) && !out.has(item.id));
    const fresh = placeLabels(missing, bounds, [...labels.squares, ...out.values()]);
    for (const [id, slot] of fresh) out.set(id, slot);
    const added = [mine, ...fresh.values()];
    for (const [id, slot] of labels.base) if (!out.has(id) && !near.nodes.has(id) && !added.some((a) => touches(a, slot))) out.set(id, slot);
    return { slots: out, wholeName: whole ? hover : null };
  }, [labels, near, hover, width, height]);

  const atHome = view.k === HOME.k && view.x === HOME.x && view.y === HOME.y;
  const faded = (off: boolean) => ({ opacity: off ? 0.35 : 1 });

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <svg
        ref={svgRef}
        role="img"
        aria-label="关系图谱"
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height="100%"
        style={{ display: 'block', cursor: panning ? 'grabbing' : 'grab', touchAction: 'none', userSelect: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        onClickCapture={(e) => {
          if (!dragged.current) return;
          dragged.current = false;
          e.stopPropagation();
        }}
      >
        <g>
          {graph.edges.map((e) => {
            const a = screen.get(e.source);
            const b = screen.get(e.target);
            if (!a || !b) return null;
            const on = near?.edges.has(e.id) ?? false;
            return (
              <line
                key={e.id}
                data-edge-id={e.id}
                data-kind={e.kind}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={on ? 'var(--sk-blue-solid)' : e.kind === 'explore_queue' ? 'var(--sk-orange-solid)' : 'var(--sk-border)'}
                strokeWidth={on ? 2 : e.kind === 'explore_queue' ? 1.6 : 1.2}
                strokeDasharray={e.kind === 'explore_queue' ? '4 4' : undefined}
                opacity={dim(on)}
              >
                <title>{EDGE_KIND_LABELS[e.kind]}</title>
              </line>
            );
          })}
        </g>
        <g>
          {graph.nodes.map((n) => {
            const p = screen.get(n.id);
            if (!p) return null;
            const r = nodeRadius(n);
            const on = near?.nodes.has(n.id) ?? false;
            const family = NODE_FAMILY[n.kind];
            const current = n.kind === 'read_paper' && n.workspaceId === currentWorkspaceId;
            const slot = slots.get(n.id);
            const short = labels.text.get(n.id);
            const words = short && wholeName === n.id ? { ...short, label: labels.full.get(n.id)?.label ?? short.label } : short;
            const paper = n.kind !== 'domain_concept';
            const anchor = slot?.side === 'right' ? 'start' : slot?.side === 'left' ? 'end' : 'middle';
            const tx = !slot ? 0 : slot.side === 'right' ? slot.x - p.x + LABEL.pad : slot.side === 'left' ? slot.x + slot.w - p.x - LABEL.pad : slot.x + slot.w / 2 - p.x;
            const firstLine = paper ? LABEL.paperLine : LABEL.smallLine;
            // a halo in the page colour keeps names readable where a line runs behind them
            const halo = { paintOrder: 'stroke' as const, stroke: 'var(--sk-page)', strokeWidth: 3, strokeLinejoin: 'round' as const, fontFamily: 'var(--sk-font-family)' };
            return (
              <g
                key={n.id}
                data-node-id={n.id}
                data-kind={n.kind}
                role="button"
                tabIndex={0}
                aria-label={`${NODE_KIND_LABELS[n.kind]}：${n.label}${short?.count ? `，${short.count}` : ''}`}
                transform={`translate(${p.x} ${p.y})`}
                opacity={dim(on)}
                style={{ cursor: 'pointer', transition: 'opacity var(--sk-duration-press) var(--sk-ease)' }}
                onMouseEnter={() => setHover(n.id)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(n.id)}
                onBlur={() => setHover(null)}
                onClick={() => onNodeClick(n)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onNodeClick(n);
                  }
                }}
              >
                <title>{n.label}</title>
                {n.kind === 'ghost_paper' ? (
                  <circle r={r} fill="var(--sk-card)" stroke="var(--sk-ink3)" strokeWidth={1.5} strokeDasharray="4 3" />
                ) : (
                  <circle r={r} fill={`var(--sk-${family}-solid)`} stroke={current ? 'var(--sk-ink)' : 'none'} strokeWidth={current ? 2.5 : 0} />
                )}
                {n.kind === 'ghost_paper' && n.queuedForReading ? <circle r={3} cx={r * 0.7} cy={-r * 0.7} fill="var(--sk-orange-solid)" /> : null}
                {slot && words ? (
                  <>
                    <text
                      x={tx}
                      y={slot.y - p.y + firstLine / 2}
                      textAnchor={anchor}
                      dominantBaseline="central"
                      style={{ ...halo, fontSize: paper ? 'var(--sk-font-caption)' : 'var(--sk-font-mini)', fill: n.kind === 'ghost_paper' ? 'var(--sk-ink2)' : 'var(--sk-ink)' }}
                    >
                      {words.label}
                    </text>
                    {words.count ? (
                      <text x={tx} y={slot.y - p.y + firstLine + LABEL.smallLine / 2} textAnchor={anchor} dominantBaseline="central" style={{ ...halo, fontSize: 'var(--sk-font-mini)', fill: 'var(--sk-ink3)' }}>
                        {words.count}
                      </text>
                    ) : null}
                  </>
                ) : null}
              </g>
            );
          })}
        </g>
      </svg>
      {controlsHost
        ? createPortal(
            <>
              <IconButton label="缩小" onClick={() => zoomAt(1 / 1.4)} disabled={view.k <= MIN_ZOOM} style={faded(view.k <= MIN_ZOOM)}>
                <ZoomOut size={16} />
              </IconButton>
              <IconButton label="放大" onClick={() => zoomAt(1.4)} disabled={view.k >= MAX_ZOOM} style={faded(view.k >= MAX_ZOOM)}>
                <ZoomIn size={16} />
              </IconButton>
              <IconButton label="复位视图" onClick={() => setView(HOME)} disabled={atHome} style={faded(atHome)}>
                <RotateCcw size={16} />
              </IconButton>
            </>,
            controlsHost,
          )
        : null}
    </div>
  );
}

/** Graph panel: loads local or global graph data, type / keyword filters, and click handling. */
export function GraphView() {
  const mode = useWorkspaceStore((s) => s.ui.graphView);
  const wsId = useWorkspaceStore((s) => s.snapshot?.workspace.id ?? null);
  const [depth, setDepth] = useState<1 | 2>(1);
  const [graph, setGraph] = useState<RelationGraph | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [kinds, setKinds] = useState<GraphKindFilter>({ read_paper: true, ghost_paper: true, domain_concept: true });
  const [keyword, setKeyword] = useState('');
  // the side panel is small: there, concepts only one paper uses stay out until asked for
  const [sharedOnly, setSharedOnly] = useState({ local: true, global: false });
  const [globalCharge, setGlobalCharge] = useState(GLOBAL_CHARGE);
  const boxRef = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<{ w: number; h: number } | null>(null);
  /** The spot in the header where the canvas puts its zoom buttons. */
  const [zoomHost, setZoomHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!mode) return;
    let alive = true;
    setError(null);
    setBusy(null);
    const load = mode === 'global' ? api.getGlobalGraph({ includeConcepts: true }) : wsId ? api.getLocalGraph(wsId, depth) : null;
    if (!load) return;
    load.then((res) => alive && setGraph(res.graph)).catch((e) => alive && setError(describeError(e)));
    return () => {
      alive = false;
    };
  }, [mode, wsId, depth]);

  // draw at the real size of the box, so one unit is one pixel (zooming and dragging rely on that)
  useEffect(() => {
    setMeasured(null);
    const el = boxRef.current;
    if (!mode || !el || typeof ResizeObserver === 'undefined') return;
    const read = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 80 && r.height > 80) setMeasured({ w: Math.round(r.width), h: Math.round(r.height) });
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  useEffect(() => {
    if (mode !== 'global') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useWorkspaceStore.getState().setGraphView(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  const onlyShared = mode ? sharedOnly[mode] : false;
  const shown = useMemo(() => (graph ? filterGraph(graph, kinds, { keyword, sharedConceptsOnly: onlyShared }) : null), [graph, kinds, keyword, onlyShared]);
  const ownConcepts = useMemo(() => {
    if (!graph) return 0;
    const shared = sharedConceptIds(graph);
    return graph.nodes.filter((n) => n.kind === 'domain_concept' && !shared.has(n.id)).length;
  }, [graph]);
  if (!mode) return null;

  const fallback = mode === 'global' ? { w: Math.max(600, window.innerWidth - 64), h: Math.max(400, window.innerHeight - 160) } : { w: 400, h: 520 };
  const size = measured ?? fallback;

  const setMode = (m: 'local' | 'global' | null) => useWorkspaceStore.getState().setGraphView(m);

  /** A ghost paper whose reference has no arXiv id or DOI: ask the scholar databases for one by title. */
  const openGhost = async (n: GraphNode) => {
    let input = openableInput(n);
    if (!input) {
      setBusy(`正在学术库里查找「${n.label}」…`);
      try {
        const title = n.paper?.title || n.label;
        const res = await api.scholarLookup({ title, authors: n.paper?.authors ?? [], ...(n.paper?.year ? { year: n.paper.year } : {}) });
        // identifiers of an unverified answer only repeat what the citing paper wrote
        if (res.paper.verificationStatus === 'verified') input = openableInput({ paper: res.paper.meta });
      } catch (e) {
        setError(describeError(e));
        return;
      } finally {
        setBusy(null);
      }
      if (!input) {
        setError(`学术库里没有查到「${n.label}」的 arXiv 编号或 DOI，无法自动打开。可以下载 PDF 后用「导入论文」上传。`);
        return;
      }
    }
    setMode(null);
    openPaperAsWorkspace(input, { label: n.label }).catch(() => undefined);
  };

  const onNodeClick = (n: GraphNode) => {
    if (busy) return;
    setError(null);
    if (n.kind === 'read_paper' && n.workspaceId) {
      // The graph is left only once the paper is open: a switch that is refused (the open document has changes that
      // could not be saved) says why here. Showing another paper closes every view by itself.
      const closeAfter = mode === 'global';
      openWorkspace(n.workspaceId).then(
        () => {
          if (closeAfter) setMode(null);
        },
        (e) => setError(describeError(e)),
      );
    } else if (n.kind === 'ghost_paper') {
      void openGhost(n);
    } else if (n.kind === 'domain_concept' && n.entryId) {
      setMode(null);
      useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'global', tab: 'domain_term', entryId: n.entryId });
    }
  };

  const kindToggles = NODE_KINDS.map((k) => (
    <label key={k} className="sk-text-caption" style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--sk-ink2)', cursor: 'pointer' }}>
      <input type="checkbox" checked={kinds[k]} onChange={() => setKinds((s) => ({ ...s, [k]: !s[k] }))} style={{ accentColor: `var(--sk-${NODE_FAMILY[k]}-solid)` }} />
      {NODE_KIND_LABELS[k]}
    </label>
  ));
  const sharedToggle = (
    <label className="sk-text-caption" style={{ display: 'flex', alignItems: 'center', gap: 4, color: kinds.domain_concept ? 'var(--sk-ink2)' : 'var(--sk-ink3)', cursor: 'pointer' }}>
      <input
        type="checkbox"
        checked={onlyShared}
        disabled={!kinds.domain_concept}
        onChange={() => setSharedOnly((s) => ({ ...s, [mode]: !s[mode] }))}
        style={{ accentColor: 'var(--sk-purple-solid)' }}
      />
      只看共享概念
      {onlyShared && kinds.domain_concept && ownConcepts ? <span style={{ color: 'var(--sk-ink3)' }}>（另有 {ownConcepts} 个单篇独有）</span> : null}
    </label>
  );
  const keywordInput = (
    <input
      type="search"
      aria-label="按关键词筛选图谱"
      placeholder="按关键词筛选，如 attention"
      value={keyword}
      onChange={(e) => setKeyword(e.target.value)}
      style={{ ...inputStyle, padding: '6px 10px', width: mode === 'global' ? 220 : '100%' }}
    />
  );
  const notices = (
    <>
      {busy ? <Notice tone="info">{busy}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </>
  );

  const empty = shown && !shown.nodes.length;
  const body =
    shown && !empty ? (
      <GraphCanvas graph={shown} width={size.w} height={size.h} currentWorkspaceId={wsId} onNodeClick={onNodeClick} charge={mode === 'global' ? globalCharge : DEFAULT_CHARGE} controlsHost={zoomHost} />
    ) : (
      <p className="sk-text-caption" style={{ color: 'var(--sk-ink3)', padding: 16 }}>
        {!graph ? (error ? '' : '正在加载…') : keyword.trim() && graph.nodes.length ? `没有名字里带「${keyword.trim()}」的节点。` : '还没有可显示的关系。读完几篇论文、把引用加入读后拓展后，这里会长出图谱。'}
      </p>
    );

  if (mode === 'global') {
    return (
      <div role="dialog" aria-modal="true" aria-label="全局关系图谱" style={{ position: 'fixed', inset: 0, zIndex: 45, background: 'var(--sk-page)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 24px', flexWrap: 'wrap' }}>
          <h2 className="sk-text-number" style={{ margin: 0, color: 'var(--sk-ink)' }}>
            全局关系图谱
          </h2>
          {kindToggles}
          {sharedToggle}
          {keywordInput}
          <label className="sk-text-caption" style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--sk-ink2)' }}>
            节点间距
            <input type="range" aria-label="节点间距" min={120} max={640} step={20} value={-globalCharge} onChange={(e) => setGlobalCharge(-Number(e.target.value))} style={{ width: 120, accentColor: 'var(--sk-blue-solid)' }} />
          </label>
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
            <span ref={setZoomHost} style={{ display: 'flex', gap: 2, marginRight: 8 }} />
            <IconButton label="回到本篇局部图谱" onClick={() => setMode('local')}>
              <Minimize2 size={18} />
            </IconButton>
            <IconButton label="关闭关系图谱" onClick={() => setMode(null)}>
              <X size={18} />
            </IconButton>
          </span>
        </div>
        {busy || error ? <div style={{ padding: '0 24px 8px', display: 'flex', flexDirection: 'column', gap: 8 }}>{notices}</div> : null}
        <div ref={boxRef} style={{ flex: 1, minHeight: 0, margin: '0 32px 32px', overflow: 'hidden' }}>
          {body}
        </div>
      </div>
    );
  }

  return (
    <GlassSurface solid as="aside" aria-label="本篇关系图谱" className="mx-slide-in-right" style={{ width: 420, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '16px 14px 8px 20px' }}>
        <h2 className="sk-text-number" style={{ margin: 0, flex: 1, color: 'var(--sk-ink)', fontSize: 'var(--sk-font-tag)' }}>
          关系图谱
        </h2>
        <span ref={setZoomHost} style={{ display: 'flex', gap: 2 }} />
        <IconButton label="全屏全局图谱" onClick={() => setMode('global')}>
          <Maximize2 size={16} />
        </IconButton>
        <IconButton label="关闭关系图谱" onClick={() => setMode(null)}>
          <X size={18} />
        </IconButton>
      </div>
      <div style={{ padding: '0 16px 8px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <SegmentedPills<'1' | '2'>
          size="compact"
          ariaLabel="邻居深度"
          value={String(depth) as '1' | '2'}
          onChange={(v) => setDepth(v === '2' ? 2 : 1)}
          options={[
            { value: '1', label: '1 度关系' },
            { value: '2', label: '2 度关系' },
          ]}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {kindToggles}
          {sharedToggle}
        </div>
        {keywordInput}
        {notices}
      </div>
      <div ref={boxRef} style={{ flex: 1, minHeight: 0, margin: '0 8px 8px', overflow: 'hidden' }}>
        {body}
      </div>
    </GlassSurface>
  );
}
