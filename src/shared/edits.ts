// Edits of the canvas asked for in the chat. The web sends a brief of the open paper (briefOf); the model answers with a reply and a list of edit
// operations; the server keeps those that are well formed and name what the brief has (checkOps); the web does them on
// the canvas as it is by then, all as one step to undo (applyEdits). Only what the argument and the blocks can do by hand
// is offered here. The five stages of the argument stay where they are: they may be added to and renamed, never moved or
// taken away, and nothing stands beside them (shared/framework.ts).
import { z } from 'zod';
import { createBox, createEdge, newId } from './factories';
import { addCard, addLinks, addSection, move, removeBoxes, removeSection, rename, spotAt, type Spot } from './framework';
import { cardsOf, isExtra, outlineOf, stagesOf, type OutlineCard, type OutlineNode } from './outline';
import { parseWikilinks } from './text';
import type { CanvasBox, CanvasEdge, FoldBox, Quote, RelationType, WorkspaceSnapshot } from './types';

/** The most operations done for one message. */
export const EDIT_LIMIT = 30;

/** The kinds of line the chat may draw (a 引用 line is drawn from the paper's references only). */
export const EDIT_LINK_KINDS = ['supports_claim', 'ablation_proof', 'unverified_assumption', 'custom'] as const;

// ---------------------------------------------------------------------------
// The brief of the canvas
// ---------------------------------------------------------------------------

export interface BriefSection {
  id: string;
  title: string;
  parentId: string | null;
  takeaway?: string;
  /** A stage of the argument: things may go in it and it may be renamed, but it is not moved or deleted. */
  fixed?: true;
}
export interface BriefCard {
  id: string;
  title: string;
  /** Null for a card outside the argument. */
  sectionId: string | null;
  takeaway: string;
  points: string[];
  /** The card's own words, for a card that is picked. */
  text?: string;
}
export interface BriefNote {
  id: string;
  on: string | null;
  text: string;
}
export type BriefBlockKind = 'qa' | 'interactive' | 'figure_table' | 'citation';
export interface BriefBlock {
  id: string;
  kind: BriefBlockKind;
  on: string | null;
  title: string;
}
export interface BriefLink {
  id: string;
  from: string;
  to: string;
  kind: RelationType;
  label: string | null;
}
export interface CanvasBrief {
  title: string;
  sections: BriefSection[];
  cards: BriefCard[];
  notes: BriefNote[];
  blocks: BriefBlock[];
  links: BriefLink[];
  /** Cards and blocks picked on the canvas. */
  picked: string[];
  /** Words selected on the canvas. */
  words: string | null;
}

const MAX = { title: 200, takeaway: 160, point: 100, points: 3, note: 300, text: 2000, words: 1000, list: 3000 } as const;
const cut = (text: string, room: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > room ? `${flat.slice(0, room)}…` : flat;
};

export const CanvasBriefSchema: z.ZodType<CanvasBrief> = z.object({
  title: z.string().max(MAX.title + 10),
  sections: z.array(z.object({ id: z.string().min(1), title: z.string(), parentId: z.string().nullable(), takeaway: z.string().optional(), fixed: z.literal(true).optional() })).max(MAX.list),
  cards: z.array(z.object({ id: z.string().min(1), title: z.string(), sectionId: z.string().nullable(), takeaway: z.string(), points: z.array(z.string()).max(10), text: z.string().optional() })).max(MAX.list),
  notes: z.array(z.object({ id: z.string().min(1), on: z.string().nullable(), text: z.string() })).max(MAX.list),
  blocks: z.array(z.object({ id: z.string().min(1), kind: z.enum(['qa', 'interactive', 'figure_table', 'citation']), on: z.string().nullable(), title: z.string() })).max(MAX.list),
  links: z.array(z.object({ id: z.string().min(1), from: z.string(), to: z.string(), kind: z.enum(['supports_claim', 'ablation_proof', 'unverified_assumption', 'citation_ref', 'custom']), label: z.string().nullable() })).max(MAX.list),
  picked: z.array(z.string()).max(200),
  words: z.string().max(MAX.words + 10).nullable(),
});

const firstLine = (text: string): string => text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';

function blockTitle(box: CanvasBox): string {
  switch (box.type) {
    case 'qa':
      return box.payload.messages[0]?.content ?? '';
    case 'interactive':
      return box.payload.title;
    case 'figure_table':
      return [box.payload.label, box.payload.caption].filter(Boolean).join(': ');
    case 'citation':
      return box.payload.paper.meta.title;
    default:
      return '';
  }
}

/** The paper as the model is shown it, in the order of its argument. */
export function briefOf(s: WorkspaceSnapshot, { picked, words }: { picked: string[]; words: string | null }): CanvasBrief {
  const outline = outlineOf(s);
  const stages = new Set(stagesOf(s).map((n) => n.id));
  const sections: BriefSection[] = [];
  const cards: BriefCard[] = [];
  const notes: BriefNote[] = [];
  const blocks: BriefBlock[] = [];
  const pickedSet = new Set(picked);
  const addExtras = (extras: OutlineCard['extras'], on: string | null) => {
    for (const e of extras) {
      if (e.type === 'note') notes.push({ id: e.id, on, text: cut(e.payload.markdownContent, MAX.note) });
      else blocks.push({ id: e.id, kind: e.type, on, title: cut(blockTitle(e), MAX.title) });
    }
  };
  const addCards = (list: OutlineCard[], sectionId: string | null) => {
    for (const { box, extras } of list) {
      const { title, levels, paragraphs } = box.payload;
      const text = pickedSet.has(box.id) ? cut(paragraphs.map((p) => p.text).join('\n'), MAX.text) : '';
      cards.push({ id: box.id, title: cut(title, MAX.title), sectionId, takeaway: cut(levels.takeaway, MAX.takeaway), points: levels.key.slice(0, MAX.points).map((k) => cut(k, MAX.point)), ...(text ? { text } : {}) });
      addExtras(extras, box.id);
    }
  };
  const walk = (node: OutlineNode, parentId: string | null) => {
    sections.push({ id: node.id, title: cut(node.title, MAX.title), parentId, ...(node.takeaway ? { takeaway: cut(node.takeaway, MAX.takeaway) } : {}), ...(stages.has(node.id) ? { fixed: true as const } : {}) });
    addCards(node.cards, node.id);
    node.kids.forEach((k) => walk(k, node.id));
  };
  outline.chapters.forEach((c) => walk(c, null));
  addCards(outline.loose.cards, null);
  addExtras(outline.loose.extras, null);
  const links = s.edges.map((e) => ({ id: e.id, from: e.sourceBoxId, to: e.targetBoxId, kind: e.relationType, label: e.label }));
  return { title: cut(s.workspace.title, MAX.title), sections, cards, notes, blocks, links, picked: picked.slice(0, 200), words: words ? cut(words, MAX.words) : null };
}

/** The brief as the model reads it: an outline with the ids in brackets. */
export function briefText(brief: CanvasBrief): string {
  const lines = [`Paper: "${brief.title}"`, 'Outline (S = stage or section, C = card, N = note, B = other block; ids in brackets):'];
  const kidsOf = (id: string | null) => brief.sections.filter((s) => s.parentId === id);
  const cardLines = (sectionId: string | null, indent: string) => {
    for (const c of brief.cards.filter((x) => x.sectionId === sectionId)) {
      lines.push(`${indent}C [${c.id}] "${c.title}"${c.takeaway ? ` — ${c.takeaway}` : ''}`);
      for (const p of c.points) lines.push(`${indent}    · ${p}`);
      for (const n of brief.notes.filter((x) => x.on === c.id)) lines.push(`${indent}    N [${n.id}] "${n.text}"`);
      for (const b of brief.blocks.filter((x) => x.on === c.id)) lines.push(`${indent}    B [${b.id}] ${b.kind} "${b.title}"`);
    }
  };
  const walk = (id: string | null, indent: string) => {
    for (const s of kidsOf(id)) {
      lines.push(`${indent}S [${s.id}] "${s.title}"${s.fixed ? ' (a stage: add to it or rename it only)' : ''}${s.takeaway ? ` — ${s.takeaway}` : ''}`);
      cardLines(s.id, `${indent}  `);
      walk(s.id, `${indent}  `);
    }
  };
  walk(null, '');
  if (brief.cards.some((c) => c.sectionId === null)) lines.push('Outside the argument:');
  cardLines(null, '');
  for (const n of brief.notes.filter((x) => x.on === null)) lines.push(`N [${n.id}] "${n.text}"`);
  for (const b of brief.blocks.filter((x) => x.on === null)) lines.push(`B [${b.id}] ${b.kind} "${b.title}"`);
  lines.push('', 'Links:', ...(brief.links.length ? brief.links.map((l) => `[${l.id}] [${l.from}] -${l.kind}-> [${l.to}]${l.label ? ` "${l.label}"` : ''}`) : ['(none)']));
  if (brief.picked.length) lines.push('', `Picked: ${brief.picked.map((id) => `[${id}]`).join(' ')}`);
  if (brief.words) lines.push('', `Selected words: "${brief.words}"`);
  const texts = brief.cards.filter((c) => c.text);
  if (texts.length) lines.push('', 'Words of the picked cards:', ...texts.map((c) => `[${c.id}]: ${c.text}`));
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// The operations
// ---------------------------------------------------------------------------

const id = z.string().min(1).max(200);
const title = z.string().trim().min(1).max(MAX.title);
const takeaway = z.string().max(1000);
const points = z.array(z.string().max(500)).max(12);
const ref = id.optional();
const place = { in: id.nullable(), after: id.nullable().optional() };

export const EditOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add_section'), ref, title, ...place }),
  z.object({ op: z.literal('add_card'), ref, title, takeaway: takeaway.optional(), points: points.optional(), ...place }),
  z.object({ op: z.literal('add_note'), ref, text: z.string().trim().min(1).max(4000), on: id.nullable() }),
  z.object({ op: z.literal('write_card'), id, title: title.optional(), takeaway: takeaway.optional(), points: points.optional() }),
  z.object({ op: z.literal('write_note'), id, text: z.string().trim().min(1).max(4000) }),
  z.object({ op: z.literal('rename'), id, title }),
  z.object({ op: z.literal('move'), id, ...place }),
  z.object({ op: z.literal('delete'), id }),
  z.object({ op: z.literal('link'), from: id, to: id, kind: z.enum(EDIT_LINK_KINDS), label: z.string().max(60).nullable().optional() }),
  z.object({ op: z.literal('unlink'), id }),
  z.object({ op: z.literal('merge'), ids: z.array(id).min(2).max(20), title: title.optional(), takeaway: takeaway.optional(), points: points.optional() }),
]);
export type EditOp = z.infer<typeof EditOpSchema>;
export type EditOpName = EditOp['op'];
export const EDIT_OP_NAMES = ['add_section', 'add_card', 'add_note', 'write_card', 'write_note', 'rename', 'move', 'delete', 'link', 'unlink', 'merge'] as const satisfies readonly EditOpName[];

/** Why an operation was not done: not well formed; it names what the canvas does not have; it would move or take away a
 * stage, or put something beside the stages; one too many; it would change nothing. */
export type RefusalWhy = 'format' | 'unknown' | 'fixed' | 'limit' | 'nothing';
export const REFUSAL_WHYS = ['format', 'unknown', 'fixed', 'limit', 'nothing'] as const satisfies readonly RefusalWhy[];
export interface Refusal {
  index: number;
  op: string;
  why: RefusalWhy;
  id?: string;
}

type Kind = 'section' | 'card' | 'note' | 'block' | 'link';

/** What each id the model may use names. */
function kindsIn(brief: CanvasBrief): Map<string, Kind> {
  const kinds = new Map<string, Kind>();
  for (const s of brief.sections) kinds.set(s.id, 'section');
  for (const c of brief.cards) kinds.set(c.id, 'card');
  for (const n of brief.notes) kinds.set(n.id, 'note');
  for (const b of brief.blocks) kinds.set(b.id, 'block');
  for (const l of brief.links) kinds.set(l.id, 'link');
  return kinds;
}

type Named = Array<[string | null | undefined, readonly Kind[]]>;

/** The ids an operation names, each with what it has to be. */
function namesIn(op: EditOp): Named {
  const place: Named = 'in' in op ? [[op.in, ['section', 'card']], [op.after, ['section', 'card']]] : [];
  switch (op.op) {
    case 'add_section':
    case 'add_card':
      return place;
    case 'add_note':
      return [[op.on, ['card', 'block']]];
    case 'write_card':
      return [[op.id, ['card']]];
    case 'write_note':
      return [[op.id, ['note']]];
    case 'rename':
      return [[op.id, ['section', 'card']]];
    case 'move':
      return [[op.id, ['section', 'card']], ...place];
    case 'delete':
      return [[op.id, ['section', 'card', 'note', 'block']]];
    case 'link':
      // a figure supports a claim as a card does
      return [[op.from, ['card', 'block']], [op.to, ['card', 'block']]];
    case 'unlink':
      return [[op.id, ['link']]];
    case 'merge':
      return op.ids.map((x): Named[number] => [x, ['card']]);
  }
}

/** What an operation makes, under its ref. */
const madeBy = (op: EditOp): Kind | null => (op.op === 'add_section' ? 'section' : op.op === 'add_card' ? 'card' : op.op === 'add_note' ? 'note' : null);
/** A stage is not moved or taken away, and nothing is put or moved beside the stages (only a new card may stand outside
 * the argument): what it would do to a stage, or '' for beside them; null where it does neither. */
function movesStage(op: EditOp, fixed: ReadonlySet<string>): string | null {
  if ((op.op === 'move' || op.op === 'delete') && fixed.has(op.id)) return op.id;
  if ((op.op === 'add_section' || op.op === 'move') && op.in === null && !op.after) return op.op === 'move' ? op.id : '';
  return null;
}

/** The operations that are well formed and name only what the brief has (or what an earlier one made), at most
 * EDIT_LIMIT of them; the others, and why. */
export function checkOps(raw: unknown[], brief: CanvasBrief): { ops: EditOp[]; refused: Refusal[] } {
  const kinds = kindsIn(brief);
  const fixed = new Set(brief.sections.filter((s) => s.fixed).map((s) => s.id));
  const ops: EditOp[] = [];
  const refused: Refusal[] = [];
  raw.forEach((item, index) => {
    const name = item && typeof item === 'object' && typeof (item as { op?: unknown }).op === 'string' ? (item as { op: string }).op : '?';
    const parsed = EditOpSchema.safeParse(item);
    if (!parsed.success) return void refused.push({ index, op: name, why: 'format' });
    const op = parsed.data;
    if (ops.length >= EDIT_LIMIT) return void refused.push({ index, op: name, why: 'limit' });
    const wrong = namesIn(op).find(([x, may]) => typeof x === 'string' && !may.includes(kinds.get(x)!));
    if (wrong) return void refused.push({ index, op: name, why: 'unknown', id: wrong[0]! });
    const stage = movesStage(op, fixed);
    if (stage !== null) return void refused.push({ index, op: name, why: 'fixed', ...(stage ? { id: stage } : {}) });
    const made = madeBy(op);
    const opRef = 'ref' in op ? op.ref : undefined;
    if (made && opRef) kinds.set(opRef, made);
    ops.push(op);
  });
  return { ops, refused };
}

// ---------------------------------------------------------------------------
// Doing them
// ---------------------------------------------------------------------------

/** What one operation changed, as the chat lists it: `id` is what is picked on the canvas for it (for a link, its first
 * end); `title` its name (after the change), `was` the name before, `to` the name of the other end of a link. */
export interface EditChange {
  op: EditOpName;
  id: string;
  target: 'box' | 'section' | 'link' | 'none';
  title: string;
  was?: string;
  to?: string;
  kind?: RelationType;
  count?: number;
}

const cardIn = (s: WorkspaceSnapshot, x: string) => s.boxes.find((b): b is FoldBox => b.type === 'fold' && b.id === x);
const nodeIn = (s: WorkspaceSnapshot, x: string) => s.treeNodes.find((n) => n.id === x) ?? stagesOf(s).find((n) => n.id === x);
const isStage = (s: WorkspaceSnapshot, x: string): boolean => stagesOf(s).some((n) => n.id === x);
const blockIn = (s: WorkspaceSnapshot, x: string) => s.boxes.find((b) => b.id === x && isExtra(b));
const nameOf = (s: WorkspaceSnapshot, x: string): string => {
  const box = s.boxes.find((b) => b.id === x);
  if (box?.type === 'fold') return box.payload.title;
  if (box?.type === 'note') return firstLine(box.payload.markdownContent);
  if (box) return blockTitle(box);
  return nodeIn(s, x)?.title ?? '';
};

/** Where `in` / `after` point: a place in the argument; null for outside it; undefined where that is not there. */
function spotFor(s: WorkspaceSnapshot, inId: string | null, after: string | null | undefined): Spot | null | undefined {
  if (after) return nodeIn(s, after) || cardIn(s, after) ? (spotAt(s, { side: 'after', id: after }) ?? undefined) : undefined;
  if (inId === null) return null;
  return nodeIn(s, inId) || cardIn(s, inId) ? (spotAt(s, { side: 'in', id: inId }) ?? undefined) : undefined;
}

/** Words of a merged card, in the card they are in now. */
function movedQuote(quote: Quote, from: Map<string, number>, into: string): Quote {
  if (!('boxId' in quote) || !from.has(quote.boxId)) return quote;
  const offset = from.get(quote.boxId)!;
  return { ...quote, boxId: into, ranges: quote.written ? quote.ranges : quote.ranges.map((r) => ({ ...r, paragraphIndex: r.paragraphIndex + offset })) };
}

function merge(s: WorkspaceSnapshot, ids: string[], edit: { title?: string; takeaway?: string; points?: string[] }): WorkspaceSnapshot {
  const [into, ...rest] = ids.map((x) => cardIn(s, x)!);
  const offsets = new Map<string, number>();
  let paragraphs = into.payload.paragraphs;
  let termOccurrences = into.payload.termOccurrences;
  let citationMentions = into.payload.citationMentions;
  for (const c of rest) {
    const offset = paragraphs.length;
    offsets.set(c.id, offset);
    paragraphs = [...paragraphs, ...c.payload.paragraphs];
    termOccurrences = [...termOccurrences, ...c.payload.termOccurrences.map((t) => ({ ...t, paragraphIndex: t.paragraphIndex + offset, isFirstInPaper: false }))];
    citationMentions = [...citationMentions, ...c.payload.citationMentions.map((m) => ({ ...m, paragraphIndex: m.paragraphIndex + offset }))];
  }
  const all = [into, ...rest];
  const ranges = all.map((c) => c.payload.pages).filter((p): p is [number, number] => !!p);
  const sourceId = into.payload.sourceId ?? rest.find((c) => c.payload.sourceId)?.payload.sourceId ?? null;
  const merged: FoldBox = {
    ...into,
    payload: {
      ...into.payload,
      sourceId,
      paragraphs,
      termOccurrences,
      citationMentions,
      levels: { takeaway: (edit.takeaway ?? into.payload.levels.takeaway).trim(), key: edit.points ?? all.flatMap((c) => c.payload.levels.key) },
      userEdited: true,
      ...(ranges.length && !paragraphs.length ? { pages: [Math.min(...ranges.map((r) => r[0])), Math.max(...ranges.map((r) => r[1]))] as [number, number] } : {}),
    },
  };
  const gone = new Set(rest.map((c) => c.id));
  const boxes = s.boxes.map((b): CanvasBox => {
    if (b.id === into.id) return merged;
    let next = b;
    if (isExtra(next) && next.homeId && gone.has(next.homeId)) next = { ...next, homeId: into.id };
    const quote = 'quote' in next.payload ? (next.payload as { quote?: Quote }).quote : undefined;
    if (quote) {
      const moved = movedQuote(quote, offsets, into.id);
      if (moved !== quote) next = { ...next, payload: { ...next.payload, quote: moved } } as CanvasBox;
    }
    return next;
  });
  const repointed = s.edges.map((e) => ({ ...e, sourceBoxId: gone.has(e.sourceBoxId) ? into.id : e.sourceBoxId, targetBoxId: gone.has(e.targetBoxId) ? into.id : e.targetBoxId }));
  const withoutOthers = removeBoxes({ ...s, boxes, edges: [] }, rest.map((c) => c.id));
  const linked = addLinks(withoutOthers, repointed);
  return edit.title ? rename(linked, into.id, edit.title) : linked;
}

/** Does `ops` on `snapshot` (which it does not change): what came out, what changed, and what was not done. */
export function applyEdits(snapshot: WorkspaceSnapshot, ops: readonly EditOp[]): { snapshot: WorkspaceSnapshot; changes: EditChange[]; refused: Refusal[] } {
  const refs = new Map<string, string>();
  const real = (x: string): string => refs.get(x) ?? x;
  const changes: EditChange[] = [];
  const refused: Refusal[] = [];
  let s = snapshot;

  ops.forEach((op, index) => {
    const no = (why: RefusalWhy, x?: string) => void refused.push({ index, op: op.op, why, ...(x ? { id: x } : {}) });
    const done = (next: WorkspaceSnapshot, change: EditChange | null) => {
      if (next === s || !change) return no('nothing');
      s = next;
      changes.push(change);
    };
    switch (op.op) {
      case 'add_section': {
        const spot = spotFor(s, op.in === null ? null : real(op.in), op.after && real(op.after));
        if (spot === undefined) return no('unknown', op.after ?? op.in ?? undefined);
        if (spot === null) return no('fixed');
        const made = newId('tn');
        const next = addSection(s, { id: made, title: op.title.trim() }, spot);
        if (op.ref) refs.set(op.ref, made);
        return done(next, { op: op.op, id: made, target: 'section', title: op.title.trim() });
      }
      case 'add_card': {
        const spot = spotFor(s, op.in === null ? null : real(op.in), op.after && real(op.after));
        if (spot === undefined) return no('unknown', op.after ?? op.in ?? undefined);
        const card = createBox({ type: 'fold', workspaceId: s.workspace.id, payload: { title: op.title.trim(), status: 'ready', userEdited: true, levels: { takeaway: (op.takeaway ?? '').trim(), key: op.points ?? [] } } });
        const next = addCard(s, card, spot);
        if (op.ref) refs.set(op.ref, card.id);
        return done(next, { op: op.op, id: card.id, target: 'box', title: card.payload.title });
      }
      case 'add_note': {
        const on = op.on === null ? (cardsOf(outlineOf(s))[0]?.box.id ?? null) : real(op.on);
        if (on !== null && !cardIn(s, on) && !blockIn(s, on)) return no('unknown', op.on ?? undefined);
        const text = op.text.trim();
        const note = createBox({ type: 'note', workspaceId: s.workspace.id, homeId: on, payload: { markdownContent: text, wikilinks: parseWikilinks(text) } });
        if (op.ref) refs.set(op.ref, note.id);
        return done({ ...s, boxes: [...s.boxes, note] }, { op: op.op, id: note.id, target: 'box', title: firstLine(text) });
      }
      case 'write_card': {
        const x = real(op.id);
        const card = cardIn(s, x);
        if (!card) return no('unknown', op.id);
        let next = op.title ? rename(s, x, op.title) : s;
        const levels = card.payload.levels;
        const key = op.points ?? levels.key;
        const sentence = (op.takeaway ?? levels.takeaway).trim();
        if (sentence !== levels.takeaway || key.join('\n') !== levels.key.join('\n')) {
          next = { ...next, boxes: next.boxes.map((b) => (b.id === x && b.type === 'fold' ? { ...b, payload: { ...b.payload, levels: { takeaway: sentence, key }, userEdited: true } } : b)) };
        }
        return done(next, { op: op.op, id: x, target: 'box', title: nameOf(next, x) });
      }
      case 'write_note': {
        const x = real(op.id);
        const note = s.boxes.find((b) => b.id === x && b.type === 'note');
        if (!note || note.type !== 'note') return no('unknown', op.id);
        const text = op.text.trim();
        if (note.payload.markdownContent === text) return no('nothing');
        const written = { ...note, payload: { ...note.payload, markdownContent: text, wikilinks: parseWikilinks(text) } };
        return done({ ...s, boxes: s.boxes.map((b) => (b === note ? written : b)) }, { op: op.op, id: x, target: 'box', title: firstLine(text) });
      }
      case 'rename': {
        const x = real(op.id);
        if (!nodeIn(s, x) && !cardIn(s, x)) return no('unknown', op.id);
        const was = nameOf(s, x);
        return done(rename(s, x, op.title), { op: op.op, id: x, target: nodeIn(s, x) ? 'section' : 'box', title: op.title.trim(), was });
      }
      case 'move': {
        const x = real(op.id);
        if (!nodeIn(s, x) && !cardIn(s, x)) return no('unknown', op.id);
        if (isStage(s, x)) return no('fixed', x);
        const spot = spotFor(s, op.in === null ? null : real(op.in), op.after && real(op.after));
        if (spot === undefined) return no('unknown', op.after ?? op.in ?? undefined);
        if (spot === null) return no('fixed', x);
        const to = nameOf(s, spot.parentId);
        return done(move(s, x, spot), { op: op.op, id: x, target: nodeIn(s, x) ? 'section' : 'box', title: nameOf(s, x), to });
      }
      case 'delete': {
        const x = real(op.id);
        if (isStage(s, x)) return no('fixed', x);
        const name = nameOf(s, x);
        if (nodeIn(s, x)) return done(removeSection(s, x), { op: op.op, id: x, target: 'none', title: name });
        if (s.boxes.some((b) => b.id === x)) return done(removeBoxes(s, [x]), { op: op.op, id: x, target: 'none', title: name });
        return no('unknown', op.id);
      }
      case 'link': {
        const [from, to] = [real(op.from), real(op.to)];
        const there = (x: string) => cardIn(s, x) ?? blockIn(s, x);
        if (!there(from) || !there(to)) return no('unknown', there(from) ? op.to : op.from);
        const edge: CanvasEdge = createEdge({ workspaceId: s.workspace.id, sourceBoxId: from, targetBoxId: to, relationType: op.kind, label: op.kind === 'custom' ? (op.label ?? null) : null });
        return done(addLinks(s, [edge]), { op: op.op, id: from, target: 'link', title: nameOf(s, from), to: nameOf(s, to), kind: op.kind });
      }
      case 'unlink': {
        const edge = s.edges.find((e) => e.id === real(op.id));
        if (!edge) return no('unknown', op.id);
        return done({ ...s, edges: s.edges.filter((e) => e !== edge) }, { op: op.op, id: edge.sourceBoxId, target: 'box', title: nameOf(s, edge.sourceBoxId), to: nameOf(s, edge.targetBoxId), kind: edge.relationType });
      }
      case 'merge': {
        const all = [...new Set(op.ids.map(real))];
        const missing = all.find((x) => !cardIn(s, x));
        if (missing) return no('unknown', missing);
        if (all.length < 2) return no('nothing');
        const next = merge(s, all, op);
        return done(next, { op: op.op, id: all[0], target: 'box', title: nameOf(next, all[0]), count: all.length });
      }
    }
  });
  return { snapshot: s, changes, refused };
}

/** What a turn changed, in a line each, for the model to read in a later turn. */
export function editSummary(changes: readonly EditChange[]): string {
  return changes.map((c) => `${c.op} "${c.title}"${c.to ? ` → "${c.to}"` : ''}${c.kind ? ` (${c.kind})` : ''}`).join('\n');
}
