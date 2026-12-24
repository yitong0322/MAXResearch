// 问 AI in the web, the chat on the right: the messages on their way to the model and back, and what is done with what comes back. A question's answer is
// kept with its paper once it is all there (问答记录, no step to undo), its pages shown in the original with their words
// lit, pinned to the canvas as a question card (one step to undo). A message that asks to change the canvas comes back as
// edit operations, which are done all at once as one step to undo, and kept as a record of what changed, with its 撤销
// while nothing was done after it. Like a 追问, a message goes on while one looks at something else, and what comes back
// goes to the paper it was asked in when that is open.
import { create } from 'zustand';
import { answerContent, citedOnly, MAX_ASK_RECORDS, MAX_MEMORY_TURNS, mostCitedPage, readAnswer, type AskEdit, type AskExcerpt, type AskRecord, type AskScope, type AskSource, type ChatAttachment, type ChatStreamEvent } from '../../shared/ask';
import { repliesIn, summaryAskOf, type SummaryAsk } from '../../shared/summaryAsk';
import type { ProviderId } from '../../shared/types';
import { sightOf } from '../views/places';
import { windowOf } from '../views/stage';
import { drawnNow } from '../components/paper/useDrawn';
import { readStage } from '../utils/useCanvasChrome';
import { applyEdits, briefOf, editSummary, type EditOp, type Refusal } from '../../shared/edits';
import { createBox, newId, nowIso } from '../../shared/factories';
import { cardsOf, outlineOf, sectionsOf } from '../../shared/outline';
import type { CropRect, QABox, WorkspaceSnapshot } from '../../shared/types';
import { findWords } from '../../shared/words';
import { api } from '../api/client';
import { chooseThread, openThread, recordsIn, threadOf } from './chatThreads';
import { pickBoxes } from './picked';
import { useSelected } from './selected';
import { useSidebarPrefs } from './sidebarPrefs';
import { goToWords, uncover } from './uncover';
import { whenOpen } from './whenOpen';
import { useWorkspaceStore } from './workspaceStore';

/** A message on its way: the pages for it are looked for, or its answer comes, or the changes it asks for. */
export interface AskPending {
  id: string;
  /** The paper it was asked in, where its answer is kept. */
  workspaceId: string;
  question: string;
  scope: AskScope;
  /** The questions and answers before it that it goes on from. */
  before: Array<{ question: string; answer: string }>;
  /** Typed into the chat, where it may ask to change the canvas; or a question from search, which is one. */
  chat: boolean;
  /** The conversation it is in. */
  thread: string;
  /** How far it is: just sent; told apart as a question and its pages looked for (asking, picking); answered;
   * or told apart as a change, which the model plans. */
  phase: 'starting' | 'asking' | 'picking' | 'answering' | 'editing';
  excerpts: AskExcerpt[];
  text: string;
  error: string | null;
  /** Files sent with it. */
  attachments?: ChatAttachment[];
  /** Replies to make cards of: their ids, their numbers in the chat, how many cards, the section they go in. */
  summary?: { from: string[]; replies: Array<{ n: number; question: string; answer: string }>; count: SummaryAsk['count']; in: string | null; after?: string };
  /** Which model answers, once the server says. */
  by?: { provider: ProviderId; model: string };
}

/** Words of the original to light up where their page is shown, once for each `nonce`. */
export interface LitWords {
  sourceId: string;
  page: number;
  texts: string[];
  /** Where the figures stand that the words are of, for when the words are not found. */
  figures: CropRect[];
  nonce: number;
}

interface AskAiState {
  pending: AskPending[];
  lit: LitWords | null;
  /** Changes each time the line to write in is to have the keyboard. */
  focus: number;
}

export const useAskAi = create<AskAiState>()(() => ({ pending: [], lit: null, focus: 0 }));

/** Shows the chat, with the keyboard in its line. */
export function openAsk(): void {
  useSidebarPrefs.getState().setChatOpen(true);
  useAskAi.setState((s) => ({ focus: s.focus + 1 }));
}
export const closeAsk = (): void => useSidebarPrefs.getState().setChatOpen(false);


const change = (id: string, patch: Partial<AskPending>) =>
  useAskAi.setState((s) => ({ pending: s.pending.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
const drop = (id: string) => useAskAi.setState((s) => ({ pending: s.pending.filter((p) => p.id !== id) }));

/** What a question asked now is about: the paper that is open, or the part of it 只看 shows. */
export function scopeNow(): AskScope | null {
  const { snapshot, ui } = useWorkspaceStore.getState();
  return snapshot ? { documentIds: [snapshot.workspace.id], sectionId: ui.branchId } : null;
}

/** The name of a section of a paper, or of the card that stands as one. */
export function sectionName(snapshot: WorkspaceSnapshot, id: string): string | null {
  const outline = outlineOf(snapshot);
  return sectionsOf(outline).find((n) => n.id === id)?.title ?? outline.loose.cards.find((c) => c.box.id === id)?.box.payload.title ?? null;
}

/** What a question is about, as its tag says it: the part 只看 shows, named as the outline names it, or the paper. */
export function partOf(snapshot: WorkspaceSnapshot, sectionId: string | null): string {
  if (!sectionId) return '这篇论文';
  return `只看 ${sectionName(snapshot, sectionId) ?? '已删去的部分'}`;
}

/** Whether there is anything in a paper to ask about: its file, or cards. */
export const canAsk = (snapshot: Pick<WorkspaceSnapshot, 'boxes' | 'sources'> | null): boolean =>
  !!snapshot && (snapshot.sources.length > 0 || snapshot.boxes.some((b) => b.type === 'fold'));

/** The paper that is open, as the model is shown it: what is picked and the words selected on it go along. */
function briefNow(snapshot: WorkspaceSnapshot) {
  const words = useSelected.getState().now?.quote.text ?? null;
  return briefOf(snapshot, { picked: useWorkspaceStore.getState().ui.selectedBoxIds, words });
}

/** How the canvas stood after each change made from the chat, while this window is open: its 撤销 takes it back while the
 * canvas still stands so (nothing was done after it). */
const afterEdit = new Map<string, Pick<WorkspaceSnapshot, 'boxes' | 'edges' | 'treeNodes'>>();

/** Whether a change made from the chat is the last thing done, and can be taken back with its own button. */
export function canUndoEdit(snapshot: WorkspaceSnapshot | null, record: AskRecord): boolean {
  const after = afterEdit.get(record.id);
  return !!snapshot && !!after && !record.edit?.undone && snapshot.boxes === after.boxes && snapshot.edges === after.edges && snapshot.treeNodes === after.treeNodes;
}

/** Takes back what a message of the chat changed, while that is the last thing done. */
export function undoEdit(recordId: string): void {
  const store = useWorkspaceStore.getState();
  const record = store.snapshot?.asked?.find((r) => r.id === recordId);
  if (!record || !canUndoEdit(store.snapshot, record)) return;
  store.undo();
  afterEdit.delete(recordId);
  useWorkspaceStore.getState().change((s) => ({ ...s, asked: (s.asked ?? []).map((r) => (r.id === recordId && r.edit ? { ...r, edit: { ...r.edit, undone: true } } : r)) }), { history: false });
}

type Plan = { reply: string; ops: EditOp[]; refused: Refusal[] };

/** Does what a message asked to change, in the paper it was asked in while that is still open: as one step to undo. */
function doEdits(p: AskPending, plan: Plan): string | null {
  const store = useWorkspaceStore.getState();
  const snapshot = store.snapshot;
  if (!snapshot || snapshot.workspace.id !== p.workspaceId) return '已换了文档，没有改';
  const done = applyEdits(snapshot, plan.ops);
  // what the web did not do is numbered as in the list the model wrote
  const numbered = done.refused.map((r) => ({ ...r, index: indexAmong(plan, r.index) }));
  const edit: AskEdit = { reply: plan.reply, changes: done.changes, refused: [...plan.refused, ...numbered].sort((a, b) => a.index - b.index), ...(p.summary ? { from: p.summary.from } : {}) };
  const record: AskRecord = { id: p.id, question: p.question, scope: p.scope, answer: { excerpts: [], said: [], outside: [] }, createdAt: nowIso(), edit, ...extrasOf(p) };
  store.change((s) => ({ ...s, asked: [...(s.asked ?? []), record].slice(-MAX_ASK_RECORDS) }), { history: false });
  if (done.changes.length) {
    useWorkspaceStore.getState().change((s) => ({ ...s, boxes: done.snapshot.boxes, edges: done.snapshot.edges, treeNodes: done.snapshot.treeNodes }));
    const now = useWorkspaceStore.getState().snapshot!;
    afterEdit.set(record.id, { boxes: now.boxes, edges: now.edges, treeNodes: now.treeNodes });
  }
  return null;
}

/** What a turn keeps beside its answer: the files sent with it, the model that answered. */
const extrasOf = (p: AskPending): Pick<AskRecord, 'attachments' | 'by' | 'thread'> => ({ ...(p.attachments?.length ? { attachments: p.attachments } : {}), ...(p.by ? { by: p.by } : {}), thread: p.thread });

/** The place of the n-th operation the server kept among all the model wrote. */
function indexAmong(plan: Plan, n: number): number {
  const refused = new Set(plan.refused.map((r) => r.index));
  let seen = -1;
  for (let i = 0; i < plan.ops.length + refused.size; i++) {
    if (refused.has(i)) continue;
    if (++seen === n) return i;
  }
  return n;
}

async function run(id: string): Promise<void> {
  const p = useAskAi.getState().pending.find((x) => x.id === id);
  if (!p) return;
  change(id, { phase: 'starting', excerpts: [], text: '', error: null });
  let excerpts: AskExcerpt[] = [];
  let text = '';
  let done = false;
  let error: string | null = null;
  let plan: Plan | null = null;
  const onEvent = (event: ChatStreamEvent) => {
    switch (event.type) {
      case 'model':
        p.by = { provider: event.provider, model: event.model };
        return change(id, { by: p.by });
      case 'asking':
        return change(id, { phase: 'asking' });
      case 'picking':
        return change(id, { phase: 'picking' });
      case 'editing':
        return change(id, { phase: 'editing' });
      case 'edit':
        plan = { reply: event.reply, ops: event.ops, refused: event.refused };
        return;
      case 'excerpts':
        excerpts = event.excerpts;
        return change(id, { phase: 'answering', excerpts });
      case 'delta':
        text += event.text;
        return change(id, { text });
      case 'done':
        done = true;
        if (event.text) text = event.text;
        return;
      case 'error':
        error = event.message;
    }
  };
  try {
    await useWorkspaceStore.getState().flushSave();
    const before = p.before.length ? { before: p.before } : {};
    const snapshot = useWorkspaceStore.getState().snapshot;
    if (p.chat && snapshot?.workspace.id === p.workspaceId) {
      const files = p.attachments?.length ? { attachments: { workspaceId: p.workspaceId, ids: p.attachments.map((a) => a.id) } } : {};
      const summarize = p.summary ? { summarize: { replies: p.summary.replies, count: p.summary.count, in: p.summary.in, ...(p.summary.after ? { after: p.summary.after } : {}) } } : {};
      await api.chatStream({ question: p.question, scope: p.scope, ...before, canvas: briefNow(snapshot), ...files, ...summarize }, onEvent);
    } else {
      await api.askStream({ question: p.question, scope: p.scope, ...before }, onEvent);
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  if (plan && !error) {
    error = doEdits(p, plan);
    if (!error) return drop(id);
    return change(id, { error });
  }
  const answer = citedOnly({ excerpts, ...readAnswer(text, excerpts.length) });
  if (!error && (!done || (!answer.said.length && !answer.outside.length))) error = done ? '模型没有返回内容' : '回答没有完成';
  if (error) return change(id, { error, text });
  const kept: AskRecord = { id, question: p.question, scope: p.scope, answer, createdAt: nowIso(), ...extrasOf(p) };
  drop(id);
  whenOpen(p.workspaceId, () =>
    useWorkspaceStore.getState().change((s) => ({ ...s, asked: [...(s.asked ?? []), kept].slice(-MAX_ASK_RECORDS) }), { history: false }),
  );
}

/** What an earlier turn said, for one that goes on from it. */
const saidIn = (r: AskRecord): string => (r.edit ? [r.edit.reply, editSummary(r.edit.changes)].filter(Boolean).join('\n') : answerContent(r.answer, r.scope));
/** What an earlier turn asked, with the names of the files sent with it (their words went with it then, not again). */
const askedIn = (r: AskRecord): string => (r.attachments?.length ? `${r.question}\n(附件：${r.attachments.map((a) => a.name).join(', ')})` : r.question);

/** Asks a question about the paper that is open (or a part of it); the chat opens to show the answer.
 * `chat`: typed into the chat, it may ask to change the canvas, and goes on from the turns just before it; files sent
 * with it go along. A message of the chat that asks for cards of replies (summaryAsk.ts), or `summary` given, makes them
 *. */
export function askAi(
  question: string,
  { scope = scopeNow(), chat = false, attachments = [], summary }: { scope?: AskScope | null; chat?: boolean; attachments?: ChatAttachment[]; summary?: SummaryAsk } = {},
): void {
  const snapshot = useWorkspaceStore.getState().snapshot;
  const asked = question.trim();
  if (!snapshot || !asked) return;
  // a message of the chat may be about the canvas where there is nothing to ask about yet
  const about = scope ?? (chat ? { documentIds: [snapshot.workspace.id], sectionId: null } : null);
  if (!about) return;
  // the conversation open: a new one begins with this message
  const thread = openThread(snapshot) ?? newId('chat');
  chooseThread(snapshot.workspace.id, thread);
  const records = recordsIn(snapshot.asked ?? [], thread);
  // the whole conversation so far goes with it; the server keeps what the model is given (server/pipeline/memory.ts)
  const before = chat ? records.slice(-MAX_MEMORY_TURNS).map((r) => ({ question: askedIn(r).slice(0, 4000), answer: saidIn(r).slice(0, 20_000) })) : [];
  const wanted = chat ? (summary ?? summaryAskOf(asked)) : null;
  const pending: AskPending = { id: newId('ask'), workspaceId: snapshot.workspace.id, question: asked, scope: about, before, chat, thread, phase: 'starting', excerpts: [], text: '', error: null };
  if (attachments.length) pending.attachments = attachments;
  if (wanted) {
    const replies = repliesIn(records.map((r, i) => ({ r, n: i + 1 })), wanted.range);
    pending.summary = { from: replies.map(({ r }) => r.id), replies: replies.map(({ r, n }) => ({ n, question: r.question, answer: saidIn(r) })), count: wanted.count, ...summaryPlace(snapshot, sectionInSight(snapshot)) };
  }
  useSidebarPrefs.getState().setChatOpen(true);
  // a message of this conversation that stopped and was not tried again is let go of once another is sent
  useAskAi.setState((s) => ({ pending: [...s.pending.filter((x) => !(x.error && x.workspaceId === pending.workspaceId && x.thread === thread)), pending] }));
  if (pending.summary && !pending.summary.replies.length) return change(pending.id, { error: '还没有可以总结的回答' });
  void run(pending.id);
}

/** Makes cards of one reply of the chat (its 总结成卡片): a message of the chat as one could type it. */
export function summarizeRecord(recordId: string): void {
  const all = useWorkspaceStore.getState().snapshot?.asked ?? [];
  const record = all.find((r) => r.id === recordId);
  // replies are counted in their conversation
  const n = record ? recordsIn(all, threadOf(record)).indexOf(record) + 1 : 0;
  if (!n) return;
  askAi(`把第 ${n} 个回答总结成一张卡片`, { chat: true, summary: { range: { kind: 'span', from: n, to: n }, count: 1 } });
}

/** The card a reply was made into, while it is there; a summary of it on its way: 'coming'. */
export function summaryOf(snapshot: WorkspaceSnapshot, recordId: string, pending: readonly AskPending[]): string | 'coming' | null {
  if (pending.some((p) => p.workspaceId === snapshot.workspace.id && !p.error && p.summary?.from.includes(recordId))) return 'coming';
  const ids = new Set(snapshot.boxes.map((b) => b.id));
  for (const r of snapshot.asked ?? []) {
    if (!r.edit?.from?.includes(recordId) || r.edit.undone) continue;
    const card = r.edit.changes.find((c) => c.op === 'add_card' && ids.has(c.id));
    if (card) return card.id;
  }
  return null;
}

/** Where cards made of replies go, for the section in sight: beside its card where it has one (in the section around it),
 * never into a card; into it where it is a section with no card of its own; at the top level where none is in sight. */
export function summaryPlace(snapshot: WorkspaceSnapshot, sectionId: string | null): { in: string | null; after?: string } {
  const node = sectionId ? snapshot.treeNodes.find((n) => n.id === sectionId) : undefined;
  if (!node) return { in: null };
  const card = snapshot.boxes.find((b) => b.type === 'fold' && b.treeNodeId === node.id);
  return card ? { in: node.parentId, after: card.id } : { in: node.id };
}

/** The section the window is on; null where none is in sight. */
export function sectionInSight(snapshot: WorkspaceSnapshot): string | null {
  const drawn = drawnNow.current;
  const viewport = drawn ? snapshot.workspace.views[drawn.view]?.viewport : null;
  if (!drawn || !viewport) return null;
  const { sectionId } = sightOf(drawn.view, drawn.layout, windowOf(viewport, readStage()));
  return sectionId && snapshot.treeNodes.some((n) => n.id === sectionId) ? sectionId : null;
}

/** Asks again a question whose answer did not come. */
export const askAgain = (id: string): void => void run(id);
/** Lets go of a question whose answer did not come. */
export const forget = (id: string): void => drop(id);

let nonce = 0;

/** Where a sentence comes from: its page in the original, its words lit; where there are no pages, its words in the card
 * they are in. */
export function showSource({ excerpts: [first, ...more] }: AskSource): void {
  const store = useWorkspaceStore.getState();
  const snapshot = store.snapshot;
  if (!snapshot || !first || first.documentId !== snapshot.workspace.id) return;
  if (first.sourceId && first.page !== null && snapshot.sources.some((s) => s.id === first.sourceId)) {
    const figures = [first, ...more].flatMap((e) => {
      const box = snapshot.boxes.find((b) => b.id === e.cardId);
      return box?.type === 'figure_table' && box.payload.pageNumber === e.page && box.payload.cropRect ? [box.payload.cropRect] : [];
    });
    useAskAi.setState({ lit: { sourceId: first.sourceId, page: first.page, texts: [first, ...more].map((e) => e.text), figures, nonce: ++nonce } });
    store.openPdfPreview(first.sourceId, first.page);
    return;
  }
  const card = snapshot.boxes.find((b) => b.id === first.cardId);
  if (!card) return;
  if (card.type !== 'fold') {
    uncover(card.id);
    pickBoxes([card.id]);
    return store.focusBox(card.id);
  }
  const ranges = findWords(card.payload.paragraphs.map((p) => p.text), first.text);
  uncover(card.id);
  goToWords({ text: first.text, boxId: card.id, ranges });
}

/** The card a pinned answer stands with where it has no page: the one its first source is in, or the first of its part
 * of the paper. */
function homeFor(snapshot: WorkspaceSnapshot, record: AskRecord): string | null {
  const named = record.answer.said.flatMap((s) => s.from).map((n) => record.answer.excerpts[n]?.cardId);
  const known = new Set(snapshot.boxes.filter((b) => b.type === 'fold').map((b) => b.id));
  const cited = named.find((id): id is string => !!id && known.has(id));
  if (cited) return cited;
  const cards = cardsOf(outlineOf(snapshot));
  return cards[0]?.box.id ?? null;
}

/** Pins an answer to the canvas: a question card beside the page it names most, or with the card its words are from. */
export function pinRecord(recordId: string): void {
  const store = useWorkspaceStore.getState();
  const snapshot = store.snapshot;
  const record = snapshot?.asked?.find((r) => r.id === recordId);
  if (!snapshot || !record) return;
  const spot = mostCitedPage(record.answer, snapshot.workspace.id);
  const at = spot && snapshot.sources.some((s) => s.id === spot.sourceId) ? spot : null;
  const time = nowIso();
  const box: QABox = createBox({
    type: 'qa',
    workspaceId: snapshot.workspace.id,
    homeId: at ? null : homeFor(snapshot, record),
    page: at ? { ...at, y: 0 } : null,
    payload: {
      status: 'ready',
      messages: [
        { id: newId('msg'), role: 'user', content: record.question, createdAt: time },
        { id: newId('msg'), role: 'assistant', content: answerContent(record.answer, record.scope), createdAt: time, asked: record.answer },
      ],
    },
  });
  store.change((s) => ({ ...s, boxes: [...s.boxes, box], asked: (s.asked ?? []).map((r) => (r.id === recordId ? { ...r, pinnedId: box.id } : r)) }));
  pickBoxes([box.id]);
  store.focusBox(box.id);
}

/** The card an answer was pinned as, while it is there. */
export const pinnedCard = (snapshot: WorkspaceSnapshot | null, record: AskRecord): string | null =>
  record.pinnedId && snapshot?.boxes.some((b) => b.id === record.pinnedId) ? record.pinnedId : null;
