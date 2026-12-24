// What the user adds to the paper: notes, questions, interactive demos, the papers it cites. Each stands with a card, a
// figure or a cited paper (`homeId`), with a page of the file (`page`), or with neither; where that is on the canvas is
// up to the view. Adding and moving are one undo step each; the block is picked then, and to a new one the canvas goes.
import { isOnPage, isWorded, paragraphsIn, quoteOf } from '../../../shared/cardText';
import { createBox, createEdge, emptyPaperMeta, unverifiedPaper } from '../../../shared/factories';
import { cardOfWords, cardsOf, isExtra, standTogether } from '../../../shared/outline';
import { paperKey } from '../../../shared/text';
import type { CanvasBox, CanvasEdge, CitationCardBox, ColorFamily, ExtraBox, HighlightBox, InteractiveBox, MarkStyle, NoteBox, QABox, Quote, ReadNextItem } from '../../../shared/types';
import { findWords } from '../../../shared/words';
import { outlineIn } from '../../store/paper';
import { pickBoxes } from '../../store/picked';
import { selectNothing } from '../../store/selected';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { covers } from '../../utils/pageWords';
import type { ViewLayout } from '../../views/layout';
import { spotForWords, type BesidePage, type Target } from '../../views/spots';
import { fillCitationCard } from './citations';

/** Where a block that was just added is written in: it comes up there with the cursor in it. */
type Desk = 'canvas' | 'original';
const fresh = new Map<string, Desk>();
/** Whether a block was just added to be written in here; true once only. */
export const takeFresh = (id: string, here: Desk = 'canvas'): boolean => fresh.get(id) === here && fresh.delete(id);

/** What something said about a box stands with: the card, figure or cited paper itself, or what the block stands with;
 * with marked words, the card that has them. */
export function homeOf(box: CanvasBox): string | null {
  if (box.type === 'fold' || box.type === 'figure_table' || box.type === 'citation') return box.id;
  if (box.type !== 'highlight') return box.homeId;
  const outline = outlineIn(useWorkspaceStore.getState());
  return (outline && cardsOf(outline).find((c) => c.highlights.some((h) => h.id === box.id))?.box.id) ?? null;
}
const placeBy = (box: CanvasBox): Pick<ExtraBox, 'homeId' | 'page'> => {
  const homeId = homeOf(box);
  return { homeId, page: homeId || !isExtra(box) ? null : box.page };
};

/** The card, figure or cited paper that is selected, or that of the block that is. */
export function selectedHome(): string | null {
  const state = useWorkspaceStore.getState();
  for (const id of state.ui.selectedBoxIds) {
    const box = findBox(state, id);
    const home = box && homeOf(box);
    if (home) return home;
  }
  return null;
}

/** The blocks beside a page at the heights they stand at now: what comes to them then comes where it was put. */
const asTheyStand = (boxes: CanvasBox[], { others }: BesidePage): CanvasBox[] =>
  boxes.map((b) => (isExtra(b) && b.page && others[b.id] !== undefined ? { ...b, page: { ...b.page, y: others[b.id] } } : b));

interface Adding {
  beside?: BesidePage | null;
  edges?: CanvasEdge[];
  /** The box it was made from, which goes. */
  instead?: CanvasBox;
  /** Nothing else on the screen changes. */
  stay?: boolean;
}

function add<T extends ExtraBox>(box: T, { beside, edges = [], instead, stay }: Adding = {}): T {
  const store = useWorkspaceStore.getState();
  store.change((s) => ({
    ...s,
    boxes: [...(beside ? asTheyStand(s.boxes, beside) : s.boxes).filter((b) => b.id !== instead?.id), box],
    edges: edges.length ? [...s.edges, ...edges] : s.edges,
  }));
  if (stay) return box;
  pickBoxes([box.id]);
  store.focusBox(box.id);
  return box;
}

/** Gives up a block in which nothing is written, or a link that says nothing: as if it had never been made, when that was
 * the last thing done. */
export function giveUp(id: string): void {
  const { past, undo } = useWorkspaceStore.getState();
  const before = past[past.length - 1];
  if (before && ![...before.boxes, ...before.edges].some((x) => x.id === id)) undo();
}

/** Something new for a page of the file. */
export function addForPage(type: 'note' | 'qa' | 'interactive', beside: BesidePage): ExtraBox | null {
  const s = useWorkspaceStore.getState().snapshot;
  if (!s) return null;
  const box = createBox<'note' | 'qa' | 'interactive'>({ type, workspaceId: s.workspace.id, page: beside.spot });
  if (type !== 'interactive') fresh.set(box.id, 'canvas');
  return add(box, { beside });
}

/** Marks words in a colour, highlighted or with a line under them: it takes the place of those of its kind that it covers
 * (that have no other words); the other kind stays. */
export function addHighlight(quote: Quote, color: ColorFamily, style: MarkStyle = 'highlight'): void {
  const store = useWorkspaceStore.getState();
  if (!store.snapshot) return;
  const box = createBox({ type: 'highlight', workspaceId: store.snapshot.workspace.id, payload: { quote, color, ...(style === 'underline' ? { style } : {}) } });
  const isCovered = (b: CanvasBox, boxes: readonly CanvasBox[]) => b.type === 'highlight' && (b.payload.style ?? 'highlight') === style && covers(quote, b.payload.quote, boxes);
  store.change((s) => ({ ...s, boxes: [...s.boxes.filter((b) => !isCovered(b, s.boxes)), box] }));
  selectNothing();
}

export interface About {
  /** What is on the canvas: the block stands beside the page as high as the words, where the page is there. */
  layout?: ViewLayout | null;
  /** The card or figure whose original one is reading: the block stands with it. */
  home?: CanvasBox | null;
  /** A note about a highlight takes its words over, and its colour. */
  highlight?: HighlightBox | null;
  /** The note is written in the original that is open large, where one goes on reading. */
  stay?: boolean;
}

/** A note written right about words that are in no colour yet. */
const PLAIN: ColorFamily = 'orange';

/** A note or a question about words; where nothing says where to put it, it stands with the card that has them. */
export function addAbout(type: 'note' | 'qa', quote: Quote, { layout, home, highlight, stay }: About): NoteBox | QABox | null {
  const state = useWorkspaceStore.getState();
  if (!state.snapshot) return null;
  const beside = layout ? spotForWords(layout, quote) : null;
  const from = home ?? (isOnPage(quote) ? (beside ? null : cardOfWords(outlineIn(state)!, quote)?.box) : findBox(state, quote.boxId));
  const box = createBox<'note' | 'qa'>({
    type,
    workspaceId: state.snapshot.workspace.id,
    ...(from ? placeBy(from) : { homeId: null, page: beside?.spot ?? null }),
    payload: { quote, ...(type === 'note' ? { colorTheme: highlight?.payload.color ?? PLAIN } : {}) },
  }) as NoteBox | QABox;
  const stays = stay && type === 'note';
  fresh.set(box.id, stays ? 'original' : 'canvas');
  selectNothing();
  return add(box, { beside: from ? null : beside, instead: type === 'note' ? (highlight ?? undefined) : undefined, stay: stays });
}

/** A block with the questions asked after it that stand with it: where one goes, all go. Anything else goes alone. */
export function withItsQuestions(boxes: readonly CanvasBox[], id: string): Set<string> {
  const box = boxes.find((b) => b.id === id);
  const all = new Set([id]);
  const take = (from: string) => {
    for (const b of boxes) {
      if (b.type !== 'qa' || b.payload.parentQABoxId !== from || all.has(b.id) || !box || !isExtra(box) || !standTogether(b, box)) continue;
      all.add(b.id);
      take(b.id);
    }
  };
  take(id);
  return all;
}

/** All that is seen to go when a block is carried: also what was put to it, where it is a figure or a cited paper. */
export function goesAlong(boxes: readonly CanvasBox[], id: string): Set<string> {
  const all = withItsQuestions(boxes, id);
  const take = (home: string) => {
    for (const b of boxes) {
      if (!isExtra(b) || b.homeId !== home || all.has(b.id)) continue;
      all.add(b.id);
      take(b.id);
    }
  };
  for (const taken of [...all]) take(taken);
  return all;
}

/** What was carried to a page, a card, a figure or a cited paper belongs there from now on. */
export function putBlock(id: string, target: Target): void {
  const store = useWorkspaceStore.getState();
  const box = findBox(store, id);
  // the page of a figure is the one the paper has it on
  if (!box || !isExtra(box) || target.to === 'framework' || (box.type === 'figure_table' && target.to === 'page')) return;
  const goes = withItsQuestions(store.snapshot!.boxes, id);
  const place = target.to === 'card' ? { homeId: target.cardId, page: null } : { homeId: null, page: target.spot };
  store.change((s) => {
    const rest = s.boxes.filter((b) => !goes.has(b.id));
    const moved = s.boxes.filter((b) => goes.has(b.id)).map((b) => ({ ...b, ...place }) as ExtraBox);
    return { ...s, boxes: [...(target.to === 'page' ? asTheyStand(rest, target) : rest), ...moved] };
  });
  pickBoxes([id]);
}

export function addNote(homeId: string | null): NoteBox | null {
  const s = useWorkspaceStore.getState().snapshot;
  if (!s) return null;
  const note = createBox({ type: 'note', workspaceId: s.workspace.id, homeId });
  fresh.set(note.id, 'canvas');
  return add(note);
}

/** "追问 AI": a question about words of a card, a figure or a cited paper, or of an answer, or about all of it. */
export function spawnQaBranch(from: CanvasBox, words: string): QABox {
  const qa = createBox({
    type: 'qa',
    workspaceId: from.workspaceId,
    ...placeBy(from),
    payload: { ...(words ? { quote: { text: words, boxId: from.id, ranges: [] } } : {}), parentQABoxId: from.type === 'qa' ? from.id : null },
  });
  fresh.set(qa.id, 'canvas');
  return add(qa);
}

/** Another question from where `parent` stands: it knows what was said there, and goes its own way. */
export function forkQaBox(parent: QABox): string {
  const { quote } = parent.payload;
  const qa = createBox({
    type: 'qa',
    workspaceId: parent.workspaceId,
    homeId: parent.homeId,
    page: parent.page,
    payload: { ...(quote ? { quote } : {}), parentQABoxId: parent.id },
  });
  fresh.set(qa.id, 'canvas');
  return add(qa).id;
}

/** "生成互动演示": a block waiting to be generated from `prompt`, with `from` as its context. */
export const spawnInteractive = (from: CanvasBox, { title, prompt, sourceFormulaOrText }: { title: string; prompt: string; sourceFormulaOrText: string }): InteractiveBox =>
  add(createBox({ type: 'interactive', workspaceId: from.workspaceId, ...placeBy(from), payload: { title, prompt, sourceFormulaOrText, contextBoxId: from.id } }));

/** A cited paper with what cites it: the card or the figure; one named in another cited paper, beside that. */
function addCited(workspaceId: string, from: CanvasBox | null, payload: Partial<CitationCardBox['payload']>): CitationCardBox {
  const place = !from ? { homeId: selectedHome(), page: null } : from.type === 'citation' ? { homeId: from.homeId, page: from.page } : placeBy(from);
  const box = createBox({ type: 'citation', workspaceId, ...place, payload });
  return add(box, { edges: place.homeId ? [createEdge({ workspaceId, sourceBoxId: place.homeId, targetBoxId: box.id, relationType: 'citation_ref' })] : [] });
}

/** A paper from the list of references, with the card or figure that cites it; the server is asked about it at once. */
export function spawnCitationCard(from: CanvasBox, referenceIndex: number, seed: Partial<CitationCardBox['payload']> = {}): CitationCardBox {
  const box = addCited(from.workspaceId, from, { citationKey: `ref-${referenceIndex}`, referenceIndex, ...seed, status: 'pending' });
  void fillCitationCard(box.id).catch(() => {}); // the card itself shows what went wrong
  return box;
}

/** Words noted at a box: those of its page, when it has them in its original. */
function notedAt(from: CanvasBox, words: string): Quote {
  const [range, more] = isWorded(from) ? findWords(paragraphsIn(from).map((p) => p.text), words) : [];
  return isWorded(from) && range && !more ? quoteOf(from, range) : { text: words, boxId: from.id, ranges: [] };
}

/** Something from the read-next list, with what it was noted at, or else with the card that is selected: a paper as the
 * card of a cited paper (to be filled by the server), an idea as a question. */
export function placeFromList(item: ReadNextItem): CitationCardBox | QABox | null {
  const state = useWorkspaceStore.getState();
  const workspaceId = state.snapshot?.workspace.id;
  if (!workspaceId) return null;
  const from = findBox(state, item.anchor?.boxId ?? '') ?? null;
  if (item.kind === 'paper') {
    const { referenceIndex } = item;
    const paper = item.paper ?? unverifiedPaper(emptyPaperMeta(item.label));
    return addCited(workspaceId, from, {
      citationKey: referenceIndex !== null ? `ref-${referenceIndex}` : paperKey(paper.meta),
      referenceIndex,
      paper,
      abstract: paper.verificationStatus === 'verified' ? paper.meta.abstract : null, // only ever the official one
    });
  }
  const foldSummary = item.conceptText ?? item.label;
  const qa = createBox({
    type: 'qa',
    workspaceId,
    ...(from ? placeBy(from) : { homeId: selectedHome(), page: null }),
    payload: { ...(from ? { quote: notedAt(from, item.anchor!.quote ?? foldSummary) } : {}), foldSummary },
  });
  fresh.set(qa.id, 'canvas');
  return add(qa);
}
