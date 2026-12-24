import { describe, expect, it, vi } from 'vitest';
import type { BackupService } from '../../src/server/backup/backupService';
import { buildServer } from '../../src/server/index';
import { askMaterial, excerptsFor, streamAskAnswer, termsOf, type AskLimits } from '../../src/server/pipeline/askService';
import { ASK_SYSTEM_PROMPT, GROUND_RULES } from '../../src/server/pipeline/prompts';
import { apiPaths } from '../../src/shared/api';
import type { AskExcerpt, AskStreamEvent } from '../../src/shared/ask';
import { createWorkspace, emptyPaperMeta, emptySnapshot } from '../../src/shared/factories';
import type { CitationMention, GenerateTextRequest, ParsedFigure, ParsedPaper, ParsedParagraph, ParsedReference } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';
import { cardId, figureId, makePaper, nodeId } from '../helpers/paper';

/** Paragraphs of the paper: `[page, text]`, numbered as they come. */
const paragraphs = (...rows: Array<[number | null, string]>): ParsedParagraph[] =>
  rows.map(([pageNumber, text], index) => ({ index, text, pageNumber, sectionPath: [], kind: 'text' }));
const figure = (more: Partial<ParsedFigure>): ParsedFigure => ({ id: 'Figure 1', kind: 'figure', label: 'Figure 1', caption: '', pageNumber: null, imagePath: null, structuredData: null, cropRect: null, ...more });
const reference = (index: number, rawText: string): ParsedReference => ({ index, key: `ref-${index}`, rawText, title: null, authors: [], year: null, doi: null, arxivId: null });
const parsedPaper = (more: Partial<ParsedPaper>): ParsedPaper => ({
  meta: emptyPaperMeta('Highway Networks'), origin: 'pdf', pageCount: 5, paragraphs: [], figures: [], references: [], citationMentions: [], ...more,
});

const WORDS = paragraphs(
  [1, 'Deeper networks are more difficult to train.'],
  [2, 'We use gating units [2] to regulate the flow of information.'],
  [3, 'The transform gate is a sigmoid.'],
  [4, 'Plain networks become harder to optimize with depth.'],
  [5, 'We thank our funders.'],
);
const MENTIONS: CitationMention[] = [{ paragraphIndex: 1, start: 20, end: 23, referenceIndexes: [2] }];
const REFERENCES = [reference(1, 'Nobody cites this one here.'), reference(2, 'S. Hochreiter and J. Schmidhuber. Long short-term memory. 1997.')];

/** Cards 引言 (P.1), Method (P.2–3) and Optimization (P.4) with Figure 1 under 实验, 致谢 (P.5); its file is read. */
async function paper(more: Partial<ParsedPaper> = {}) {
  const snapshot = makePaper({
    tree: [
      { title: '引言', pages: [1, 1] },
      { title: '方法', stage: 'method', kids: [{ title: 'Method', pages: [2, 3] }] },
      { title: '实验', stage: 'evidence', kids: [{ title: 'Optimization', pages: [4, 4] }] },
      { title: '致谢', stage: 'limitations', pages: [5, 5] },
    ],
    figures: [{ label: 'Figure 1', page: 4, home: 'Optimization' }],
  });
  const storage = new InMemoryStorageAdapter([snapshot]);
  await storage.saveParsedPaper('src', parsedPaper({ paragraphs: WORDS, citationMentions: MENTIONS, references: REFERENCES, ...more }));
  return { snapshot, storage };
}

const whole = { documentIds: ['ws_paper'], sectionId: null };
const texts = (excerpts: AskExcerpt[]) => excerpts.map((e) => e.text);

describe('what a question about a paper is answered from', () => {
  it('its words page by page, with the card each is in', async () => {
    const { storage } = await paper();
    const { excerpts } = await askMaterial(storage, whole);
    expect(excerpts.map(({ page, cardId: card }) => [page, card])).toEqual([[1, cardId('引言')], [2, cardId('Method')], [3, cardId('Method')], [4, cardId('Optimization')], [5, cardId('致谢')]]);
    expect(excerpts[2]).toEqual({ documentId: 'ws_paper', sourceId: 'src', page: 3, cardId: cardId('Method'), text: 'The transform gate is a sigmoid.' });
  });

  it('a figure or table where its page is: what is written under it, and what stands in it', async () => {
    const table = figure({ id: 'Table 1', kind: 'table', label: 'Table 1', caption: 'Accuracy.', pageNumber: 3, structuredData: { columns: ['Network', 'Accuracy'], rows: [['Highway', '92.24%']] } });
    const { storage } = await paper({ figures: [figure({ caption: 'Depth comparison.', pageNumber: 4, printedText: 'plain | highway' }), table] });
    const { excerpts, papers } = await askMaterial(storage, whole);
    expect(excerpts.map((e) => [e.page, e.text]).slice(2, 8)).toEqual([
      [3, 'The transform gate is a sigmoid.'],
      [3, 'Table 1: Accuracy.'],
      [3, 'Network | Accuracy\nHighway | 92.24%'],
      [4, 'Plain networks become harder to optimize with depth.'],
      [4, 'Figure 1: Depth comparison.'],
      [4, 'plain | highway'],
    ]);
    expect(excerpts.find((e) => e.text.startsWith('Figure 1'))!.cardId).toBe(figureId('Figure 1'));
    expect(papers[0].cards.get(figureId('Figure 1'))).toBe('Figure 1');
  });

  it('a formula as LaTeX; no headings, and no caption twice', async () => {
    const rows = paragraphs([1, '2 Highway Networks'], [1, 'y = H(x)'], [4, 'Figure 1: Depth.'], [4, 'Words.']);
    rows[0].kind = 'heading';
    Object.assign(rows[1], { kind: 'equation', latex: 'y = H(x)' });
    rows[2].kind = 'caption';
    const { storage } = await paper({ paragraphs: rows, figures: [figure({ caption: 'Depth.', pageNumber: 4 })] });
    expect(texts((await askMaterial(storage, whole)).excerpts)).toEqual(['$$ y = H(x) $$', 'Words.', 'Figure 1: Depth.']);
  });

  it('a long paragraph in pieces that end where its sentences do, a formula never cut; nothing for empty ones', async () => {
    const long = Array.from({ length: 30 }, (_, i) => `Sentence ${i} says one more thing about it.`).join(' ');
    const formula = `$$ ${'x + '.repeat(150)}y $$`;
    const { storage } = await paper({ paragraphs: paragraphs([1, long], [2, '   '], [3, formula]) });
    const { excerpts } = await askMaterial(storage, whole);
    const pieces = excerpts.filter((e) => e.page === 1);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.map((e) => e.text).join(' ')).toBe(long);
    for (const e of pieces) expect(e.text.endsWith('.')).toBe(true);
    expect(texts(excerpts)).not.toContain('');
    expect(excerpts.at(-1)!.text).toBe(formula);
  });

  it('a piece does not end after e.g. or et al., which end no sentence', async () => {
    const text = `${'Words that come first. '.repeat(12)}Then the bias is set to a negative value, e.g. -1 or -3, as Gers et al. (1999) did, and ${'so on and on '.repeat(12)}until the end.`;
    const { storage } = await paper({ paragraphs: paragraphs([1, text]) });
    const [first, second] = texts((await askMaterial(storage, whole)).excerpts);
    expect(first.endsWith('come first.')).toBe(true);
    expect(second.startsWith('Then the bias')).toBe(true);
  });

  it('only the part under a section of the argument, with its figures, where it was narrowed to one', async () => {
    const { storage } = await paper({ figures: [figure({ caption: 'Depth.', pageNumber: 4 })] });
    const under = async (sectionId: string) => texts((await askMaterial(storage, { ...whole, sectionId })).excerpts);
    expect(await under(nodeId('方法'))).toEqual([WORDS[1].text, WORDS[2].text]);
    expect(await under(nodeId('Optimization'))).toEqual([WORDS[3].text, 'Figure 1: Depth.']);
    // a section that is not there any more: all of it
    expect(await under('gone')).toHaveLength(6);
  });

  it('what the cards say where the file was not read, without pages where it has none', async () => {
    const snapshot = makePaper({ pageCount: null, tree: [{ title: '笔记', text: ['First.', 'Second.'] }] });
    const { excerpts } = await askMaterial(new InMemoryStorageAdapter([snapshot]), whole);
    expect(excerpts).toEqual([
      { documentId: 'ws_paper', sourceId: 'src', page: null, cardId: cardId('笔记'), text: 'First.' },
      { documentId: 'ws_paper', sourceId: 'src', page: null, cardId: cardId('笔记'), text: 'Second.' },
    ]);
  });

  it('of several papers, each in its turn; none that are not there', async () => {
    const { storage, snapshot } = await paper();
    await storage.saveWorkspaceSnapshot(emptySnapshot(createWorkspace('ResNet', 'ws_two')));
    await storage.saveSourceDocument({ ...snapshot.sources[0], id: 'src2', workspaceId: 'ws_two' });
    await storage.saveParsedPaper('src2', parsedPaper({ paragraphs: paragraphs([1, 'Residual learning.']) }));
    const { excerpts, papers } = await askMaterial(storage, { documentIds: ['ws_two', 'gone', 'ws_paper'], sectionId: null });
    expect(papers.map((p) => [p.number, p.title])).toEqual([[1, 'ResNet'], [3, '论文']]);
    expect(excerpts[0]).toMatchObject({ documentId: 'ws_two', sourceId: 'src2', page: 1, text: 'Residual learning.' });
    expect(excerpts).toHaveLength(6);
    await expect(askMaterial(storage, { documentIds: ['gone'], sectionId: null })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('a paper too long to give the model all of it', () => {
  /** 40 pages of 30 sentences; page 23 is the one about momentum. */
  const longPaper = () =>
    paper({
      paragraphs: paragraphs(
        ...Array.from({ length: 40 }, (_, i): [number, string] => [
          i + 1,
          i + 1 === 23 ? 'Momentum accumulates past gradients.' : Array.from({ length: 30 }, (_, j) => `Page ${i + 1} line ${j} is of other things.`).join(' '),
        ]),
      ),
    });
  const small: AskLimits = { whole: 2000, picked: 800 };
  const pages = (excerpts: AskExcerpt[]) => [...new Set(excerpts.map((e) => e.page))];

  it('all of it where it fits, without looking for pages first', async () => {
    const { storage } = await paper();
    const gateway = new FakeModelGateway();
    const material = await askMaterial(storage, whole);
    let picking = false;
    expect(await excerptsFor({ gateway }, material, { question: 'gate 是什么？' }, () => (picking = true))).toEqual(material.excerpts);
    expect(picking).toBe(false);
    expect(gateway.calls).toHaveLength(0);
  });

  it('the pages the fast model picks from a list of all pages, in the order of the paper', async () => {
    const { storage } = await longPaper();
    const material = await askMaterial(storage, whole);
    const gateway = new FakeModelGateway().enqueue('{"pages": [23], "words": []}');
    let picking = false;
    const picked = await excerptsFor({ gateway }, material, { question: '动量是什么？' }, () => (picking = true), small);
    expect(picking).toBe(true);
    expect(gateway.calls.map((c: GenerateTextRequest) => c.tier)).toEqual(['fast']);
    const index = gateway.calls[0].messages.at(-1)!.content;
    for (const part of ['动量是什么？', '#23 P.23', '#40 P.40']) expect(index).toContain(part);
    // what fits: the page picked and those beside it
    expect(pages(picked)).toContain(23);
    expect(pages(picked).every((p) => Math.abs(p! - 23) <= 1)).toBe(true);
    expect(picked.map((e) => e.page)).toEqual(picked.map((e) => e.page).sort((a, b) => a! - b!));
  });

  it('a question in Chinese is looked for in the English paper by the words the fast model gives for it', async () => {
    const { storage } = await longPaper();
    const material = await askMaterial(storage, whole);
    const gateway = new FakeModelGateway().enqueue('{"pages": [], "words": ["momentum"]}');
    const picked = await excerptsFor({ gateway }, material, { question: '动量是什么？' }, () => {}, small);
    expect(picked.map((e) => e.page)).toContain(23);
  });

  it('only by the words of the question where the model cannot pick; never fails for being long', async () => {
    const { storage } = await longPaper();
    const material = await askMaterial(storage, whole);
    for (const reply of [new Error('rate limited'), 'no json here']) {
      const gateway = new FakeModelGateway().respondWith(reply);
      expect(pages(await excerptsFor({ gateway }, material, { question: 'Momentum 是什么？' }, () => {}, small))).toContain(23);
    }
    const nothing = await excerptsFor({ gateway: new FakeModelGateway().enqueue('{"pages": []}') }, material, { question: '完全无关' }, () => {}, small);
    expect(nothing.length).toBeGreaterThan(0);
  });

  it('a question after another is looked for with the one before', async () => {
    const { storage } = await longPaper();
    const material = await askMaterial(storage, whole);
    const gateway = new FakeModelGateway().respondWith(new Error('down'));
    const picked = await excerptsFor({ gateway }, material, { question: '它有什么缺点？', before: [{ question: 'momentum 是什么？', answer: '...' }] }, () => {}, small);
    expect(picked.map((e) => e.page)).toContain(23);
  });

  it('words are the same however the file writes their letters', () => {
    expect(termsOf('学习率太⼤会⽅向不对')).toEqual(termsOf('学习率太大会方向不对'));
    expect(termsOf('ＳＧＤ　with eﬃcient gates')).toEqual(termsOf('SGD with efficient gate'));
  });
});

describe('the answer', () => {
  const asked = async (more: { question: string; before?: Array<{ question: string; answer: string }> }) => {
    const { storage } = await paper();
    const material = await askMaterial(storage, whole);
    const gateway = new FakeModelGateway().enqueue('transform gate 是 sigmoid。[#3]');
    let text = '';
    for await (const delta of await streamAskAnswer({ gateway }, material.excerpts, material, more)) text += delta;
    return { text, call: gateway.calls[0] };
  };

  it('is written by the strong model from the numbered excerpts, page by page', async () => {
    const { text, call } = await asked({ question: 'transform gate 是什么？', before: [{ question: '这篇论文讲什么？', answer: 'Highway Networks。' }] });
    expect(text).toBe('transform gate 是 sigmoid。[#3]');
    expect(call.tier).toBe('strong');
    expect(call.messages[0]).toEqual({ role: 'system', content: ASK_SYSTEM_PROMPT });
    const said = call.messages.at(-1)!.content;
    expect(said).toContain(`--- P.3 · Method ---\n[#3] ${WORDS[2].text}\n--- P.4 · Optimization ---\n[#4] ${WORDS[3].text}`);
    expect(said).toContain('这篇论文讲什么？');
    expect(said).toContain('Highway Networks。');
    expect(said.trim().endsWith('transform gate 是什么？')).toBe(true);
  });

  it('knows the works those excerpts cite, from the reference list of the paper, and no others', async () => {
    const said = (await asked({ question: 'gating 从哪来？' })).call.messages.at(-1)!.content;
    expect(said).toContain(REFERENCES[1].rawText);
    expect(said).not.toContain(REFERENCES[0].rawText);
  });

  it('keeps to the rules of every answer here: terms in English, nothing invented, what is not in the paper apart', () => {
    expect(ASK_SYSTEM_PROMPT).toContain(GROUND_RULES);
    expect(ASK_SYSTEM_PROMPT).toContain('<outside>');
    expect(ASK_SYSTEM_PROMPT).toContain('[#3]');
  });
});

const eventsOf = (body: string) =>
  body
    .split('\n\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => JSON.parse(l.slice(6)) as AskStreamEvent);

describe('POST /api/ask/stream', () => {
  const post = async (gateway: FakeModelGateway, payload: object, more?: Partial<ParsedPaper>) => {
    const app = buildServer({ storage: (await paper(more)).storage, gateway });
    const res = await app.inject({ method: 'POST', url: '/api/ask/stream', payload });
    await app.close();
    return res;
  };

  it('sends what the answer is made from, then the answer as it comes', async () => {
    const res = await post(new FakeModelGateway().enqueue('越深越难优化。[#4]'), { question: '深了会怎样？', scope: whole });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    const events = eventsOf(res.body);
    expect(events[0]).toMatchObject({ type: 'excerpts' });
    expect((events[0] as { excerpts: AskExcerpt[] }).excerpts).toHaveLength(5);
    expect(events.filter((e) => e.type === 'delta').length).toBeGreaterThan(1);
    expect(events.at(-1)).toEqual({ type: 'done', text: '越深越难优化。[#4]' });
  });

  it('says that it looks for the pages first where the paper is long', async () => {
    const long = paragraphs(...Array.from({ length: 120 }, (_, i): [number, string] => [i + 1, 'One very long page. '.repeat(60)]));
    const gateway = new FakeModelGateway().respondWith((req) => (req.tier === 'fast' ? '{"pages": [7]}' : '答。[#1]'));
    const events = eventsOf((await post(gateway, { question: '第七页讲什么？', scope: whole }, { paragraphs: long })).body);
    expect(events.map((e) => e.type).slice(0, 2)).toEqual(['picking', 'excerpts']);
    expect((events[1] as { excerpts: AskExcerpt[] }).excerpts.map((e) => e.page)).toContain(7);
    expect(events.at(-1)).toEqual({ type: 'done', text: '答。[#1]' });
  });

  it('an error event when the model fails; 404 for a paper that is not there; 400 for a question that is not one', async () => {
    const failed = await post(new FakeModelGateway().enqueue(new Error('rate limited')), { question: 'q', scope: whole });
    expect(eventsOf(failed.body).at(-1)).toEqual({ type: 'error', code: 'MODEL_ERROR', message: 'rate limited' });
    expect((await post(new FakeModelGateway(), { question: 'q', scope: { documentIds: ['gone'], sectionId: null } })).statusCode).toBe(404);
    for (const payload of [{ scope: whole }, { question: ' ', scope: whole }, { question: 'q', scope: { documentIds: [], sectionId: null } }])
      expect((await post(new FakeModelGateway(), payload)).statusCode).toBe(400);
  });

  it('is under way while it answers: a backup is not restored meanwhile, and is once it is done', async () => {
    let finish: (() => void) | undefined;
    const gateway = new FakeModelGateway().respondWith(() => new Promise<string>((resolve) => (finish = () => resolve('越深越难优化。[#1]'))));
    const restored: string[] = [];
    const backups = { restoring: false, writing: 0, restore: async (id: string) => (restored.push(id), { restored: id }) } as unknown as BackupService;
    const app = buildServer({ storage: (await paper()).storage, gateway, backups });
    try {
      const answering = app.inject({ method: 'POST', url: '/api/ask/stream', payload: { question: '为什么越深越难训练？', scope: whole } });
      await vi.waitFor(() => expect(finish).toBeDefined());
      const refused = await app.inject({ method: 'POST', url: apiPaths.backupRestore('2026-12-20 08.00.00') });
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toMatchObject({ error: { code: 'BUSY' } });
      finish!();
      expect(eventsOf((await answering).body).at(-1)).toMatchObject({ type: 'done' });
      expect((await app.inject({ method: 'POST', url: apiPaths.backupRestore('2026-12-20 08.00.00') })).statusCode).toBe(200);
      expect(restored).toEqual(['2026-12-20 08.00.00']);
    } finally {
      await app.close();
    }
  });
});
