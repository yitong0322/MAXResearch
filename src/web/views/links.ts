// Lines between cards, and from a figure to the cards it bears on. A figure of a paper bears on three cards or so, too many
// to draw them all. A line is drawn where the two stand near each other in the view (one right after the other in the
// paper; two cards, also within one chapter) and while one of them or the link itself is picked; both carry a small tag
// that names the other one everywhere else. In the tree a name has a sign for those of its cards to other cards.
import { cardsOf, sectionsOf, type Outline } from '../../shared/outline';
import { EVIDENCE_RELATIONS } from '../../shared/types';
import type { CanvasEdge, ColorFamily, ExtraBox, FoldBox, PaperView, RelationType } from '../../shared/types';
import { isCjk } from '../../shared/words';
import { familyVar } from '../components/shared/colors';
import type { Item, Rect, ViewLayout } from './layout';
import { FRAME_HEAD, FRAME_PAD } from './nestedLayout';
import { readingOrder } from './readLayout';

/** `text`: the colour of its name, dark enough to read; `means`: what one says with it, from the one to the other. */
interface LinkStyle { label: string; means?: string; color: string; text: string; dash?: string; width: number }
const tone = (family: ColorFamily) => ({ color: familyVar(family, 'solid'), text: familyVar(family, 'text') });

export const LINK_STYLES: Record<RelationType, LinkStyle> = {
  supports_claim: { label: '实验数据支撑', means: '这一张的实验数据支撑那一张的说法', ...tone('green'), width: 2 },
  ablation_proof: { label: '消融印证', means: '这一张的消融实验印证那一张的设计', ...tone('teal'), width: 2 },
  unverified_assumption: { label: '仅作者假设', means: '那一张的说法，这一张并没有真正检验，只是作者的假设', ...tone('orange'), dash: '6 4', width: 2 },
  citation_ref: { label: '引用', means: '这一张引用那一张', ...tone('purple'), dash: '2 4', width: 1.5 },
  custom: { label: '连线', ...tone('gray'), width: 1.5 },
};

export interface CardLink {
  id: string;
  edge: CanvasEdge;
  kind: RelationType;
  label: string;
  from: string;
  to: string;
  names: { from: string; to: string };
  /** Between two cards; else a figure or a cited paper is at one end. */
  cards: boolean;
  /** Not drawn as a line in this view unless one of the two is picked; they are tagged instead. */
  far: boolean;
}

function nameOf(box: FoldBox | ExtraBox): string {
  switch (box.type) {
    case 'figure_table':
      return box.payload.label;
    case 'citation':
      return box.payload.paper.meta.title;
    case 'qa':
      return '追问';
    case 'note':
      return '笔记';
    default:
      return box.payload.title;
  }
}

/** `openIn`: in the folded file, the open section each card shows in; a line does not leave it. */
export function linksOf(outline: Outline, edges: readonly CanvasEdge[], view: PaperView, openIn?: ReadonlyMap<string, string>): CardLink[] {
  /** `order`: among what stands beside the pages; what stands under a card has none of its own. */
  const places = new Map<string, { name: string; cardId: string; isCard: boolean; homeId: string | null; chapter: number; order: number }>();
  const chapterOf = new Map(sectionsOf(outline).flatMap((s) => s.cards.map((c) => [c, s.chapter] as const)));
  for (const card of cardsOf(outline)) {
    for (const box of [card.box, ...card.extras]) {
      const isCard = box.type === 'fold';
      places.set(box.id, { name: nameOf(box), cardId: card.box.id, isCard, homeId: isCard ? null : box.homeId, chapter: chapterOf.get(card) ?? -1, order: NaN });
    }
  }
  readingOrder(outline).forEach((e, i) => (places.get(e.id)!.order = i));
  return edges.flatMap((edge) => {
    const [a, b] = [places.get(edge.sourceBoxId), places.get(edge.targetBoxId)];
    const kind = edge.relationType;
    if (!a || !b || a === b) return [];
    // a cited paper that stands with the card that cites it says so by standing there
    if (kind === 'citation_ref' && (b.homeId === edge.sourceBoxId || a.homeId === edge.targetBoxId)) return [];
    const together = !openIn || (openIn.has(edge.sourceBoxId) && openIn.get(edge.sourceBoxId) === openIn.get(edge.targetBoxId));
    const cards = a.isCard && b.isCard;
    // what the figures show would be too many lines; what the user says of two cards is not
    const isEvidence = !cards && (EVIDENCE_RELATIONS as readonly RelationType[]).includes(kind);
    const near = view === 'read' ? together && Math.abs(a.order - b.order) === 1 : !isEvidence && a.chapter === b.chapter && a.cardId !== b.cardId;
    return [{ id: edge.id, edge, kind, label: edge.label?.trim() || LINK_STYLES[kind].label, from: edge.sourceBoxId, to: edge.targetBoxId, names: { from: a.name, to: b.name }, cards, far: !near }];
  });
}

/** Links of one kind that go the same way, with what is at their other ends; `cards`: those are links between cards. */
export interface Tag { kind: RelationType; label: string; way: 'to' | 'from'; cards: boolean; ends: Array<{ linkId: string; boxId: string; title: string }> }

/** For each card or figure, its links that are not drawn as a line. */
export function tagsOf(links: readonly CardLink[]): Map<string, Tag[]> {
  const tags = new Map<string, Tag[]>();
  for (const { id: linkId, kind, label, from, to, names, cards } of links.filter((l) => l.far)) {
    for (const [me, boxId, title, way] of [[from, to, names.to, 'to'], [to, from, names.from, 'from']] as const) {
      const mine = tags.get(me) ?? tags.set(me, []).get(me)!;
      const same = mine.find((t) => t.kind === kind && t.label === label && t.way === way && t.cards === cards);
      if (same) same.ends.push({ linkId, boxId, title });
      else mine.push({ kind, label, way, cards, ends: [{ linkId, boxId, title }] });
    }
  }
  return tags;
}

/** The card or figure one means by pressing a piece, to link it: in the tree the card of a name. */
export function linkEnd(view: PaperView, i: Item): string | null {
  if (i.kind === 'card') return i.card.box.id;
  if (i.kind === 'extra') return i.box.type === 'figure_table' ? i.box.id : null;
  return i.kind === 'label' && view === 'tree' ? (i.node.cards[0]?.box.id ?? null) : null;
}

/** The tags written on a piece: on a card or a figure its own, in the tree on a name those of its cards. */
export const tagsAt = (view: PaperView, i: Item, tags: ReadonlyMap<string, Tag[]>): Tag[] | undefined =>
  i.kind === 'card' || i.kind === 'extra' ? tags.get(i.id) : i.kind === 'label' && view === 'tree' ? i.node.cards.map((c) => tags.get(c.box.id)).find(Boolean) : undefined;

interface Point { x: number; y: number }

export interface Line {
  id: string;
  link: CardLink;
  d: string;
  /** The arrowhead as polygon points, the tip last. */
  head: string;
  label: Point;
}

const HEAD = 9;
const WING = 5;
/** About the size of the longest name of a kind. */
export const LABEL: { w: number; h: number } = { w: 84, h: 20 };
const LONGEST = 168;
/** About how much room the name of a line takes (paper.css: `.mx-link-name`, which cuts a longer one). */
export const nameWidth = (name: string): number => Math.min(LONGEST, Math.max(LABEL.w, [...name].reduce((w, letter) => w + (isCjk(letter) ? 11 : 6.5), 16)));

type Way = 'left' | 'right' | 'up' | 'down';
function arrow({ x, y }: Point, way: Way): string {
  const back = way === 'right' || way === 'down' ? -HEAD : HEAD;
  const wings = way === 'left' || way === 'right' ? [[x + back, y - WING], [x + back, y + WING]] : [[x - WING, y + back], [x + WING, y + back]];
  return [...wings, [x, y]].map((p) => p.join(',')).join(' ');
}

const meets = (p: Point, w: number, r: Rect) => p.x + w / 2 > r.x && p.x - w / 2 < r.x + r.w && p.y + LABEL.h / 2 > r.y && p.y - LABEL.h / 2 < r.y + r.h;
const along = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9];

/** The piece that shows each card and figure: itself, or the card or name it is told on. */
export function piecesOf(layout: ViewLayout): Map<string, Item> {
  const at = new Map<string, Item>();
  for (const i of layout.items) {
    for (const c of i.kind === 'card' ? [i.card] : i.kind === 'label' ? i.node.cards : []) for (const b of [c.box, ...c.extras]) at.set(b.id, i);
  }
  for (const i of layout.items) if (i.kind === 'extra') at.set(i.box.id, i);
  return at;
}

/** `picked`: cards, figures or pieces whose lines are drawn however far they go, a name in the tree with its card; and the
 * link `linkId`. Never in the whole file, where a line would run through all that stands between the two. Those that are
 * near come first, so one that comes and goes with what is picked moves none of them. */
export function drawLinks(view: PaperView, layout: ViewLayout, links: readonly CardLink[], picked: ReadonlySet<string> = new Set(), linkId: string | null = null): Line[] {
  const at = piecesOf(layout);
  const solids = layout.items.filter((i) => i.kind !== 'frame' && i.kind !== 'heading');
  const named: Rect[] = [];
  /** The first of these places where a name, `w` wide, covers neither a card nor another name, else the first. */
  const freeAt = (w: number) => (points: Point[]): Point => {
    const p = points.find((q) => ![...solids, ...named].some((r) => meets(q, w, r))) ?? points[0];
    named.push({ x: p.x - w / 2, y: p.y - LABEL.h / 2, w, h: LABEL.h });
    return p;
  };
  /** The first point of a line where its name covers neither a card nor another name. */
  const freeSpot = (w: number) => (point: (t: number) => Point): Point => freeAt(w)(along.map(point));
  const draw = view === 'read' ? readLine : view === 'nested' ? nestedLine : treeLine(layout);
  const isPicked = (i: Item) => picked.has(i.id) || (i.kind === 'label' && i.node.cards.some((c) => picked.has(c.box.id)));
  const lit = (link: CardLink, a: Item, b: Item) => view !== 'read' && (link.id === linkId || picked.has(link.from) || picked.has(link.to) || isPicked(a) || isPicked(b));
  const ends = links.flatMap((link) => {
    const [a, b] = [at.get(link.from), at.get(link.to)];
    return a && b && a !== b && (!link.far || lit(link, a, b)) ? [{ link, a, b }] : [];
  });
  const drawn = new Set<string>();
  return [...ends.filter((e) => !e.link.far), ...ends.filter((e) => e.link.far)].flatMap(({ link, a, b }) => {
    // two figures told on one card can bear on the same one
    const same = [a.id, b.id, link.kind, link.label].join(' ');
    if (drawn.has(same)) return [];
    drawn.add(same);
    const w = nameWidth(link.label);
    return [{ id: link.id, link, ...draw(a, b, { layout, w, freeSpot: freeSpot(w), freeAt: freeAt(w) }) }];
  });
}

/** `w`: how wide the name of the line is. */
interface Help { layout: ViewLayout; w: number; freeSpot(point: (t: number) => Point): Point; freeAt(points: Point[]): Point }
type Drawn = Pick<Line, 'd' | 'head' | 'label'>;

/** Where a card ends, with all that stands under it. */
const endOf = (card: Item, layout: ViewLayout) => Math.max(...layout.items.filter((i) => i === card || i.parent === card.id).map((i) => i.y + i.h));

/** A line that comes down to the first card of a box would go through the name of the box. */
const meetsName = (a: Item, b: Item, layout: ViewLayout) => layout.items.some((i) => i.kind === 'frame' && i.id === b.parent && i.y > a.y && i.y + FRAME_HEAD === b.y && i.x + FRAME_PAD === b.x);

/** Straight down, from the upper card with all that stands under it to the top of the lower one. It goes round what was
 * made for the pages between the two, or it would seem to come from there. */
function readLine(a: Item, b: Item, { layout, w }: Help): Drawn {
  const down = a.y < b.y;
  const [upper, lower] = down ? [a, b] : [b, a];
  const x = upper.x + 34;
  const [top, bottom] = [endOf(upper, layout), lower.y];
  const [from, to] = [down ? top : top + HEAD, down ? bottom - HEAD : bottom];
  const between = layout.items.filter((i) => (i.kind === 'card' || i.kind === 'extra') && i.y >= top && i.y < bottom && i.x <= x && x < i.x + i.w);
  const first = Math.min(...between.map((i) => i.y));
  const last = Math.max(top, ...between.map((i) => i.y + i.h));
  let round = '';
  let label = { x: x + 8 + w / 2, y: (last + bottom) / 2 };
  if (between.length) {
    const [out, back] = [Math.min(top + ROUND.down, (top + first) / 2 + HEAD / 2), bottom - ROUND.down];
    const beside = upper.x - ROUND.beside;
    const r = Math.min(TURN, out - from, to - back);
    round = ` V ${out - r} Q ${x} ${out} ${x - r} ${out} H ${beside + r} Q ${beside} ${out} ${beside} ${out + r} V ${back - r} Q ${beside} ${back} ${beside + r} ${back} H ${x - r} Q ${x} ${back} ${x} ${back + r}`;
    label = { x: beside + 8 + w / 2, y: (last + back) / 2 };
  }
  return { d: `M ${x} ${from}${round} V ${to}`, head: down ? arrow({ x, y: bottom }, 'down') : arrow({ x, y: top }, 'up'), label };
}
/** How far down a line goes round something, and how far beside it. */
const ROUND = { down: 22, beside: 12 };

/** So far apart two cards stand side by side: less than a card is wide. */
const BESIDE = 200;
/** Half the room between two rows (nestedLayout). */
const ABOVE = 17;

function nestedLine(a: Item, b: Item, { layout, freeSpot, freeAt }: Help): Drawn {
  const gap = b.x - (a.x + a.w);
  const back = a.x - (b.x + b.w);
  if (Math.abs(a.y - b.y) < 60 && ((gap > 0 && gap < BESIDE) || (back > 0 && back < BESIDE))) {
    const [x1, x2, way]: [number, number, Way] = gap > 0 ? [a.x + a.w, b.x, 'right'] : [a.x, b.x + b.w, 'left'];
    const y = Math.max(a.y, b.y) + 22;
    // its name over the gap: above the row, where it stands between two rows, but under it in the first row of a box,
    // whose name is above that
    const [x, top, bottom] = [(x1 + x2) / 2, Math.min(a.y, b.y), Math.max(a.y + a.h, b.y + b.h)];
    const first = layout.items.some((i) => i.kind === 'frame' && i.y + FRAME_HEAD === top && i.x < x && x < i.x + i.w);
    const [above, under] = [{ x, y: top - ABOVE }, { x, y: bottom + ABOVE }];
    return { d: `M ${x1} ${y} H ${x2 - (gap > 0 ? HEAD : -HEAD)}`, head: arrow({ x: x2, y }, way), label: freeAt(first ? [under, above] : [above, under]) };
  }
  let points: [Point, Point, Point, Point];
  let way: Way;
  const end = endOf(a, layout);
  if (b.y > end - 10) {
    const across = meetsName(a, b, layout) ? 0.75 : 0.5;
    const [p, q] = [{ x: a.x + a.w * across, y: end }, { x: b.x + b.w * across, y: b.y }];
    const half = (q.y - p.y) / 2;
    const reach = Math.max(Math.min(40, half + 8), half);
    points = [p, { x: p.x, y: p.y + reach }, { x: q.x, y: q.y - reach }, q];
    way = 'down';
  } else {
    const right = b.x > a.x;
    const [p, q] = [{ x: right ? a.x + a.w : a.x, y: a.y + Math.min(40, a.h / 2) }, { x: right ? b.x : b.x + b.w, y: b.y + Math.min(40, b.h / 2) }];
    const reach = Math.max(60, Math.abs(q.x - p.x) / 2) * (right ? 1 : -1);
    points = [p, { x: p.x + reach, y: p.y }, { x: q.x - reach, y: q.y }, q];
    way = right ? 'right' : 'left';
  }
  const [from, p1, p2, p3] = points;
  const to: Point = way === 'down' ? { x: p3.x, y: p3.y - HEAD } : { x: p3.x + (way === 'right' ? -HEAD : HEAD), y: p3.y };
  const bezier = (t: number): Point => {
    const u = 1 - t;
    const mix = (k: 'x' | 'y') => u ** 3 * from[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t ** 3 * to[k];
    return { x: mix('x'), y: mix('y') };
  };
  return { d: `M ${from.x} ${from.y} C ${[p1, p2, to].map((p) => `${p.x} ${p.y}`).join(' ')}`, head: arrow(p3, way), label: freeSpot(bezier) };
}

const OUT = 26;
const LANE = 18;
const TURN = 14;

/**
 * Straight down between two names of one column that names further right keep apart, else round the right side of
 * everything between the two; lines over the same rows run side by side.
 */
function treeLine(layout: ViewLayout) {
  const lanes: Array<{ x: number; top: number; bottom: number }> = [];
  return (a: Item, b: Item, { w, freeSpot }: Help): Drawn => {
    const down = b.y > a.y ? 1 : -1;
    const [upper, lower] = down > 0 ? [a, b] : [b, a];
    const gap = lower.y - upper.y - upper.h;
    const x0 = a.x + LABEL.w / 2 + 2;
    if (a.x === b.x && gap > LABEL.h + 2 * HEAD && !layout.items.some((i) => i.y > upper.y && i.y < lower.y && i.x < a.x + 2 + w && i.x + i.w > a.x)) {
      const [y1, y2] = down > 0 ? [upper.y + upper.h, lower.y] : [lower.y, upper.y + upper.h];
      return { d: `M ${x0} ${y1} V ${y2 - HEAD * down}`, head: arrow({ x: x0, y: y2 }, down > 0 ? 'down' : 'up'), label: { x: a.x + 2 + w / 2, y: (y1 + y2) / 2 } };
    }
    const from = { x: a.x + a.w, y: a.y + a.h / 2 + 5 * down };
    const to = { x: b.x + b.w, y: b.y + b.h / 2 - 5 * down };
    const [top, bottom] = [Math.min(from.y, to.y), Math.max(from.y, to.y)];
    const beside = layout.items.filter((i) => i.y < bottom && i.y + i.h > top).map((i) => i.x + i.w);
    let x = Math.max(from.x, to.x, ...beside) + OUT;
    while (lanes.some((l) => l.top < bottom && top < l.bottom && Math.abs(l.x - x) < LANE)) x += LANE;
    lanes.push({ x, top, bottom });
    const r = Math.min(TURN, (bottom - top) / 2);
    return {
      d: `M ${from.x} ${from.y} H ${x - r} Q ${x} ${from.y} ${x} ${from.y + r * down} V ${to.y - r * down} Q ${x} ${to.y} ${x - r} ${to.y} H ${to.x + HEAD}`,
      head: arrow(to, 'left'),
      // it begins where the line went out from what stands furthest right, so it lies on none of that
      label: freeSpot((t) => ({ x: x - OUT + w / 2, y: from.y + (to.y - from.y) * t })),
    };
  };
}

/** The line one pulls from a card: straight from its border to a place, or to the border of another card. `unit` is how much
 * a pixel of the window is. Null while that place is on the card itself. */
export function pullLine(from: Rect, to: Point | Rect, unit: number): { d: string; head: string } | null {
  const middle = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  /** How far from the middle of a card towards a place its border is, as a part of the way. */
  const border = (r: Rect, p: Point): number => {
    const m = middle(r);
    return Math.min(r.w / 2 / Math.abs(p.x - m.x), r.h / 2 / Math.abs(p.y - m.y));
  };
  const [a, b] = [middle(from), 'w' in to ? middle(to) : to];
  const leave = border(from, b);
  const arrive = 1 - ('w' in to ? border(to, a) : 0);
  if (!(leave < arrive)) return null;
  const at = (t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const [start, tip] = [at(leave), at(arrive)];
  const long = Math.hypot(tip.x - start.x, tip.y - start.y);
  const [ux, uy] = [(tip.x - start.x) / long, (tip.y - start.y) / long];
  const [back, wing] = [HEAD * 1.2 * unit, WING * 1.2 * unit];
  const foot = { x: tip.x - ux * back, y: tip.y - uy * back };
  return {
    d: `M ${start.x} ${start.y} L ${foot.x} ${foot.y}`,
    head: [[foot.x - uy * wing, foot.y + ux * wing], [foot.x + uy * wing, foot.y - ux * wing], [tip.x, tip.y]].map((p) => p.join(',')).join(' '),
  };
}

export interface CiteLine { cardId: string; bar: Rect; d: string }

/** 通读: the bar beside the pages a card speaks about, and the line from it to the title of the card. */
export function citeLines(layout: ViewLayout): CiteLine[] {
  const cards = new Map(layout.items.map((i) => [i.id, i]));
  return (layout.cites ?? []).flatMap(({ cardId, lane, x, top, bottom }) => {
    const card = cards.get(cardId);
    if (!card) return [];
    const bar = { x: x + lane * BAR_STEP, y: top + 12, w: 4, h: bottom - top - 24 };
    const start = bar.x + bar.w;
    const y = card.y + TITLE_Y;
    if (y >= bar.y && y <= bar.y + bar.h - 8) return [{ cardId, bar, d: `M ${start} ${y} H ${card.x}` }];
    const leave = y < bar.y ? bar.y + 10 : bar.y + bar.h - 10;
    return [{ cardId, bar, d: `M ${start} ${leave} H ${start + 20} V ${y} H ${card.x}` }];
  });
}
const BAR_STEP = 8;
/** The middle of the first line of a card. */
const TITLE_Y = 25;
