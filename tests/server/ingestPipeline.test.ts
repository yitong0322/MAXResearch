import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { createIngestPipeline } from '../../src/server/pipeline/ingestPipeline';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import type { StorageAdapter } from '../../src/shared/adapters';
import {
  DICTIONARY_SYSTEM_PROMPT,
  FIGURE_SYSTEM_PROMPT,
  FOLD_SYSTEM_PROMPT,
  GROUND_RULES,
  LINKS_SYSTEM_PROMPT,
  RELATIONS_SYSTEM_PROMPT,
  SKELETON_SYSTEM_PROMPT,
  SUGGESTION_PICK_SYSTEM_PROMPT,
} from '../../src/server/pipeline/prompts';
import * as prompts from '../../src/server/pipeline/prompts';
import { UNREADABLE } from '../../src/server/parser/figureText';
import { createBox, createTermEntry } from '../../src/shared/factories';
import { addSection, moveCard, removeBoxes, renameCard } from '../../src/shared/framework';
import { cardsOf, outlineOf, sectionsOf, stageId } from '../../src/shared/outline';
import type {
  DomainTermEntry,
  FoldBox,
  GenerateTextRequest,
  IngestSseEvent,
  ParagraphKind,
  ParsedFigure,
  SourceDocument,
  WorkspaceSnapshot,
} from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter, makeSampleParsedPaper } from '../helpers';

const skeleton = {
  title: 'FlashAttention',
  stages: [
    { stage: 'problem', nodes: [{ title: 'attention 的 IO 瓶颈', paragraphRange: [0, 2] }] },
    { stage: 'claims', nodes: [{ title: 'FlashAttention 主张', paragraphRange: [3, 3] }] },
    {
      stage: 'method',
      nodes: [
        {
          title: 'Recomputation 方法',
          paragraphRange: [4, 5],
          children: [{ title: 'backward 重计算', paragraphRange: [5, 5] }],
        },
      ],
    },
    { stage: 'limitations', nodes: [] },
  ],
};

const dictionary = {
  terms: [
    { canonicalTerm: 'Self-Attention', aliases: ['self-attention'], intuitionZh: '按相关度加权汇总。', roleInPaperZh: '被加速的对象' },
    { canonicalTerm: 'HBM', aliases: ['high bandwidth memory'], intuitionZh: 'GPU 上的大容量慢显存。', roleInPaperZh: 'IO 瓶颈所在' },
    { canonicalTerm: 'FlashAttention', aliases: [], intuitionZh: 'IO-aware 的 exact attention。', roleInPaperZh: '本文方法' },
  ],
  symbols: [{ latexSymbol: 'N', meaningZh: '序列长度', dimensionsOrType: null, definedAtParagraph: 1 }],
};

function foldJson(title: string, suggest: boolean) {
  return JSON.stringify({
    takeaway: `${title} 的一句话结论`,
    key: [`${title} 要点 1`, `${title} 要点 2`],
    interactiveSuggestion: suggest ? { reason: '适合动态演示', prompt: '用滑块调 N', sourceFormulaOrText: 'N \\times N' } : null,
  });
}

const userText = (req: GenerateTextRequest) => req.messages.map((m) => m.content).join('\n');

interface Options {
  failCard?: string;
  dictionaryFails?: boolean;
  /** Every card proposes an interactive demo (4 proposals: more than are kept, so the model is asked to choose). */
  everyCardSuggests?: boolean;
  /** What the model writes on a card, by its title; the usual when it gives nothing. */
  card?: (title: string) => { takeaway: string; key?: string[] } | undefined;
  /** What the model answers when it is asked to link the cards (it may throw); no links when left out. */
  links?: () => string;
}

/** The answer that links cards, by their place in the argument: [0] the problem, [1] the claims, [2] the method, [3] its backward pass. */
const linking = (...links: Array<[number, number, string]>) => () => JSON.stringify({ links: links.map(([from, to, kind]) => ({ from, to, kind })) });

/** What the model answers to each kind of request of an ingest. */
function answerFor(opts: Options = {}) {
  return (req: GenerateTextRequest): string => {
    if (req.system === SKELETON_SYSTEM_PROMPT) return '```json\n' + JSON.stringify(skeleton) + '\n```';
    if (req.system === DICTIONARY_SYSTEM_PROMPT) {
      if (opts.dictionaryFails) throw new Error('dictionary model down');
      return JSON.stringify(dictionary);
    }
    if (req.system === FOLD_SYSTEM_PROMPT) {
      const title = /Card path: (.*)/.exec(userText(req))![1].split(' > ').at(-1)!;
      if (opts.failCard && title === opts.failCard) throw new Error('card model down');
      const own = opts.card?.(title);
      if (own) return JSON.stringify(own);
      return foldJson(title, opts.everyCardSuggests || title.includes('重计算') || title.includes('主张'));
    }
    if (req.system === FIGURE_SYSTEM_PROMPT) {
      return JSON.stringify({ keyTakeawayZh: 'FlashAttention 在 GPT-2 上有明显加速。', links: [{ foldBoxIndex: 1, relation: 'supports_claim' }] });
    }
    if (req.system === RELATIONS_SYSTEM_PROMPT) return JSON.stringify({ relations: [{ referenceIndex: 2, relation: 'improves_on' }] });
    if (req.system === SUGGESTION_PICK_SYSTEM_PROMPT) return JSON.stringify({ picks: [0, 1, 2] });
    if (req.system === LINKS_SYSTEM_PROMPT) return opts.links ? opts.links() : JSON.stringify({ links: [] });
    return '{}';
  };
}

function makeGateway(opts: Options = {}) {
  return new FakeModelGateway().respondWith(answerFor(opts));
}

async function setup() {
  return seed(new InMemoryStorageAdapter());
}

/** A document holding the parsed sample paper, ready to be ingested. */
async function seed<S extends StorageAdapter>(storage: S) {
  const ws = await storage.createWorkspace({ title: 'FlashAttention' });
  const source: SourceDocument = {
    id: 'src_1',
    workspaceId: ws.id,
    kind: 'arxiv',
    title: 'FlashAttention',
    fileName: null,
    mimeType: 'application/pdf',
    url: 'https://arxiv.org/abs/2205.14135',
    arxivId: '2205.14135',
    doi: null,
    storagePath: null,
    pageCount: 12,
    createdAt: new Date().toISOString(),
  };
  await storage.saveSourceDocument(source);
  await storage.saveParsedPaper(source.id, makeSampleParsedPaper());
  return { storage, workspaceId: ws.id, sourceId: source.id };
}

async function run(opts: Options = {}, prepare?: (storage: InMemoryStorageAdapter) => Promise<void>) {
  const ctx = await setup();
  await prepare?.(ctx.storage);
  const gateway = makeGateway(opts);
  const events: IngestSseEvent[] = [];
  await createIngestPipeline({ storage: ctx.storage, gateway }).runIngest({
    workspaceId: ctx.workspaceId,
    sourceId: ctx.sourceId,
    onEvent: (e) => events.push(e),
  });
  return { ...ctx, gateway, events };
}

/** An import during which the user changes the document, while the model writes its first answer of the kind `during`. */
async function runWhile(during: string, change: (s: WorkspaceSnapshot) => WorkspaceSnapshot, opts: Options = {}) {
  const { storage, workspaceId, sourceId } = await setup();
  const answer = answerFor(opts);
  let isChanged = false;
  const gateway = new FakeModelGateway().respondWith(async (req) => {
    if (req.system === during && !isChanged) {
      isChanged = true;
      await storage.saveWorkspaceSnapshot(change((await storage.getWorkspaceSnapshot(workspaceId))!));
    }
    return answer(req);
  });
  const events: IngestSseEvent[] = [];
  await createIngestPipeline({ storage, gateway }).runIngest({ workspaceId, sourceId, onEvent: (e) => events.push(e) });
  return { gateway, events, snap: (await storage.getWorkspaceSnapshot(workspaceId))! };
}

const types = (events: IngestSseEvent[]) => events.map((e) => e.type);
const foldsOf = (s: WorkspaceSnapshot) => s.boxes.filter((b): b is FoldBox => b.type === 'fold');
const titled = (s: WorkspaceSnapshot, title: string) => foldsOf(s).find((b) => b.payload.title === title)!;
/** What was written into cards, in the order it was sent. */
const writings = (events: IngestSseEvent[]) => events.flatMap((e) => (e.type === 'card_written' ? [e] : []));
/** The links between two cards, by their titles. */
const cardLinks = (s: WorkspaceSnapshot) => {
  const title = (id: string) => foldsOf(s).find((b) => b.id === id)?.payload.title;
  return s.edges.flatMap((e) => (title(e.sourceBoxId) && title(e.targetBoxId) ? [[title(e.sourceBoxId), e.relationType, title(e.targetBoxId)]] : []));
};
const linksSaid = (events: IngestSseEvent[]) => events.filter((e) => e.type === 'links_ready');

describe('ingest pipeline', () => {
  it('emits skeleton → dictionary → fills → figures → suggestions → done in order', async () => {
    const { events, storage, workspaceId } = await run();
    const t = types(events);
    expect(t.slice(0, 4)).toEqual(['parse_done', 'paper_meta', 'skeleton_ready', 'dictionary_ready']);
    expect(t.at(-1)).toBe('done');
    expect(t.indexOf('suggestions_ready')).toBeGreaterThan(t.indexOf('edges_added'));
    expect(t.indexOf('edges_added')).toBeGreaterThan(t.indexOf('dictionary_ready'));
    expect(t).not.toContain('error');

    const sk = events.find((e) => e.type === 'skeleton_ready')!;
    if (sk.type !== 'skeleton_ready') throw new Error();
    const stageNodes = sk.treeNodes.filter((n) => n.parentId === null);
    expect(stageNodes.map((n) => n.stage)).toEqual(['problem', 'claims', 'method', 'evidence', 'limitations']);
    expect(sk.boxes.map((b) => [b.type, b.type === 'fold' && b.payload.status])).toEqual(Array(4).fill(['fold', 'pending']));
    expect(sk.edges).toEqual([]);

    const snap = (await storage.getWorkspaceSnapshot(workspaceId))!;
    expect(snap.workspace.paper?.arxivId).toBe('2205.14135');
    const savedFolds = snap.boxes.filter((b): b is FoldBox => b.type === 'fold');
    expect(savedFolds.every((b) => b.payload.status === 'ready')).toBe(true);
    expect(savedFolds.find((b) => b.payload.title === 'FlashAttention 主张')!.payload.levels.takeaway).toContain('一句话结论');
  });

  it('copies every paragraph verbatim into exactly one FoldBox `full` layer, with sentences and citation offsets', async () => {
    const { storage, workspaceId } = await run();
    const parsed = makeSampleParsedPaper();
    const snap = (await storage.getWorkspaceSnapshot(workspaceId))!;
    const folds = snap.boxes.filter((b): b is FoldBox => b.type === 'fold');
    const seen: number[] = [];
    for (const box of folds) {
      box.payload.paragraphs.forEach((p, i) => {
        const original = parsed.paragraphs[p.sourceParagraphIndex!];
        expect(p.text).toBe(original.text);
        expect(p.pageNumber).toBe(original.pageNumber);
        expect(p.kind).toBe(original.kind);
        if (p.kind !== 'equation') expect(p.sentences.map((s) => s.en).join(' ')).toBe(p.text.replace(/\s+/g, ' ').trim());
        seen.push(p.sourceParagraphIndex!);
        for (const m of box.payload.citationMentions.filter((c) => c.paragraphIndex === i)) {
          expect(p.text.slice(m.start, m.end)).toMatch(/^\[\d+\]$/);
        }
      });
    }
    expect(seen.sort()).toEqual([0, 1, 2, 3, 4, 5]);
    const problem = titled(snap, 'attention 的 IO 瓶颈');
    const at = parsed.paragraphs[2].text.indexOf('[1]');
    expect(problem.payload.citationMentions).toEqual([{ paragraphIndex: 2, start: at, end: at + 3, referenceIndexes: [1] }]);
  });

  it('a point that only says the sentence above it again is left out; a card with nothing to add has no points', async () => {
    const { storage, workspaceId } = await run({
      card: (title) => (title === 'FlashAttention 主张' ? { takeaway: 'FlashAttention 只用线性显存。', key: ['FlashAttention 只用线性显存', '不做近似'] } : { takeaway: '显存是瓶颈。' }),
    });
    const cards = (await storage.getWorkspaceSnapshot(workspaceId))!.boxes.filter((b): b is FoldBox => b.type === 'fold');
    expect(cards.length).toBeGreaterThan(1);
    for (const { payload } of cards) expect([payload.title, payload.status, payload.levels.key]).toEqual([payload.title, 'ready', payload.title === 'FlashAttention 主张' ? ['不做近似'] : []]);
  });

  it('keeps going when one card fails: that card says so', async () => {
    const { events, storage, workspaceId } = await run({ failCard: 'FlashAttention 主张' });
    const failed = writings(events).filter((e) => e.writing.status === 'error');
    expect(failed).toHaveLength(1);
    expect(types(events).at(-1)).toBe('done');
    const snap = (await storage.getWorkspaceSnapshot(workspaceId))!;
    const folds = snap.boxes.filter((b): b is FoldBox => b.type === 'fold');
    const bad = folds.find((b) => b.payload.title === 'FlashAttention 主张')!;
    expect(bad.payload.status).toBe('error');
    expect(bad.payload.errorMessage).toContain('card model down');
    expect(failed[0]).toMatchObject({ boxId: bad.id, writing: { errorMessage: bad.payload.errorMessage } });
    expect(folds.filter((b) => b.id !== bad.id).every((b) => b.payload.status === 'ready')).toBe(true);
  });

  it('merges terms into the global dictionary, inheriting mastered status, and marks first occurrences', async () => {
    let hbm: DomainTermEntry;
    const { events, storage, workspaceId } = await run({}, async (storage) => {
      hbm = createTermEntry({
        canonicalTerm: 'HBM',
        intuitionZh: '旧释义',
        masteryStatus: 'mastered',
        paperRoles: [{ workspaceId: 'ws_other', paperTitle: 'Other paper', roleZh: '旧角色' }],
      });
      await storage.upsertDictionaryEntry(hbm);
    });
    const dict = events.find((e) => e.type === 'dictionary_ready')!;
    if (dict.type !== 'dictionary_ready') throw new Error();
    const terms = dict.items.filter((i) => i.entry.kind === 'domain_term');
    expect(terms.map((i) => (i.entry.kind === 'domain_term' ? i.entry.canonicalTerm : '')).sort()).toEqual(['FlashAttention', 'HBM', 'Self-Attention']);
    expect(dict.items.some((i) => i.entry.kind === 'math_symbol' && i.entry.latexSymbol === 'N' && i.link === null)).toBe(true);

    const merged = (await storage.getDictionaryEntry(hbm!.id))!;
    if (merged.kind !== 'domain_term') throw new Error();
    expect(merged.masteryStatus).toBe('mastered');
    expect(merged.intuitionZh).toBe('旧释义');
    expect(merged.aliases).toContain('high bandwidth memory');
    expect(merged.paperRoles.map((r) => r.workspaceId)).toEqual(['ws_other', workspaceId]);
    const link = terms.find((i) => i.entry.id === hbm!.id)!.link!;
    expect(link.workspaceId).toBe(workspaceId);
    expect(link.firstAnchor?.sourceParagraphIndex).toBe(3);

    // occurrences: exactly one isFirstInPaper per term across the whole paper, at the earliest position
    const snap = (await storage.getWorkspaceSnapshot(workspaceId))!;
    const folds = snap.boxes.filter((b): b is FoldBox => b.type === 'fold');
    const occ = folds.flatMap((b) => b.payload.termOccurrences.map((o) => ({ ...o, box: b })));
    const flash = terms.find((i) => i.entry.kind === 'domain_term' && i.entry.canonicalTerm === 'FlashAttention')!.entry.id;
    const flashOcc = occ.filter((o) => o.entryId === flash);
    expect(flashOcc.filter((o) => o.isFirstInPaper)).toHaveLength(1);
    const first = flashOcc.find((o) => o.isFirstInPaper)!;
    expect(first.box.payload.paragraphs[first.paragraphIndex].sourceParagraphIndex).toBe(3);
    for (const o of occ) {
      const text = o.box.payload.paragraphs[o.paragraphIndex].text.slice(o.start, o.end).toLowerCase();
      expect(['self-attention', 'hbm', 'high bandwidth memory', 'flashattention']).toContain(text);
    }
    // the page is told of them once it has the words themselves
    const sent = writings(events).filter((e) => e.writing.termOccurrences);
    expect(sent.map((e) => [e.boxId, e.writing])).toEqual(folds.map((b) => [b.id, { termOccurrences: b.payload.termOccurrences }]));
    expect(events.indexOf(sent[0])).toBeGreaterThan(events.indexOf(dict));
  });

  it('what the user changes while the cards are written stays: the model writes its text and nothing else', async () => {
    const { snap, events } = await runWhile(FOLD_SYSTEM_PROMPT, (s) => {
      const { id } = titled(s, 'FlashAttention 主张');
      return moveCard(renameCard(s, id, '我的名字'), id, { parentId: outlineOf(s).chapters[3].id, beforeId: null });
    });
    const evidence = outlineOf(snap).chapters[3];
    expect(evidence.kids.map((k) => [k.title, k.cards[0].box.payload.levels.takeaway])).toEqual([['我的名字', 'FlashAttention 主张 的一句话结论']]);
    expect(foldsOf(snap).every((b) => b.payload.status === 'ready')).toBe(true);
    const text = writings(events).find((e) => e.writing.levels)!;
    expect(Object.keys(text.writing).sort()).toEqual(['levels', 'status']);
  });

  it('a card the user takes away meanwhile does not come back, and the model is not asked about it any more', async () => {
    const { snap, events, gateway } = await runWhile(FOLD_SYSTEM_PROMPT, (s) => removeBoxes(s, [titled(s, 'backward 重计算').id]));
    expect(foldsOf(snap).map((b) => b.payload.title)).toEqual(['attention 的 IO 瓶颈', 'FlashAttention 主张', 'Recomputation 方法']);
    expect(gateway.calls.filter((c) => c.system === FOLD_SYSTEM_PROMPT)).toHaveLength(3);
    expect(writings(events).filter((e) => e.writing.status)).toHaveLength(3);
    expect(types(events).at(-1)).toBe('done');
  });

  it('a figure does not go to a card the user took away, and proves nothing about it', async () => {
    const { snap, events } = await runWhile(FIGURE_SYSTEM_PROMPT, (s) => removeBoxes(s, ['FlashAttention 主张', 'Recomputation 方法'].map((t) => titled(s, t).id)));
    const figure = snap.boxes.find((b) => b.type === 'figure_table')!;
    expect(foldsOf(snap).map((b) => b.id)).toContain(figure.type === 'figure_table' && figure.homeId);
    expect(snap.edges).toEqual([]);
    expect(types(events)).not.toContain('edges_added');
  });

  it('a card the user made for a page before that is none of the paper: the paper is still taken apart, and the card left alone', async () => {
    const mine = createBox({ type: 'fold', workspaceId: '', id: 'mine', payload: { title: '我的想法', sourceId: 'src_1', pages: [2, 2], status: 'ready' } });
    const { storage, workspaceId, gateway } = await run({}, async (storage) => {
      mine.workspaceId = (await storage.listWorkspaces())[0].id;
      await storage.addBox(mine);
    });
    const folds = foldsOf((await storage.getWorkspaceSnapshot(workspaceId))!);
    expect(folds).toHaveLength(5);
    expect(folds[0]).toEqual(mine);
    expect(gateway.calls.filter((c) => c.system === FOLD_SYSTEM_PROMPT)).toHaveLength(4);
    expect(gateway.calls.map(userText).join()).not.toContain('我的想法');
  });

  it('the sections go into the stages that are there, after what the user has put into them', async () => {
    const { storage, workspaceId, events } = await run({}, async (storage) => {
      const s = (await storage.getWorkspaceSnapshot((await storage.listWorkspaces())[0].id))!;
      await storage.saveWorkspaceSnapshot(addSection(s, { id: 'mine', title: '我加的' }, { parentId: stageId(s.workspace.id, 'method'), beforeId: null }));
    });
    const snap = (await storage.getWorkspaceSnapshot(workspaceId))!;
    expect(snap.treeNodes.filter((n) => n.parentId === null)).toHaveLength(5);
    expect(outlineOf(snap).chapters[2].kids.map((k) => k.title)).toEqual(['我加的', 'Recomputation 方法']);
    const sk = events.find((e) => e.type === 'skeleton_ready');
    expect(sk?.type === 'skeleton_ready' && sk.treeNodes.flatMap((n) => (n.parentId === null ? [n.stage] : []))).toEqual(['problem', 'claims', 'evidence', 'limitations']);
  });

  it('continues without dictionary items when the extraction call fails', async () => {
    const { events } = await run({ dictionaryFails: true });
    const dict = events.find((e) => e.type === 'dictionary_ready');
    expect(dict).toMatchObject({ items: [] });
    expect(types(events).at(-1)).toBe('done');
  });

  it('creates FigureTableBoxes with evidence edges, interactive suggestions and paper relations', async () => {
    const { events, storage, workspaceId } = await run();
    const snap = (await storage.getWorkspaceSnapshot(workspaceId))!;
    const fig = snap.boxes.find((b) => b.type === 'figure_table')!;
    if (fig.type !== 'figure_table') throw new Error();
    const home = snap.boxes.find((b) => b.id === fig.homeId);
    expect(home?.type === 'fold' && home.payload.title).toBe('Recomputation 方法'); // which speaks of "Fig. 1"
    expect(fig.payload.caption).toBe('FlashAttention speedup over PyTorch attention on GPT-2.');
    expect(fig.payload.keyTakeawayZh).toContain('GPT-2');
    expect(fig.payload.status).toBe('ready');
    const edges = events.find((e) => e.type === 'edges_added');
    if (edges?.type !== 'edges_added') throw new Error();
    expect(edges.edges).toHaveLength(1);
    expect(edges.edges[0]).toMatchObject({ sourceBoxId: fig.id, relationType: 'supports_claim', label: '实验数据支撑' });
    expect(snap.edges.some((e) => e.id === edges.edges[0].id)).toBe(true);
    expect(events.filter((e) => e.type === 'figure_added')).toEqual([{ type: 'figure_added', box: fig }]);

    const sugg = events.find((e) => e.type === 'suggestions_ready');
    if (sugg?.type !== 'suggestions_ready') throw new Error();
    expect(sugg.boxIds.length).toBeGreaterThanOrEqual(2);
    for (const id of sugg.boxIds) {
      const b = snap.boxes.find((x) => x.id === id);
      expect(b?.type === 'fold' && b.payload.interactiveSuggestion).toBeTruthy();
    }

    const relations = await storage.listPaperRelations();
    expect(relations.map((r) => [r.referenceIndex, r.relation])).toEqual([
      [1, 'cites'],
      [2, 'improves_on'],
    ]);
    expect(relations[1].targetKey).toBe('arxiv:1604.06174');
    expect(relations[1].targetMeta.title).toBe('Training deep nets with sublinear memory cost');
  });

  it('resumes an interrupted run: reuses the cards, fills only what is missing and adds nothing twice', async () => {
    const first = await run({ failCard: '重计算' });
    const before = (await first.storage.getWorkspaceSnapshot(first.workspaceId))!;
    // simulate a run that was cut off: one more card never got its levels, and one figure box was never made
    const pending = before.boxes.find((b) => b.type === 'fold' && b.payload.status === 'ready')!;
    if (pending.type === 'fold') pending.payload = { ...pending.payload, status: 'pending', levels: { takeaway: '', key: [] } };
    const figure = before.boxes.find((b) => b.type === 'figure_table');
    if (figure) before.boxes = before.boxes.filter((b) => b.id !== figure.id);
    before.edges = before.edges.filter((e) => e.sourceBoxId !== figure?.id);
    await first.storage.saveWorkspaceSnapshot(before);
    const foldCount = before.boxes.filter((b) => b.type === 'fold').length;
    const notReady = before.boxes.filter((b) => b.type === 'fold' && b.payload.status !== 'ready').length;

    const gateway = makeGateway();
    const events: IngestSseEvent[] = [];
    await createIngestPipeline({ storage: first.storage, gateway }).runIngest({
      workspaceId: first.workspaceId,
      sourceId: first.sourceId,
      onEvent: (e) => events.push(e),
    });

    expect(types(events).at(-1)).toBe('done');
    // no second skeleton or dictionary call; one fold call per unfinished card
    expect(gateway.calls.filter((c) => c.system === SKELETON_SYSTEM_PROMPT)).toHaveLength(0);
    expect(gateway.calls.filter((c) => c.system === DICTIONARY_SYSTEM_PROMPT)).toHaveLength(0);
    expect(gateway.calls.filter((c) => c.system === FOLD_SYSTEM_PROMPT)).toHaveLength(notReady);
    expect(gateway.calls.filter((c) => c.system === RELATIONS_SYSTEM_PROMPT)).toHaveLength(0);

    const after = (await first.storage.getWorkspaceSnapshot(first.workspaceId))!;
    const folds = after.boxes.filter((b) => b.type === 'fold');
    expect(folds).toHaveLength(foldCount);
    expect(folds.every((b) => b.type === 'fold' && b.payload.status === 'ready')).toBe(true);
    expect(after.treeNodes).toHaveLength(before.treeNodes.length);
    // the missing figure box is back, each figure exactly once
    const figureIds = after.boxes.flatMap((b) => (b.type === 'figure_table' ? [b.payload.figureId] : []));
    expect(new Set(figureIds).size).toBe(figureIds.length);
    expect(figureIds).toHaveLength(makeSampleParsedPaper().figures.length);
    // skeleton_ready carries the existing cards so the web can show progress
    const skeletonEvent = events.find((e) => e.type === 'skeleton_ready');
    expect(skeletonEvent?.type === 'skeleton_ready' && skeletonEvent.boxes.filter((b) => b.type === 'fold')).toHaveLength(foldCount);
  });

  describe('links between the cards', () => {
    it('are looked for once the cards are written and the figures read, then stored and sent, last before done', async () => {
      const { events, storage, workspaceId, gateway } = await run({ links: linking([3, 1, 'supports_claim']) });
      const snap = (await storage.getWorkspaceSnapshot(workspaceId))!;
      expect(cardLinks(snap)).toEqual([['backward 重计算', 'supports_claim', 'FlashAttention 主张']]);
      const found = snap.edges.filter((e) => e.relationType === 'supports_claim' && foldsOf(snap).some((f) => f.id === e.sourceBoxId));
      expect(linksSaid(events)).toEqual([{ type: 'links_ready', edges: found }]);
      expect(found[0].label).toBeNull();
      expect(types(events).slice(-2)).toEqual(['links_ready', 'done']);
      const asked = gateway.calls.filter((c) => c.system === LINKS_SYSTEM_PROMPT);
      expect(asked.map((c) => c.tier)).toEqual(['strong']);
      expect(userText(asked[0])).toContain('[3] 方法架构与推导 > Recomputation 方法 > backward 重计算: backward 重计算 的一句话结论 | backward 重计算 要点 1 | backward 重计算 要点 2');
    });

    it('that cannot be found do not spoil the import: it says why there are none', async () => {
      const { events, storage, workspaceId } = await run({
        links: () => {
          throw new Error('rate limited');
        },
      });
      expect(linksSaid(events)).toEqual([{ type: 'links_ready', edges: [], errorMessage: 'rate limited' }]);
      expect(types(events)).not.toContain('error');
      expect(types(events).at(-1)).toBe('done');
      expect(cardLinks((await storage.getWorkspaceSnapshot(workspaceId))!)).toEqual([]);
    });

    it('go to no card that was taken away meanwhile, and not between two cards the user linked meanwhile', async () => {
      const mine = (s: WorkspaceSnapshot) => ({ id: 'mine', workspaceId: s.workspace.id, sourceBoxId: titled(s, 'backward 重计算').id, targetBoxId: titled(s, 'FlashAttention 主张').id, relationType: 'custom' as const, label: '我的' });
      const { events, snap } = await runWhile(
        LINKS_SYSTEM_PROMPT,
        (s) => ({ ...removeBoxes(s, [titled(s, 'attention 的 IO 瓶颈').id]), edges: [...s.edges, mine(s)] }),
        { links: linking([0, 1, 'supports_claim'], [1, 3, 'supports_claim'], [2, 1, 'ablation_proof']) },
      );
      expect(cardLinks(snap)).toEqual([['backward 重计算', 'custom', 'FlashAttention 主张'], ['Recomputation 方法', 'ablation_proof', 'FlashAttention 主张']]);
      expect(linksSaid(events)).toEqual([{ type: 'links_ready', edges: [snap.edges.at(-1)] }]);
    });

    it('are looked for again by a run that resumes only while no two of its cards are linked', async () => {
      const first = await run({ links: linking([3, 1, 'supports_claim']) });
      const again = async (change: (s: WorkspaceSnapshot) => WorkspaceSnapshot) => {
        await first.storage.saveWorkspaceSnapshot(change((await first.storage.getWorkspaceSnapshot(first.workspaceId))!));
        const gateway = makeGateway({ links: linking([2, 1, 'ablation_proof']) });
        const events: IngestSseEvent[] = [];
        await createIngestPipeline({ storage: first.storage, gateway }).runIngest({ workspaceId: first.workspaceId, sourceId: first.sourceId, onEvent: (e) => events.push(e) });
        const links = cardLinks((await first.storage.getWorkspaceSnapshot(first.workspaceId))!);
        return { asked: gateway.calls.filter((c) => c.system === LINKS_SYSTEM_PROMPT).length, said: linksSaid(events).map((e) => e.type === 'links_ready' && e.edges.length), links };
      };
      expect(await again((s) => s)).toEqual({ asked: 0, said: [0], links: [['backward 重计算', 'supports_claim', 'FlashAttention 主张']] });
      const unlinked = (s: WorkspaceSnapshot) => ({ ...s, edges: s.edges.filter((e) => !foldsOf(s).some((f) => f.id === e.sourceBoxId)) });
      expect(await again(unlinked)).toEqual({ asked: 1, said: [1], links: [['Recomputation 方法', 'ablation_proof', 'FlashAttention 主张']] });
    });
  });

  it('refuses a second run on the same source while one is in flight', async () => {
    const ctx = await setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = new FakeModelGateway().respondWith(async (req) => {
      if (req.system === SKELETON_SYSTEM_PROMPT) await gate;
      return makeGateway().generateText(req).then((r) => r.text);
    });
    const pipeline = createIngestPipeline({ storage: ctx.storage, gateway: slow });
    const running = pipeline.runIngest({ workspaceId: ctx.workspaceId, sourceId: ctx.sourceId, onEvent: () => undefined });
    await expect(pipeline.runIngest({ workspaceId: ctx.workspaceId, sourceId: ctx.sourceId, onEvent: () => undefined })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    release();
    await running;
    // free again afterwards: a later run resumes instead of throwing
    await expect(pipeline.runIngest({ workspaceId: ctx.workspaceId, sourceId: ctx.sourceId, onEvent: () => undefined })).resolves.toBeUndefined();
  });

  it('every prompt carries the term-preservation and no-fabrication rules', () => {
    const all = Object.entries(prompts).filter(([k]) => k.endsWith('_PROMPT'));
    expect(all.length).toBeGreaterThanOrEqual(12);
    for (const [, text] of all) {
      expect(text).toContain(GROUND_RULES);
      expect(text).toContain('专业术语保持英文原词，不得编造引用与数字');
    }
  });
});

describe('the tree the model makes of a paper', () => {
  type Node = { title: string; paragraphRange: [number, number]; takeaway?: string; children?: Node[] };
  const lines: Array<string | [ParagraphKind, string]> = [
    ['heading', '3 Method'], ['heading', '3.1 Tiling'], 'Tiles fit into SRAM, as Fig. 1 shows.', ['heading', '3.2 Recomputation'], 'The backward pass.', 'A remark between two parts.',
    ['heading', '3.2.1 Cost'], 'It costs little.', ['heading', '4 Experiments'], 'We train GPT-2.', 'It is faster.',
  ];

  async function outlineFrom(stages: Array<{ stage: string; takeaway?: string; nodes: Node[] }>, storage = new InMemoryStorageAdapter(), into?: string) {
    const seeded = into ? { storage, workspaceId: into } : await seed(storage);
    const sourceId = `src_${(await storage.getWorkspaceSnapshot(seeded.workspaceId))!.sources.length + 1}`;
    const { workspaceId } = seeded;
    await storage.saveSourceDocument({ ...(await storage.getSourceDocument('src_1'))!, id: sourceId, workspaceId });
    await storage.saveParsedPaper(sourceId, {
      ...makeSampleParsedPaper(), citationMentions: [],
      paragraphs: lines.map((l, index) => ({ index, kind: typeof l === 'string' ? 'text' : l[0], text: typeof l === 'string' ? l : l[1], pageNumber: 1 + Math.floor(index / 4), sectionPath: [] })),
    });
    const answer = answerFor();
    const gateway = new FakeModelGateway().respondWith((req) => (req.system === SKELETON_SYSTEM_PROMPT ? JSON.stringify({ title: 'T', stages }) : answer(req)));
    await createIngestPipeline({ storage, gateway }).runIngest({ workspaceId, sourceId, onEvent: () => undefined });
    const snap = (await storage.getWorkspaceSnapshot(workspaceId))!;
    const outline = outlineOf(snap);
    const sections = sectionsOf(outline).filter((n) => n.depth || n.kids.length).map((n) => [`${'  '.repeat(n.depth)}${n.title}`, n.takeaway, n.cards.flatMap((c) => c.box.payload.paragraphs.map((p) => p.sourceParagraphIndex))]);
    return { storage, workspaceId, snap, outline, sections };
  }

  const method: Node = {
    title: '方法', paragraphRange: [0, 7], takeaway: '先分块，再重算。',
    children: [
      { title: 'Tiling', paragraphRange: [1, 2], takeaway: '一张卡自己会说' },
      { title: 'Recomputation', paragraphRange: [3, 4], children: [] },
      { title: 'Cost', paragraphRange: [6, 7] },
    ],
  };
  const evidence: Node = { title: '主实验', paragraphRange: [8, 10] };

  it('is as deep as its sections go, with a sentence for every one that has others in it', async () => {
    const deep: Node = { ...method, children: [method.children![0], { title: '重算', paragraphRange: [3, 7], takeaway: '代价很小。', children: [method.children![1], method.children![2]] }] };
    const { sections } = await outlineFrom([{ stage: 'method', takeaway: '作者怎么做。', nodes: [deep] }, { stage: 'evidence', nodes: [evidence] }]);
    expect(sections.map(([title, takeaway]) => [title, takeaway])).toEqual([
      ['方法架构与推导', '作者怎么做。'],
      ['  方法', '先分块，再重算。'],
      ['    Tiling', null],
      ['    重算', '代价很小。'],
      ['      Recomputation', null],
      ['      Cost', null],
      ['实验证据与消融', null],
      ['  主实验', null],
    ]);
  });

  it('a heading alone makes no card, and what stands after a section goes with it: a card is one piece of the paper', async () => {
    const { sections } = await outlineFrom([{ stage: 'method', nodes: [method] }, { stage: 'evidence', nodes: [evidence] }]);
    expect(sections.map(([title, , own]) => [title, own])).toEqual([
      ['方法架构与推导', []],
      ['  方法', []],
      ['    Tiling', [0, 1, 2]],
      ['    Recomputation', [3, 4, 5]],
      ['    Cost', [6, 7]],
      ['实验证据与消融', []],
      ['  主实验', [8, 9, 10]],
    ]);
  });

  it('a section that says something before its parts keeps a card for that', async () => {
    const intro: Node = { title: '方法', paragraphRange: [1, 7], children: [{ title: 'Recomputation', paragraphRange: [3, 5] }, { title: 'Cost', paragraphRange: [6, 7] }] };
    const { sections } = await outlineFrom([{ stage: 'problem', nodes: [{ title: '开头', paragraphRange: [0, 0] }] }, { stage: 'method', nodes: [intro] }, { stage: 'evidence', nodes: [evidence] }]);
    expect(sections.slice(0, 6).map(([title, , own]) => [title, own])).toEqual([
      ['研究问题与动机', []],
      ['  开头', [0]],
      ['方法架构与推导', []],
      ['  方法', [1, 2]],
      ['    Recomputation', [3, 4, 5]],
      ['    Cost', [6, 7]],
    ]);
  });

  it('every figure stands with the card that speaks of it', async () => {
    const { outline } = await outlineFrom([{ stage: 'method', nodes: [method] }, { stage: 'evidence', nodes: [evidence] }]);
    const homes = cardsOf(outline).flatMap((c) => c.extras.map((e) => [c.box.payload.title, e.type === 'figure_table' && e.payload.label]));
    expect(homes).toEqual([['Tiling', 'Figure 1']]);
  });

  it('a second paper in the same document goes into the same five stages, after the first', async () => {
    const first = await outlineFrom([{ stage: 'method', nodes: [method] }]);
    const { snap, outline } = await outlineFrom([{ stage: 'method', nodes: [{ title: '另一篇的方法', paragraphRange: [0, 7] }] }, { stage: 'evidence', nodes: [evidence] }], first.storage, first.workspaceId);
    expect(snap.treeNodes.filter((n) => n.parentId === null)).toHaveLength(5);
    expect(outline.chapters.slice(2, 4).map((c) => [c.title, c.kids.map((k) => k.title)])).toEqual([['方法架构与推导', ['方法', '另一篇的方法']], ['实验证据与消融', ['主实验']]]);
  });
});

describe('what the model is given of a figure or table', () => {
  /** The sample paper with its one figure changed. */
  const runWith = (figure: Partial<ParsedFigure>) =>
    run({}, async (storage) => {
      const paper = makeSampleParsedPaper();
      paper.figures = [{ ...paper.figures[0], ...figure }];
      await storage.saveParsedPaper('src_1', paper);
    });
  const figurePrompt = (gateway: FakeModelGateway, from = 0) => userText(gateway.calls.slice(from).find((c) => c.system === FIGURE_SYSTEM_PROMPT)!);

  it('hands on the text printed in a table of a PDF, row by row', async () => {
    const { gateway } = await runWith({ id: 'tab-1', kind: 'table', label: 'Table 1', printedText: 'System | Dev | Test\nBERT | 84.1 | 90.9' });
    expect(figurePrompt(gateway)).toContain('Text printed in the table');
    expect(figurePrompt(gateway)).toContain('System | Dev | Test\nBERT | 84.1 | 90.9');
  });

  it('says of the text printed in a figure that it is labels, not results', async () => {
    const { gateway } = await runWith({ printedText: 'Runtime (ms) | 41.7\nSequence Length' });
    expect(figurePrompt(gateway)).toMatch(/Text printed in the figure \(labels[^)]*not results\)/);
    expect(figurePrompt(gateway)).toContain('Runtime (ms) | 41.7\nSequence Length');
  });

  it('keeps to the table data where the paper came with it, and adds nothing where nothing was read', async () => {
    const withData = await runWith({ kind: 'table', structuredData: { columns: ['System', 'Dev'], rows: [['BERT', '84.1']] }, printedText: 'never used' });
    expect(figurePrompt(withData.gateway)).toContain('Table data:\nSystem | Dev\nBERT | 84.1');
    expect(figurePrompt(withData.gateway)).not.toContain('never used');
    const bare = await runWith({ printedText: null });
    expect(figurePrompt(bare.gateway)).not.toContain('Text printed');
  });

  it('writes a takeaway again with the printed text, which the card itself does not carry', async () => {
    const { storage, workspaceId, gateway } = await runWith({ id: 'tab-1', kind: 'table', label: 'Table 1', printedText: 'System | Dev\nBERT | 84.1' });
    const box = (await storage.getWorkspaceSnapshot(workspaceId))!.boxes.find((b) => b.type === 'figure_table')!;
    const asked = gateway.calls.length;
    const out = await createIngestPipeline({ storage, gateway }).regenerateBox({ workspaceId, boxId: box.id });
    expect(figurePrompt(gateway, asked)).toContain('Text printed in the table');
    expect(figurePrompt(gateway, asked)).toContain('System | Dev\nBERT | 84.1');
    expect(out).toEqual({ keyTakeawayZh: 'FlashAttention 在 GPT-2 上有明显加速。', status: 'ready' });
  });

  it('tells the model how to read the printed text, and the mark for a symbol that could not be read', () => {
    expect(FIGURE_SYSTEM_PROMPT).toMatch(/text printed in the table/i);
    expect(FIGURE_SYSTEM_PROMPT).toContain(UNREADABLE);
  });
});

describe('regenerate', () => {
  async function ingested() {
    const r = await run();
    const snap = (await r.storage.getWorkspaceSnapshot(r.workspaceId))!;
    const box = snap.boxes.find((b): b is FoldBox => b.type === 'fold')!;
    return { ...r, box };
  }

  it('refuses a user-edited box with USER_EDITED_PROTECTED, and writes over the text alone when it is told to', async () => {
    const { storage, workspaceId, box, gateway } = await ingested();
    const edited = { ...box, payload: { ...box.payload, userEdited: true, title: '我的名字', bilingualMode: 'compare' as const } };
    await storage.updateBox(workspaceId, box.id, () => edited);

    const app = buildServer({ storage, gateway });
    const url = `/api/workspaces/${workspaceId}/boxes/${box.id}/regenerate`;
    const refused = await app.inject({ method: 'POST', url, payload: {} });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe('USER_EDITED_PROTECTED');

    gateway.enqueue(foldJson('全新标题', false));
    const forced = await app.inject({ method: 'POST', url, payload: { forceOverwrite: true } });
    expect(forced.statusCode).toBe(200);
    const { writing } = forced.json();
    expect(writing).toEqual({ levels: { takeaway: '全新标题 的一句话结论', key: ['全新标题 要点 1', '全新标题 要点 2'] }, status: 'ready', userEdited: false });
    const stored = (await storage.getWorkspaceSnapshot(workspaceId))!.boxes.find((b) => b.id === box.id);
    expect(stored).toEqual({ ...edited, payload: { ...edited.payload, ...writing } });
    await app.close();
  });

  it('regenerates an unedited box without force', async () => {
    const { storage, workspaceId, box, gateway } = await ingested();
    gateway.enqueue(foldJson('重写', false));
    const out = await createIngestPipeline({ storage, gateway }).regenerateBox({ workspaceId, boxId: box.id });
    expect(out).toMatchObject({ levels: { takeaway: '重写 的一句话结论' }, status: 'ready' });
  });

  it('what the user changes in a card while it is written again stays; one that is gone by then is not made again', async () => {
    const { storage, workspaceId, box } = await ingested();
    const again = (change: (s: WorkspaceSnapshot) => WorkspaceSnapshot) => {
      const gateway = new FakeModelGateway().respondWith(async () => {
        await storage.saveWorkspaceSnapshot(change((await storage.getWorkspaceSnapshot(workspaceId))!));
        return foldJson('重写', false);
      });
      return createIngestPipeline({ storage, gateway }).regenerateBox({ workspaceId, boxId: box.id });
    };
    await again((s) => renameCard(s, box.id, '我的名字'));
    const now = async () => (await storage.getWorkspaceSnapshot(workspaceId))!.boxes.find((b): b is FoldBox => b.type === 'fold' && b.id === box.id);
    expect((await now())!.payload).toMatchObject({ title: '我的名字', levels: { takeaway: '重写 的一句话结论' } });
    await expect(again((s) => removeBoxes(s, [box.id]))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await now()).toBeUndefined();
  });
});

const GONE = '这份文档已经删除，拆解已停止。';
const tempDirs: string[] = [];
const openStores: SqliteStorageAdapter[] = [];
afterEach(() => {
  for (const s of openStores.splice(0)) s.close();
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function sqliteStorage(): SqliteStorageAdapter {
  const dir = mkdtempSync(join(tmpdir(), 'maxresearch-gone-'));
  tempDirs.push(dir);
  const storage = new SqliteStorageAdapter({ filename: join(dir, 'maxresearch.db'), sourcesDir: join(dir, 'sources') });
  openStores.push(storage);
  return storage;
}

// The user deletes a document in the sidebar while its paper is still being taken apart. The run must stop:
// it must not write the document back (it would reappear in the list), and it must not go on paying for model calls.
describe.each<[string, () => StorageAdapter]>([
  ['SqliteStorageAdapter', sqliteStorage],
  ['InMemoryStorageAdapter', () => new InMemoryStorageAdapter()],
])('a document deleted while its ingest is running (%s)', (_name, makeStorage) => {
  /**
   * Runs an ingest during which the user deletes the document: either while the model writes its first answer to a
   * request of the kind `during` (`hold` keeps that answer back until it resolves), or right after the run has sent
   * the event `after` picks out.
   */
  async function ingestDeleted(
    when: { during: string; hold?: (events: IngestSseEvent[]) => Promise<void> } | { after: (event: IngestSseEvent, all: IngestSseEvent[]) => boolean },
    opts: Options = {},
    remove = (storage: StorageAdapter, id: string): Promise<void> => storage.deleteWorkspace(id),
  ) {
    const storage = makeStorage();
    const { workspaceId, sourceId } = await seed(storage);
    const other = await storage.createWorkspace({ title: '另一篇论文' });
    const otherBefore = await storage.getWorkspaceSnapshot(other.id);
    const events: IngestSseEvent[] = [];
    const answer = answerFor(opts);
    let deleted = false;
    const gateway = new FakeModelGateway().respondWith(async (req) => {
      if ('during' in when && req.system === when.during && !deleted) {
        deleted = true;
        await when.hold?.(events);
        await remove(storage, workspaceId);
      }
      return answer(req);
    });
    const onEvent = (e: IngestSseEvent) => {
      events.push(e);
      if ('after' in when && !deleted && when.after(e, events)) {
        deleted = true;
        void remove(storage, workspaceId); // both storages delete before their first await
      }
    };
    const outcome = await createIngestPipeline({ storage, gateway })
      .runIngest({ workspaceId, sourceId, onEvent })
      .then(
        () => ({ rejected: false as const, error: null }),
        (error: unknown) => ({ rejected: true as const, error: error as { code?: string; message?: string } }),
      );
    const asked = (system: string) => gateway.calls.filter((c) => c.system === system).length;
    return { storage, workspaceId, sourceId, other, otherBefore, events, outcome, asked };
  }

  /** Resolves once the run has sent an event of this type (polled: the run and the model answer interleave). */
  const until = (type: IngestSseEvent['type']) => async (events: IngestSseEvent[]) => {
    for (let i = 0; i < 200 && !events.some((e) => e.type === type); i += 1) await new Promise((r) => setTimeout(r, 1));
    if (!events.some((e) => e.type === type)) throw new Error(`the run never sent ${type}`);
  };

  it('while the outline is being generated: the run stops and the document does not come back', async () => {
    const { storage, workspaceId, events, outcome, asked } = await ingestDeleted({ during: SKELETON_SYSTEM_PROMPT });
    expect(outcome.rejected).toBe(true);
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(await storage.getWorkspaceSnapshot(workspaceId)).toBeNull();
    expect((await storage.listWorkspaces()).map((w) => w.id)).not.toContain(workspaceId);
    expect(asked(FOLD_SYSTEM_PROMPT)).toBe(0);
    expect(types(events)).not.toContain('skeleton_ready');
    expect(types(events)).not.toContain('done');
  });

  it('before its terms are merged: the global dictionary gets no terms from a paper that is gone', async () => {
    const { storage, workspaceId, outcome, asked } = await ingestDeleted({ during: DICTIONARY_SYSTEM_PROMPT, hold: until('skeleton_ready') });
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(await storage.listDictionary()).toEqual([]);
    expect(await storage.getWorkspaceSnapshot(workspaceId)).toBeNull();
    expect(asked(FOLD_SYSTEM_PROMPT)).toBe(0);
  });

  it('while the first card is being written: no more cards, no figure, no relations are asked for', async () => {
    const { storage, workspaceId, other, otherBefore, events, outcome, asked } = await ingestDeleted({ during: FOLD_SYSTEM_PROMPT });
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(await storage.getWorkspaceSnapshot(workspaceId)).toBeNull();
    // the sample paper has 4 cards; 3 are written at a time, so at most the 3 already under way were asked for
    expect(asked(FOLD_SYSTEM_PROMPT)).toBeGreaterThanOrEqual(1);
    expect(asked(FOLD_SYSTEM_PROMPT)).toBeLessThanOrEqual(3);
    expect(asked(FIGURE_SYSTEM_PROMPT)).toBe(0);
    expect(asked(RELATIONS_SYSTEM_PROMPT)).toBe(0);
    // a card of a deleted document is not reported as a card that failed
    expect(writings(events).filter((e) => e.writing.status)).toEqual([]);
    expect(types(events)).not.toContain('done');
    expect((await storage.listPaperRelations()).filter((r) => r.workspaceId === workspaceId)).toEqual([]);
    expect(await storage.getWorkspaceSnapshot(other.id)).toEqual(otherBefore);
  });

  it('while a figure is being read: its relations are not asked for, and nothing is stored for it', async () => {
    const { storage, workspaceId, events, outcome, asked } = await ingestDeleted({ during: FIGURE_SYSTEM_PROMPT });
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(asked(RELATIONS_SYSTEM_PROMPT)).toBe(0);
    expect(types(events)).not.toContain('done');
    expect(types(events)).not.toContain('suggestions_ready');
    // the figure's card was not stored, so it is not announced either
    expect(types(events)).not.toContain('figure_added');
    expect(await storage.getWorkspaceSnapshot(workspaceId)).toBeNull();
    expect((await storage.listPaperRelations()).filter((r) => r.workspaceId === workspaceId)).toEqual([]);
  });

  it('while its relations to other papers are being worked out: nothing is stored, and the run does not report done', async () => {
    const { storage, workspaceId, events, outcome } = await ingestDeleted({ during: RELATIONS_SYSTEM_PROMPT });
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(types(events)).not.toContain('done');
    expect((await storage.listPaperRelations()).filter((r) => r.workspaceId === workspaceId)).toEqual([]);
    expect(await storage.getWorkspaceSnapshot(workspaceId)).toBeNull();
  });

  it('right after its terms are ready: not one card is asked for', async () => {
    const { outcome, asked } = await ingestDeleted({ after: (e) => e.type === 'dictionary_ready' });
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(asked(FOLD_SYSTEM_PROMPT)).toBe(0);
  });

  it('right after the last card: no figure is asked for', async () => {
    const lastCard = (_e: IngestSseEvent, all: IngestSseEvent[]) => writings(all).filter((e) => e.writing.status).length === 4;
    const { outcome, asked } = await ingestDeleted({ after: lastCard });
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(asked(FOLD_SYSTEM_PROMPT)).toBe(4);
    expect(asked(FIGURE_SYSTEM_PROMPT)).toBe(0);
  });

  it('right after the figures: the model is not asked to choose among the proposed demos', async () => {
    const { outcome, asked } = await ingestDeleted({ after: (e) => e.type === 'edges_added' }, { everyCardSuggests: true });
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(asked(SUGGESTION_PICK_SYSTEM_PROMPT)).toBe(0);
    expect(asked(RELATIONS_SYSTEM_PROMPT)).toBe(0);
  });

  it('right after the demos are chosen: its relations to other papers are not asked for, nor links between its cards', async () => {
    const { outcome, asked } = await ingestDeleted({ after: (e) => e.type === 'suggestions_ready' });
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(asked(RELATIONS_SYSTEM_PROMPT)).toBe(0);
    expect(asked(LINKS_SYSTEM_PROMPT)).toBe(0);
  });

  it('while its cards are being linked: no link is stored, and the run does not report done', async () => {
    const { storage, workspaceId, events, outcome, asked } = await ingestDeleted({ during: LINKS_SYSTEM_PROMPT }, { links: linking([3, 1, 'supports_claim']) });
    expect(asked(LINKS_SYSTEM_PROMPT)).toBe(1);
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(types(events)).not.toContain('links_ready');
    expect(types(events)).not.toContain('done');
    expect(await storage.getWorkspaceSnapshot(workspaceId)).toBeNull();
  });

  it('put in the trash while the first card is being written: the run stops too, and what was made by then waits there', async () => {
    const toTrash = (storage: StorageAdapter, id: string) =>
      storage.addToTrash({ id: 'trash_1', kind: 'document', name: '论文', deletedAt: '2026-12-20T00:00:00.000Z', place: { parentId: null, index: 0, path: [] }, node: { kind: 'document', id }, workspaceIds: [id] });
    const { storage, workspaceId, events, outcome, asked } = await ingestDeleted({ during: FOLD_SYSTEM_PROMPT }, {}, toTrash);
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(asked(FOLD_SYSTEM_PROMPT)).toBeLessThanOrEqual(3);
    expect(asked(FIGURE_SYSTEM_PROMPT)).toBe(0);
    expect(types(events)).not.toContain('done');
    expect((await storage.listWorkspaces()).map((w) => w.id)).not.toContain(workspaceId);
    expect((await storage.getWorkspaceSnapshot(workspaceId))!.boxes).toHaveLength(4);
  });

  it('a run the caller cancels while its cards are being linked stops quietly: no link is kept, nothing more is sent', async () => {
    const storage = makeStorage();
    const { workspaceId, sourceId } = await seed(storage);
    const caller = new AbortController();
    const answer = answerFor({ links: linking([3, 1, 'supports_claim']) });
    const gateway = new FakeModelGateway().respondWith((req) => {
      if (req.system === LINKS_SYSTEM_PROMPT) caller.abort();
      return answer(req);
    });
    const events: IngestSseEvent[] = [];
    await createIngestPipeline({ storage, gateway }).runIngest({ workspaceId, sourceId, onEvent: (e) => events.push(e), signal: caller.signal });
    expect(gateway.calls.filter((c) => c.system === LINKS_SYSTEM_PROMPT).map((c) => c.signal?.aborted)).toEqual([true]);
    expect(types(events).slice(-1)).toEqual(['suggestions_ready']);
    expect(cardLinks((await storage.getWorkspaceSnapshot(workspaceId))!)).toEqual([]);
  });

  it('cancels the model calls that are under way when it finds the document gone', async () => {
    const storage = makeStorage();
    const { workspaceId, sourceId } = await seed(storage);
    const answer = answerFor();
    let deleted = false;
    const gateway = new FakeModelGateway().respondWith(async (req) => {
      if (req.system === FOLD_SYSTEM_PROMPT && !deleted) {
        deleted = true;
        await storage.deleteWorkspace(workspaceId);
      }
      return answer(req);
    });
    await expect(createIngestPipeline({ storage, gateway }).runIngest({ workspaceId, sourceId, onEvent: () => undefined })).rejects.toMatchObject({
      message: GONE,
    });
    const cardCalls = gateway.calls.filter((c) => c.system === FOLD_SYSTEM_PROMPT);
    expect(cardCalls.length).toBeGreaterThan(0);
    expect(cardCalls.map((c) => c.signal?.aborted)).toEqual(cardCalls.map(() => true));
  });

  it('while the model chooses among the proposed demos: the run ends saying the document was deleted', async () => {
    const { outcome, asked, events } = await ingestDeleted({ during: SUGGESTION_PICK_SYSTEM_PROMPT }, { everyCardSuggests: true });
    expect(asked(SUGGESTION_PICK_SYSTEM_PROMPT)).toBe(1);
    expect(outcome.error).toMatchObject({ code: 'NOT_FOUND', message: GONE });
    expect(asked(RELATIONS_SYSTEM_PROMPT)).toBe(0);
    expect(types(events)).not.toContain('done');
  });

  it('asks the model to choose when more demos are proposed than are kept, while the document is there', async () => {
    const storage = makeStorage();
    const { workspaceId, sourceId } = await seed(storage);
    const gateway = makeGateway({ everyCardSuggests: true });
    const events: IngestSseEvent[] = [];
    await createIngestPipeline({ storage, gateway }).runIngest({ workspaceId, sourceId, onEvent: (e) => events.push(e) });
    expect(gateway.calls.filter((c) => c.system === SUGGESTION_PICK_SYSTEM_PROMPT)).toHaveLength(1);
    const ready = events.find((e) => e.type === 'suggestions_ready');
    expect(ready?.type === 'suggestions_ready' ? ready.boxIds : []).toHaveLength(3);
    expect(types(events).at(-1)).toBe('done');
  });

  it('a run the caller cancels still stops quietly: the cancel reaches the model, the document stays', async () => {
    const storage = makeStorage();
    const { workspaceId, sourceId } = await seed(storage);
    const caller = new AbortController();
    const answer = answerFor();
    const gateway = new FakeModelGateway().respondWith((req) => {
      if (req.system === FOLD_SYSTEM_PROMPT) caller.abort(); // the browser tab is closed while the cards are written
      return answer(req);
    });
    const events: IngestSseEvent[] = [];
    await createIngestPipeline({ storage, gateway }).runIngest({ workspaceId, sourceId, onEvent: (e) => events.push(e), signal: caller.signal });

    const asked = (system: string) => gateway.calls.filter((c) => c.system === system);
    expect(asked(FOLD_SYSTEM_PROMPT).length).toBeLessThanOrEqual(3);
    expect(asked(FOLD_SYSTEM_PROMPT).map((c) => c.signal?.aborted)).toEqual(asked(FOLD_SYSTEM_PROMPT).map(() => true));
    expect(asked(FIGURE_SYSTEM_PROMPT)).toHaveLength(0);
    expect(types(events)).not.toContain('done');
    expect(types(events)).not.toContain('error');
    // the outline is kept: the run can be continued later
    expect((await storage.getWorkspaceSnapshot(workspaceId))!.boxes.filter((b) => b.type === 'fold')).toHaveLength(4);
  });

  it('a run started by a caller who has already cancelled writes no cards', async () => {
    const storage = makeStorage();
    const { workspaceId, sourceId } = await seed(storage);
    const caller = new AbortController();
    caller.abort();
    const gateway = makeGateway();
    await createIngestPipeline({ storage, gateway }).runIngest({ workspaceId, sourceId, onEvent: () => undefined, signal: caller.signal });
    expect(gateway.calls.filter((c) => c.system === FOLD_SYSTEM_PROMPT)).toHaveLength(0);
  });

  it('through the route: the stream ends with an error that says the document was deleted', async () => {
    const storage = makeStorage();
    const { workspaceId, sourceId } = await seed(storage);
    const answer = answerFor();
    let deleted = false;
    const gateway = new FakeModelGateway().respondWith(async (req) => {
      if (req.system === FOLD_SYSTEM_PROMPT && !deleted) {
        deleted = true;
        await storage.deleteWorkspace(workspaceId);
      }
      return answer(req);
    });
    const app = buildServer({ storage, gateway });
    const res = await app.inject({ method: 'POST', url: `/api/workspaces/${workspaceId}/ingest/${sourceId}` });
    const events = res.body
      .split('\n\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l.replace(/^data: /, '')) as IngestSseEvent);
    expect(events.at(-1)).toEqual({ type: 'error', code: 'NOT_FOUND', message: GONE });
    expect(events.filter((e) => e.type === 'error')).toHaveLength(1);
    await app.close();
  });

  it('a document that is still there is ingested to the end, as before', async () => {
    const storage = makeStorage();
    const { workspaceId, sourceId } = await seed(storage);
    const events: IngestSseEvent[] = [];
    await createIngestPipeline({ storage, gateway: makeGateway() }).runIngest({ workspaceId, sourceId, onEvent: (e) => events.push(e) });
    expect(types(events).at(-1)).toBe('done');
    const folds = (await storage.getWorkspaceSnapshot(workspaceId))!.boxes.filter((b): b is FoldBox => b.type === 'fold');
    expect(folds.map((b) => b.payload.status)).toEqual(['ready', 'ready', 'ready', 'ready']);
  });
});

describe('ingest route', () => {
  it('streams SSE events and ends with done', async () => {
    const { storage, workspaceId, sourceId } = await setup();
    const app = buildServer({ storage, gateway: makeGateway() });
    const res = await app.inject({ method: 'POST', url: `/api/workspaces/${workspaceId}/ingest/${sourceId}` });
    expect(res.headers['content-type']).toContain('text/event-stream');
    const events = res.body
      .split('\n\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l.replace(/^data: /, '')) as IngestSseEvent);
    expect(events[0].type).toBe('parse_done');
    expect(events.at(-1)!.type).toBe('done');
    await app.close();
  });

  it('answers 404 before streaming for an unknown source, and 412 without a gateway', async () => {
    const { storage, workspaceId } = await setup();
    const app = buildServer({ storage, gateway: makeGateway() });
    const missing = await app.inject({ method: 'POST', url: `/api/workspaces/${workspaceId}/ingest/nope` });
    expect(missing.statusCode).toBe(404);
    await app.close();
    const bare = buildServer({ storage });
    const noModel = await bare.inject({ method: 'POST', url: `/api/workspaces/${workspaceId}/ingest/src_1` });
    expect(noModel.statusCode).toBe(412);
    await bare.close();
  });

  it('ends with an error event when the skeleton cannot be generated', async () => {
    const { storage, workspaceId, sourceId } = await setup();
    const gateway = new FakeModelGateway().respondWith('no json here');
    const app = buildServer({ storage, gateway });
    const res = await app.inject({ method: 'POST', url: `/api/workspaces/${workspaceId}/ingest/${sourceId}` });
    const last = JSON.parse(res.body.trim().split('\n\n').at(-1)!.replace(/^data: /, ''));
    expect(last).toMatchObject({ type: 'error', code: 'INVALID_MODEL_JSON' });
    await app.close();
  });
});
