// Papers as they were stored until December 2026, when every box had a place and a size of its own on one canvas,
// turned into today's form. Done once for each database, when it is opened (src/server/storage/sqliteStorage.ts).
import { quoteOf } from './cardText';
import { createBox, freshViews } from './factories';
import { homeOfFigure } from './figureHome';
import { parseWikilinks } from './text';
import { EVIDENCE_RELATIONS, HIGHLIGHT_SEMANTIC_COLORS, RELATION_TYPES } from './types';
import type {
  ArgumentStage, ArgumentTreeNode, BoxPayloadMap, CanvasBox, CanvasEdge, ColorFamily, CropRect, ExtraBox, FigureTableBox, FigureTableBoxPayload, FoldBox, FoldBoxPayload, HighlightSemantic, PaperMeta,
  QABoxPayload, Quote, Size, SourceDocument, TextRange, WorkspaceSnapshot, XY,
} from './types';
import { findWords } from './words';

interface OldBase {
  id: string;
  workspaceId: string;
  position: XY;
  size: Size;
  treeNodeId: string | null;
}
/** What was marked in the words of a card, or in the caption of a figure. */
interface OldMarks {
  highlights: Array<{ id: string; range: TextRange; semantic: HighlightSemantic | null; color: ColorFamily }>;
  /** Written to a highlight, to other words, or to the whole card. */
  annotations: Array<{ id: string; highlightId: string | null; range: TextRange | null; text: string }>;
}
interface OldCard extends OldBase {
  type: 'fold';
  payload: Omit<FoldBoxPayload, 'levels'> & OldMarks & { stage: ArgumentStage | null; levels: { topic: string; takeaway: string; key: string[]; brief: string }; activeLevelOverride: string | null };
}
/** The frame around a stage of the argument. */
interface OldFrame extends OldBase {
  type: 'group';
  payload: { title: string; treeNodeId: string | null };
}
interface OldPayloads extends BoxPayloadMap {
  figure_table: FigureTableBoxPayload & OldMarks;
  qa: Omit<QABoxPayload, 'quote' | 'draft'> & { sourceAnchor: { boxId: string; quotedText: string } | null };
}
type OldExtra = { [T in ExtraBox['type']]: OldBase & { type: T; payload: OldPayloads[T] } }[ExtraBox['type']];
export type OldBox = OldCard | OldFrame | OldExtra;

/** What was marked on a page of the PDF, in the drawer. */
export interface OldPdfMark {
  id: string;
  sourceId: string;
  pageNumber: number;
  kind: 'text' | 'rect';
  rects: CropRect[];
  quotedText: string;
  semantic: HighlightSemantic | null;
  color: ColorFamily;
  note: string;
  linkedBoxId: string | null;
}

export interface OldSnapshot {
  workspace: {
    id: string; title: string; paper: PaperMeta | null; bilingualGlobal: boolean; titleSetByUser?: boolean; createdAt: string; updatedAt: string; [gone: string]: unknown;
  };
  treeNodes: Array<ArgumentTreeNode & { level: string; linkedBoxIds: string[] }>;
  boxes: OldBox[];
  edges: Array<Omit<CanvasEdge, 'relationType'> & { relationType: string }>;
  pdfMarks: OldPdfMark[];
  sources: SourceDocument[];
}

/** How far two boxes are apart: between their edges, and where both touch or overlap, between their middles. */
function apart(a: OldBase, b: OldBase): number {
  const gap = (p: 'x' | 'y', s: 'w' | 'h') => Math.max(0, a.position[p] - b.position[p] - b.size[s], b.position[p] - a.position[p] - a.size[s]);
  const middles = (p: 'x' | 'y', s: 'w' | 'h') => a.position[p] + a.size[s] / 2 - b.position[p] - b.size[s] / 2;
  return Math.hypot(gap('x', 'w'), gap('y', 'h')) + Math.hypot(middles('x', 'w'), middles('y', 'h')) / 1e6;
}

/** Part of the paper: a line may end at it, and what the user adds may stand with it. */
const isOfPaper = (b: OldBox) => b.type === 'fold' || b.type === 'figure_table' || b.type === 'citation';

/** What everything but the cards stands with: what it was made for, else what it had a line to, else the nearest. Figures
 * and cited papers stand with a card, the rest with a card or with one of those. */
function homesOf(old: OldSnapshot): Map<string, string> {
  const byId = new Map(old.boxes.map((b) => [b.id, b]));
  const cards = old.boxes.filter((b) => b.type === 'fold');
  const linkedTo = (id: string) => old.edges.flatMap((e) => (e.targetBoxId === id ? [e.sourceBoxId] : e.sourceBoxId === id ? [e.targetBoxId] : []));
  const madeFor = (box: OldBox): Array<string | null | undefined> => {
    if (box.type === 'figure_table') return [homeOfFigure(box.payload, cards, linkedTo(box.id))];
    if (box.type === 'qa') return [box.payload.parentQABoxId, box.payload.sourceAnchor?.boxId];
    return box.type === 'interactive' ? [box.payload.contextBoxId] : [];
  };
  const follow = (box: OldBox, hosts: OldBox[], seen: Set<string>): string | undefined => {
    seen.add(box.id);
    for (const id of [...madeFor(box), ...linkedTo(box.id)]) {
      const other = byId.get(id ?? '');
      if (!other || other.type === 'group' || seen.has(other.id)) continue;
      const found = hosts.includes(other) ? other.id : follow(other, hosts, seen);
      if (found) return found;
    }
    return undefined;
  };
  return new Map(old.boxes.flatMap((box): Array<[string, string]> => {
    if (box.type === 'fold' || box.type === 'group') return [];
    const hosts = isOfPaper(box) ? cards : old.boxes.filter(isOfPaper);
    const home = follow(box, hosts, new Set()) ?? [...hosts].sort((a, b) => apart(box, a) - apart(box, b))[0]?.id;
    return home ? [[box.id, home]] : [];
  }));
}

/** Marked words have one colour, and that says what they mean. */
const colorOf = ({ semantic, color }: { semantic: HighlightSemantic | null; color: ColorFamily }): ColorFamily => (semantic ? HIGHLIGHT_SEMANTIC_COLORS[semantic] : color);

const noteOn = (workspaceId: string, id: string, homeId: string | null, text: string, about: { quote: Quote; colorTheme: ColorFamily } | null): CanvasBox =>
  createBox({ type: 'note', workspaceId, id, homeId, payload: { markdownContent: text, wikilinks: parseWikilinks(text), ...about } });

/** What was marked in the words of a card or in a caption: on its page now, where that is known. */
function marksOf(box: FoldBox | FigureTableBox, { highlights, annotations }: OldMarks): CanvasBox[] {
  const byId = new Map(highlights.map((h) => [h.id, h]));
  const notedOn = new Set(annotations.map((a) => a.highlightId));
  return [
    ...highlights.filter((h) => !notedOn.has(h.id)).map((h) => createBox({ type: 'highlight', workspaceId: box.workspaceId, id: h.id, payload: { quote: quoteOf(box, h.range), color: colorOf(h) } })),
    ...annotations.map(({ id, highlightId, range, text }) => {
      const on = byId.get(highlightId ?? '');
      const at = on?.range ?? range;
      return noteOn(box.workspaceId, id, box.id, text, at && { quote: quoteOf(box, at), colorTheme: on ? colorOf(on) : 'orange' });
    }),
  ];
}

export function upgradeSnapshot(old: OldSnapshot): WorkspaceSnapshot {
  const { id, title, paper, bilingualGlobal, titleSetByUser, createdAt, updatedAt } = old.workspace;
  const home = homesOf(old);
  const byId = new Map(old.boxes.map((b) => [b.id, b]));
  const listedIn = new Map(old.treeNodes.flatMap((n) => n.linkedBoxIds.map((boxId) => [boxId, n.id])));
  const named = new Map(old.boxes.flatMap((b) => (b.type === 'group' && b.payload.treeNodeId && b.payload.title.trim() ? [[b.payload.treeNodeId, b.payload.title.trim()]] : [])));

  /** The words a question was asked about. */
  const askedAbout = (from: { boxId: string; quotedText: string } | null): { quote?: Quote } => {
    if (!from?.quotedText) return {};
    const box = byId.get(from.boxId);
    const [range] = box?.type === 'fold' ? findWords(box.payload.paragraphs.map((p) => p.text), from.quotedText) : [];
    return { quote: range ? quoteOf(box as unknown as FoldBox, range) : { text: from.quotedText, boxId: from.boxId, ranges: [] } };
  };
  const boxes = old.boxes.flatMap((b): CanvasBox[] => {
    if (b.type === 'group') return [];
    const where = { id: b.id, workspaceId: id, homeId: home.get(b.id) ?? null, page: null };
    if (b.type === 'figure_table') {
      const { highlights, annotations, ...payload } = b.payload;
      const figure: FigureTableBox = { ...where, type: b.type, payload };
      return [figure, ...marksOf(figure, { highlights, annotations })];
    }
    if (b.type === 'qa') {
      const { sourceAnchor, ...payload } = b.payload;
      return [{ ...where, type: b.type, payload: { ...payload, ...askedAbout(sourceAnchor) } }];
    }
    if (b.type !== 'fold') return [{ ...where, type: b.type, payload: b.payload } as ExtraBox];
    const { activeLevelOverride: _gone, stage: _asItsSection, highlights, annotations, levels, ...payload } = b.payload;
    const card: FoldBox = {
      id: b.id, workspaceId: id, type: 'fold', treeNodeId: b.treeNodeId ?? listedIn.get(b.id) ?? null,
      payload: { ...payload, levels: { takeaway: levels.takeaway, key: levels.key } },
    };
    // There is no short version of a card any more. What the user wrote into one is kept as a note.
    const words = payload.userEdited ? levels.brief.trim() : '';
    const brief = words ? [createBox({ type: 'note', workspaceId: id, homeId: b.id, payload: { markdownContent: words, wikilinks: parseWikilinks(words) } })] : [];
    return [card, ...marksOf(card, { highlights, annotations }), ...brief];
  });
  for (const { id: markId, sourceId, pageNumber: page, kind, rects, quotedText: text, note, linkedBoxId, ...mark } of old.pdfMarks) {
    const quote: Quote = { text, sourceId, page, rects, ...(kind === 'rect' ? { region: true } : {}) };
    const linked = byId.get(linkedBoxId ?? '');
    boxes.push(note.trim()
      ? { ...noteOn(id, markId, linked && isOfPaper(linked) ? linked.id : null, note, { quote, colorTheme: colorOf(mark) }), page: { sourceId, page, y: rects[0]?.y ?? 0 } } as CanvasBox
      : createBox({ type: 'highlight', workspaceId: id, id: markId, payload: { quote, color: colorOf(mark) } }));
  }

  const endOf = (boxId: string): string | undefined => {
    const box = byId.get(boxId);
    return box && (isOfPaper(box) ? box.id : home.get(box.id));
  };
  const seen = new Set<string>();
  const edges = old.edges.flatMap((e): CanvasEdge[] => {
    const relationType = RELATION_TYPES.find((t) => t === e.relationType);
    const [from, to] = [endOf(e.sourceBoxId), endOf(e.targetBoxId)];
    const key = JSON.stringify([from, to, relationType, e.label]);
    if (!relationType || !from || !to || from === to || seen.has(key)) return [];
    // A line to what stands there anyway says nothing, unless it says what a figure proves.
    if ((home.get(from) === to || home.get(to) === from) && !EVIDENCE_RELATIONS.some((t) => t === relationType)) return [];
    seen.add(key);
    return [{ id: e.id, workspaceId: id, sourceBoxId: from, targetBoxId: to, relationType, label: e.label }];
  });

  return {
    workspace: { id, title, paper, view: 'read', views: freshViews(), bilingualGlobal, ...(titleSetByUser === undefined ? {} : { titleSetByUser }), createdAt, updatedAt },
    treeNodes: old.treeNodes.map((n) => ({ id: n.id, workspaceId: id, parentId: n.parentId, stage: n.parentId ? null : n.stage, title: named.get(n.id) ?? n.title, order: n.order })),
    boxes,
    edges,
    sources: old.sources,
  };
}
