// A paper from a short description: its argument, a card for every section that names its pages, its figures, one source.
import { createBox, createEdge, createWorkspace } from '../../src/shared/factories';
import { FILTER_KINDS, outlineOf, stageId, type FilterKind, type OutlineNode } from '../../src/shared/outline';

/** What the filter hides to leave only these kinds on. */
export const allBut = (...kinds: FilterKind[]): FilterKind[] => FILTER_KINDS.filter((k) => !kinds.includes(k));
import { toSentencePairs } from '../../src/shared/text';
import { ARGUMENT_STAGES } from '../../src/shared/types';
import type {
  ArgumentStage, ArgumentTreeNode, BoxPayloadMap, CanvasBox, ColorFamily, CropRect, PageQuote, Quote, RelationType, SourceDocument, SourceKind, WorkspaceSnapshot,
} from '../../src/shared/types';

export interface Section {
  title: string;
  /** Of a section at the top, which is a stage of the argument; by its place among them when left out. */
  stage?: ArgumentStage;
  takeaway?: string;
  /** First and last page of its card; a section without pages has no card of its own. */
  pages?: [number, number];
  /** A card without page numbers (no PDF was stored), with these paragraphs. */
  text?: string[];
  /** A card of the user's own: for these pages, or for none. */
  mine?: [number, number] | [];
  card?: Partial<BoxPayloadMap['fold']>;
  kids?: Section[];
}

export interface Figure {
  label: string;
  /** Null: the parser did not find its page. */
  page: number | null;
  /** The section whose card it stands with. */
  home?: string;
  /** What it is said to show, by the titles of the sections. */
  proves?: Array<[string, RelationType]>;
  payload?: Partial<BoxPayloadMap['figure_table']>;
}

export const nodeId = (title: string) => `node ${title}`;
export const cardId = (title: string) => `card ${title}`;
export const figureId = (label: string) => `figure ${label}`;
/** A stage that the paper says nothing about. */
export const emptyStage = (stage: ArgumentStage) => stageId('ws_paper', stage);

/** Words on a page of the PDF: on one line a fifth of the way down, or where it says. */
export const onPage = (page: number, text: string, ...rects: CropRect[]): PageQuote => ({ text, sourceId: 'src', page, rects: rects.length ? rects : [{ x: 0.1, y: 0.2, w: 0.3, h: 0.05 }] });
export const highlight = (workspaceId: string, id: string, quote: Quote, color: ColorFamily = 'yellow'): CanvasBox => createBox({ type: 'highlight', workspaceId, id, payload: { quote, color } });

export interface PaperInput {
  title?: string;
  kind?: SourceKind;
  /** Null: no PDF was stored with the paper. */
  pageCount?: number | null;
  tree: Section[];
  /** from → to, by the titles of the sections. */
  links?: Array<[string, string, RelationType, string?]>;
  figures?: Figure[];
  extras?: (ws: string) => CanvasBox[];
}

export function makePaper(input: PaperInput): WorkspaceSnapshot {
  const ws = createWorkspace(input.title ?? '论文', 'ws_paper');
  const source: SourceDocument = {
    id: 'src', workspaceId: ws.id, kind: input.kind ?? 'pdf', title: 'paper.pdf', fileName: 'paper.pdf', mimeType: 'application/pdf',
    url: null, arxivId: null, doi: null, storagePath: null, pageCount: input.pageCount === undefined ? 20 : input.pageCount, createdAt: ws.createdAt,
  };
  const treeNodes: ArgumentTreeNode[] = [];
  const boxes: CanvasBox[] = [];
  let index = 0;
  const walk = (s: Section, parentId: string | null, order: number, stage: ArgumentStage) => {
    treeNodes.push({ id: nodeId(s.title), workspaceId: ws.id, parentId, stage: parentId ? null : stage, title: s.title, order, ...(s.takeaway ? { takeaway: s.takeaway } : {}) });
    if (s.pages || s.text || s.mine) {
      const pages: Array<number | null> = s.pages ? Array.from({ length: s.pages[1] - s.pages[0] + 1 }, (_, i) => s.pages![0] + i) : (s.text ?? []).map(() => null);
      boxes.push(
        createBox({
          type: 'fold', workspaceId: ws.id, id: cardId(s.title), treeNodeId: nodeId(s.title),
          payload: {
            title: s.title,
            sourceId: s.mine && !s.mine.length ? null : source.id,
            ...(s.mine?.length ? { pages: s.mine } : {}),
            levels: { takeaway: `${s.title} 的一句话。`, key: [`${s.title} 要点一`, `${s.title} 要点二`] },
            paragraphs: pages.map((pageNumber, i) => {
              const text = s.text?.[i] ?? `The words of ${s.title} on page ${pageNumber}.`;
              return { sourceParagraphIndex: index++, kind: 'text' as const, text, pageNumber, sentences: toSentencePairs(text) };
            }),
            status: 'ready',
            ...s.card,
          },
        }),
      );
    }
    s.kids?.forEach((k, i) => walk(k, nodeId(s.title), i, stage));
  };
  input.tree.forEach((s, i) => walk(s, null, i, s.stage ?? ARGUMENT_STAGES[i % ARGUMENT_STAGES.length]));
  for (const f of input.figures ?? []) {
    boxes.push(
      createBox({
        type: 'figure_table', workspaceId: ws.id, id: figureId(f.label), homeId: f.home ? cardId(f.home) : null,
        payload: {
          kind: /^tab/i.test(f.label) ? 'table' : 'figure', label: f.label, sourceId: source.id, figureId: f.label, imageUrl: `/figures/${f.label}`,
          caption: `The caption of ${f.label}.`, keyTakeawayZh: `${f.label} 说明的事。`, pageNumber: f.page, status: 'ready', ...f.payload,
        },
      }),
    );
  }
  boxes.push(...(input.extras?.(ws.id) ?? []));
  const edge = (id: string, sourceBoxId: string, targetBoxId: string, relationType: RelationType, label?: string) =>
    createEdge({ id, workspaceId: ws.id, sourceBoxId, targetBoxId, relationType, label: label ?? null });
  return {
    workspace: ws,
    treeNodes,
    boxes,
    edges: [
      ...(input.links ?? []).map(([a, b, relation, label], i) => edge(`edge ${i}`, cardId(a), cardId(b), relation, label)),
      ...(input.figures ?? []).flatMap((f) => (f.proves ?? []).map(([title, relation]) => edge(`${f.label} → ${title}`, figureId(f.label), cardId(title), relation))),
    ],
    sources: [source],
  };
}

/** A(a b) B∅: sections in sections. One without others in it is its card, ∅ has none, [cards] where it is not that
 * simple; ~ is outside the argument. Stages that nothing was ever put into are left out. */
export const shape = (s: WorkspaceSnapshot): string => {
  const one = ({ title, depth, cards, kids }: OutlineNode): string => {
    const names = cards.map((c) => c.box.payload.title);
    const isCard = depth > 0 && !kids.length && names.length === 1 && names[0] === title;
    const own = names.length && !isCard ? `[${names.join(' ')}]` : names.length || kids.length ? '' : '∅';
    return `${title}${own}${kids.length ? `(${kids.map(one).join(' ')})` : ''}`;
  };
  const { chapters, loose } = outlineOf(s);
  const stored = chapters.filter((c) => s.treeNodes.some((n) => n.id === c.id));
  return [...stored.map(one), ...loose.cards.map((c) => `~${c.box.payload.title}`)].join(' ');
};
