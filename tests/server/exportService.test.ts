// The offline web page and the PDF: the paper in the three views of the app, drawn from one outline. 通读 Full reads the
// paper in the order of its pages, the original beside each card; everything else follows the argument.
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { buildOfflineHtml, buildPrintHtml, collectExportData, generatePdf, scrubLocalPaths, type ExportData } from '../../src/server/export/exportService';
import type { ExportRequest } from '../../src/shared/api';
import { createBox, createReadNextItem } from '../../src/shared/factories';
import type { ArgumentTreeNode, FoldBox, WorkspaceSnapshot } from '../../src/shared/types';
import {
  InMemoryStorageAdapter,
  makeSampleDictionary,
  makeSampleParsedPaper,
  makeSampleReadNext,
  makeSampleSnapshot,
  SAMPLE_IDS,
  SAMPLE_PAPER_META,
  SAMPLE_WS_ID,
} from '../helpers';

const I = SAMPLE_IDS;
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const FIG_PATH = '/Users/someone/Documents/MaxResearch/data/sources/ws_sample/src_arxiv/fig-1.png';

async function seededStorage(snapshot = makeSampleSnapshot()) {
  const storage = new InMemoryStorageAdapter([snapshot]);
  const parsed = makeSampleParsedPaper();
  parsed.figures[0].imagePath = FIG_PATH;
  await storage.saveParsedPaper(I.source, parsed);
  const { entries, links } = makeSampleDictionary();
  for (const e of entries) await storage.upsertDictionaryEntry(e);
  for (const l of links) await storage.linkDictionaryEntry(l);
  await storage.upsertReadNext(makeSampleReadNext());
  await storage.upsertReadNext(createReadNextItem({ workspaceId: SAMPLE_WS_ID, kind: 'concept', label: 'Online softmax', conceptText: 'Online softmax', status: 'done' }));
  return storage;
}

const readAsset = async (p: string) => (p === FIG_PATH ? PNG_B64 : null);

async function sampleData(snapshot: WorkspaceSnapshot = makeSampleSnapshot()): Promise<ExportData> {
  const data = await collectExportData(await seededStorage(snapshot), SAMPLE_WS_ID, readAsset);
  if (!data) throw new Error('no data');
  return data;
}

const opts = (over: Partial<ExportRequest> = {}): ExportRequest => ({ view: 'read', level: 'full', ...over });
const dom = (html: string) => new JSDOM(html).window.document;
/** The page with its script running; jsdom has no scrolling. */
function live(html: string) {
  const win = new JSDOM(html, { runScripts: 'dangerously' }).window;
  win.HTMLElement.prototype.scrollIntoView = () => undefined;
  const key = (k: string) => win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true }));
  return { win, doc: win.document, key };
}
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
const idsOf = (list: Iterable<Element>) => [...list].map((e) => e.getAttribute('data-box-id'));

/** Every reference that would load a script, a stylesheet, a font or a picture from the network. */
function remoteAssetRefs(html: string): string[] {
  const patterns = [
    /<script\b[^>]*\bsrc\s*=/gi,
    /<link\b[^>]*\bhref\s*=\s*["']?\s*(?:https?:)?\/\//gi,
    /<img\b[^>]*\bsrc\s*=\s*["']?\s*(?:https?:)?\/\//gi,
    /@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//gi,
    /url\(\s*["']?\s*(?:https?:)?\/\//gi,
  ];
  return patterns.flatMap((re) => html.match(re) ?? []);
}

describe('helpers', () => {
  it('scrubLocalPaths removes absolute home paths and given prefixes', () => {
    expect(scrubLocalPaths('see /Users/someone/x.pdf now')).not.toContain('/Users/');
    expect(scrubLocalPaths('at /srv/maxdata/a.png', ['/srv/maxdata'])).not.toContain('/srv/maxdata');
  });
});

describe('collectExportData', () => {
  it('reads snapshot, paper dictionary, read-next list and embeds figure images; null for unknown workspace', async () => {
    const data = await sampleData();
    expect(data.snapshot.workspace.id).toBe(SAMPLE_WS_ID);
    expect(data.dictionary.map((i) => i.entry.id).sort()).toEqual([I.termAttention, I.termHbm, I.vocabIntractable, I.symbolN].sort());
    expect(data.readNext).toHaveLength(2);
    expect(data.figureImages.get(I.figure)).toBe(`data:image/png;base64,${PNG_B64}`);
    expect(await collectExportData(await seededStorage(), 'ws_missing', readAsset)).toBeNull();
  });
});

describe('the offline web page', () => {
  it('is one file with everything in it: styles, fonts, formulas, the figure, and nothing from the network', async () => {
    const html = buildOfflineHtml(await sampleData(), opts());
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html.trimEnd().endsWith('</html>')).toBe(true);
    expect(html).toContain('--sk-page:');
    expect(html).toContain('data:font/woff2;base64,');
    expect(html).not.toMatch(/url\(fonts\//);
    expect(html).toContain('class="katex"');
    expect(html).toContain(`data:image/png;base64,${PNG_B64}`);
    expect(html.split(PNG_B64)).toHaveLength(2); // the picture is in it once, however many views show it
    expect(html).not.toContain('/api/sources/');
    expect(remoteAssetRefs(html)).toEqual([]);
  });

  it('has the three views and the three amounts of text, and opens as it was exported', async () => {
    const page = dom(buildOfflineHtml(await sampleData(), opts({ view: 'nested', level: 'takeaway' })));
    expect([page.body.dataset.view, page.body.dataset.level]).toEqual(['nested', 'takeaway']);
    const names = (key: string) => [...page.querySelectorAll(`[data-set-${key}]`)].map((b) => [b.getAttribute(`data-set-${key}`), b.textContent, b.getAttribute('aria-pressed')]);
    expect(names('view')).toEqual([['read', '通读', 'false'], ['nested', '嵌套框', 'true'], ['tree', '树状图', 'false']]);
    expect(names('level')).toEqual([['full', 'Full', 'false'], ['takeaway', 'Takeaway', 'true'], ['topic', 'Topic', 'false']]);
  });

  it('switches the view with 1 to 3 and the amount of text with [ and ], as the app does', async () => {
    const { doc, key } = live(buildOfflineHtml(await sampleData(), opts()));
    const now = () => [doc.body.dataset.view, doc.body.dataset.level];
    key('3');
    expect(now()).toEqual(['tree', 'full']);
    key('[');
    expect(now()).toEqual(['tree', 'takeaway']);
    key('[');
    key('[');
    expect(now()).toEqual(['tree', 'topic']);
    key(']');
    expect(now()).toEqual(['tree', 'takeaway']);
    doc.querySelector<HTMLButtonElement>('[data-set-view="read"]')!.click();
    expect(now()).toEqual(['read', 'takeaway']);
    expect(doc.querySelector('[data-set-view="read"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(doc.querySelector('[data-set-level="takeaway"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('in 通读 Full reads the paper by its pages, a stage named where it begins; the other views follow the argument', async () => {
    const page = dom(buildOfflineHtml(await sampleData(), opts()));
    const byPage = [...page.querySelectorAll('.mx-by-page :is(.mx-chapter, .mx-part)')].map((e) => (e.classList.contains('mx-chapter') ? e.firstChild!.textContent : e.getAttribute('data-box-id')));
    expect(byPage).toEqual(['核心主张与贡献', I.foldClaims, '方法架构与推导', I.foldMethod, I.figure]); // a figure stands by its page
    const named = [...page.querySelectorAll('.mx-by-argument :is(.mx-sec > .mx-head > .mx-name, .mx-title)')].map((e) => e.firstChild!.textContent);
    expect(named).toEqual(['研究问题与动机', '核心主张与贡献', 'IO-aware exact attention', '方法架构与推导', 'Tiling 与重计算', 'Recomputation', '反向传播重计算', '实验证据与消融', '局限性与边界']);
    // 通读 with less text, as the app folds it: each chapter that has something by name, every section directly in it in
    // a sentence, and the deeper ones as lines of the contents
    expect([...page.querySelectorAll('.mx-by-rows :is(.mx-chapter, .mx-row)')].map((e) => [e.id, e.className])).toEqual([
      [`row-sec-${I.stageClaims}`, 'mx-chapter mx-c-blue'],
      [`row-own-${I.stageClaims}`, 'mx-row mx-own mx-one'],
      [`row-sec-${I.stageMethod}`, 'mx-chapter mx-c-teal'],
      [`row-sec-${I.sectionTiling}`, 'mx-row mx-one'],
      [`row-sec-${I.pointRecompute}`, 'mx-row mx-deep'],
    ]);
    const method = makeSampleSnapshot().boxes.find((b) => b.id === I.foldMethod) as FoldBox;
    expect(page.querySelector(`#row-sec-${I.sectionTiling} .mx-row-says`)!.textContent).toBe(method.payload.levels.takeaway);
    expect([...page.querySelectorAll('nav.mx-tree a')].map((a) => a.getAttribute('href'))).toEqual(
      [`tn_${SAMPLE_WS_ID}_problem`, I.stageClaims, I.stageMethod, I.sectionTiling, I.pointRecompute, I.stageEvidence, `tn_${SAMPLE_WS_ID}_limitations`].map((id) => `#sec-${id}`),
    );
  });

  it('a card has its pages, its sentence and its key points; in 通读 Full its original stands beside it', async () => {
    const page = dom(buildOfflineHtml(await sampleData(), opts()));
    const read = page.getElementById(`read-${I.foldClaims}`)!;
    expect(read.querySelector('.mx-pages')!.textContent).toBe('P.1–2');
    expect(read.querySelector('.mx-take')!.textContent).toContain('FlashAttention 用 tiling 减少 HBM 读写');
    expect(read.querySelectorAll('.mx-key > li')).toHaveLength(2);
    expect([...read.querySelectorAll('.mx-original .mx-page')].map((e) => e.textContent)).toEqual(['P.1', 'P.2']);
    expect(read.querySelector('.mx-original')!.textContent).toContain('We argue that a missing principle');
    expect(idsOf(read.querySelectorAll('.mx-extra'))).toEqual([I.qa, I.note, I.annotation]);
    // a figure whose page is known stands there by itself, with what was said about it; its picture is on the left
    expect(idsOf(page.querySelectorAll(`#read-${I.foldMethod} .mx-extra`))).toEqual([I.citation, I.interactive]);
    const figure = page.getElementById(`read-${I.figure}`)!;
    expect(figure.querySelector('.mx-original img')!.getAttribute('src')).toBe(`data:image/png;base64,${PNG_B64}`);
    expect(figure.querySelector('.mx-side .mx-take')!.textContent).toBe('在 GPT-2 上相对 PyTorch attention 有明显加速。');
    expect(idsOf(figure.querySelectorAll('.mx-extra'))).toEqual([I.region]);

    const card = page.getElementById(`card-${I.foldClaims}`)!;
    expect(card.querySelector('.mx-original')).toBeNull(); // the original only reads by the pages
    expect(card.querySelector('.mx-take')!.textContent).toContain('FlashAttention 用 tiling');
    expect(idsOf(card.querySelectorAll('.mx-extra'))).toEqual([I.qa, I.note, I.annotation]);
    expect(idsOf(page.querySelectorAll(`#card-${I.foldMethod} .mx-extra`))).toEqual([I.figure, I.region, I.citation, I.interactive]);
  });

  it('marks in the original what is highlighted, noted and asked about; the other views list the highlights', async () => {
    const page = dom(buildOfflineHtml(await sampleData(), opts()));
    const read = page.getElementById(`read-${I.foldClaims}`)!;
    expect([...read.querySelectorAll('.mx-original .mx-en mark')].map((e) => [e.textContent, e.className])).toEqual([
      ['a missing principle', 'mx-hl mx-c-yellow'],
      ['IO-aware', 'mx-asked'],
      ['We propose FlashAttention, an IO-aware exact attention algor', 'mx-hl mx-c-blue'],
    ]);
    const card = page.getElementById(`card-${I.foldClaims}`)!;
    expect([...card.querySelectorAll('.mx-marks > li')].map((e) => [e.textContent, e.className])).toEqual([['P.1a missing principle', 'mx-in-text']]);
    const annotation = card.querySelector(`.mx-extra[data-box-id="${I.annotation}"]`)!;
    expect(annotation.querySelector('.mx-kind')!.textContent).toBe('批注P.2');
    expect(annotation.querySelector('blockquote')!.textContent).toBe('We propose FlashAttention, an IO-aware exact attention algor');
    expect(annotation.querySelector('.mx-md')!.textContent).toContain('KV-Cache');
    expect(card.querySelector(`.mx-extra[data-box-id="${I.qa}"] blockquote`)!.textContent).toBe('IO-aware');
  });

  it('draws a line under words where they are underlined, in the original and in the list of the card', async () => {
    const snap = makeSampleSnapshot();
    const marked = snap.boxes.find((b) => b.id === I.highlight)!;
    if (marked.type === 'highlight') marked.payload.style = 'underline';
    const page = dom(buildOfflineHtml(await sampleData(snap), opts()));
    expect(page.querySelector(`#read-${I.foldClaims} .mx-original .mx-en mark`)!.className).toBe('mx-ul mx-c-yellow');
    expect(page.querySelector(`#card-${I.foldClaims} .mx-marks > li mark`)!.className).toBe('mx-ul mx-c-yellow');
  });

  it('keeps a highlight and a line under the same words, one in the other', async () => {
    const snap = makeSampleSnapshot();
    const marked = snap.boxes.find((b) => b.id === I.highlight)!;
    if (marked.type !== 'highlight') throw new Error('sample');
    snap.boxes.push(createBox({ type: 'highlight', workspaceId: snap.workspace.id, payload: { ...marked.payload, color: 'pink', style: 'underline' } }));
    const page = dom(buildOfflineHtml(await sampleData(snap), opts()));
    const outer = page.querySelector(`#read-${I.foldClaims} .mx-original .mx-en mark`)!;
    expect([outer.className, outer.querySelector('mark')?.className, outer.textContent]).toEqual(['mx-ul mx-c-pink', 'mx-hl mx-c-yellow', 'a missing principle']);
  });

  it('lists marks in what a card says under it, before those of its original', async () => {
    const snap = makeSampleSnapshot();
    const card = snap.boxes.find((b) => b.id === I.foldClaims) as FoldBox;
    const text = card.payload.levels.takeaway.slice(0, 4);
    snap.boxes.push(createBox({ type: 'highlight', workspaceId: snap.workspace.id, id: 'said', payload: { quote: { text, boxId: I.foldClaims, ranges: [{ paragraphIndex: 0, start: 0, end: 4 }], written: true }, color: 'blue' } }));
    const page = dom(buildOfflineHtml(await sampleData(snap), opts()));
    expect([...page.querySelectorAll(`#card-${I.foldClaims} .mx-marks > li`)].map((e) => [e.textContent, e.className])).toEqual([[text, ''], ['P.1a missing principle', 'mx-in-text']]);
    expect([...page.querySelectorAll(`#read-${I.foldClaims} .mx-original mark`)].map((e) => e.textContent)).not.toContain(text);
  });

  it('keeps a highlight whose words are in no card, or that no card is about', async () => {
    const snap = makeSampleSnapshot();
    const highlight = (text: string, sourceId: string) => createBox({ type: 'highlight', workspaceId: snap.workspace.id, payload: { quote: { text, sourceId, page: 2, rects: [] }, color: 'pink' } });
    snap.boxes.push(highlight('words in the figure', I.source), highlight('a file no card is about', 'another'));
    const page = dom(buildOfflineHtml(await sampleData(snap), opts()));
    expect([...page.querySelectorAll(`#card-${I.foldClaims} .mx-marks > li:not(.mx-in-text)`)].map((e) => e.textContent)).toEqual(['P.2words in the figure']);
    expect([...page.querySelectorAll('.mx-by-argument > .mx-parts > .mx-extra')].map((e) => e.textContent)).toEqual(['高亮P.2a file no card is about']);
    expect([...page.querySelectorAll('.mx-by-page > .mx-extra')].map((e) => e.textContent)).toEqual(['高亮P.2a file no card is about']);
  });

  it('says what each block is, and on what was made for a page which page', async () => {
    const page = dom(buildOfflineHtml(await sampleData(), opts({ view: 'nested' })));
    const kind = (id: string) => page.querySelector(`#box-${id} .mx-kind`)!.textContent;
    expect(kind(I.note)).toBe('我的笔记');
    expect(kind(I.annotation)).toBe('批注P.2');
    expect(kind(I.qa)).toBe('追问P.1'); // its words are there
    expect(kind(I.interactive)).toBe('互动演示');
    expect(kind(I.figure)).toBe('Figure 1P.2');
    expect(kind(I.citation)).toBe('引用 [2]');
    expect(page.querySelector(`#box-${I.citation}`)!.textContent).toContain('外部元数据待联网核验');
  });

  it('in 通读 with less text keeps the figures and what the user marked under each sentence, and a sentence opens to its pages', async () => {
    const { doc } = live(buildOfflineHtml(await sampleData(), opts({ level: 'takeaway' })));
    // the picture by the pages, put here when the page opens
    expect(doc.querySelector(`#row-sec-${I.sectionTiling} .mx-row-figs img`)!.getAttribute('src')).toBe(`data:image/png;base64,${PNG_B64}`);
    const lines = [...doc.querySelectorAll(`#row-own-${I.stageClaims} .mx-marks > li`)];
    expect(lines).toHaveLength(5); // the highlight; the question; the note; the words noted, and what is said about them
    expect(lines[0].querySelector('mark')!.className).toBe('mx-hl mx-c-yellow');
    expect(lines[0].textContent).toBe('P.1a missing principle');
    // a deeper section is a line of the contents only in Topic: the framework leads to the sentence it is in
    doc.querySelector<HTMLAnchorElement>(`nav.mx-tree a[href="#sec-${I.pointRecompute}"]`)!.click();
    expect(doc.querySelector('.mx-flash')!.id).toBe(`row-sec-${I.sectionTiling}`);
    doc.getElementById(`row-sec-${I.sectionTiling}`)!.click();
    expect(doc.body.dataset.level).toBe('full');
    expect(doc.querySelector('.mx-flash')!.id).toBe(`read-${I.foldMethod}`);
  });

  it('stays with what the reader is at when the view or the amount of text changes', async () => {
    const { win, doc, key } = live(buildOfflineHtml(await sampleData(), opts()));
    const scrolled: string[] = [];
    win.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.id);
    };
    // the method card is at the top of the window (jsdom lays nothing out: everything else is nowhere)
    const at = (top: number, bottom: number) => () => ({ top, bottom, height: bottom - top, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => null }) as DOMRect;
    doc.getElementById(`read-${I.foldMethod}`)!.getBoundingClientRect = at(-200, 300);
    key('2');
    expect(scrolled).toEqual([`card-${I.foldMethod}`]);
    doc.getElementById(`card-${I.foldMethod}`)!.getBoundingClientRect = at(60, 400);
    doc.querySelector<HTMLButtonElement>('[data-set-level="takeaway"]')!.click();
    expect(scrolled).toEqual([`card-${I.foldMethod}`, `card-${I.foldMethod}`]);
  });

  it('names on both ends what links them, and leads there in the view the reader is in', async () => {
    const { doc } = live(buildOfflineHtml(await sampleData(), opts()));
    const links = (sel: string) => [...doc.querySelectorAll(`${sel} .mx-link`)].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links(`#card-${I.foldClaims}`)).toEqual([
      ['实验数据支撑 ← Figure 1', `#box-${I.figure}`],
      ['引用 → Training deep nets with sublinear memory cost', `#box-${I.citation}`],
    ]);
    expect(links(`#box-${I.figure}`)).toEqual([['实验数据支撑 → IO-aware exact attention', `#card-${I.foldClaims}`]]);
    expect(links(`#box-${I.citation}`)).toEqual([['引用 ← IO-aware exact attention', `#card-${I.foldClaims}`]]);
    expect(links(`#read-${I.foldClaims} .mx-card`)).toEqual([
      ['实验数据支撑 ← Figure 1', `#read-${I.figure}`],
      ['引用 → Training deep nets with sublinear memory cost', `#read-${I.citation}`],
    ]);

    // the framework beside it leads to the first card of a section when the paper reads by its pages
    const go = (href: string) => doc.querySelector<HTMLAnchorElement>(`nav.mx-tree a[href="${href}"]`)!.click();
    go(`#sec-${I.sectionTiling}`);
    expect(doc.querySelector('.mx-flash')!.id).toBe(`read-${I.foldMethod}`);
    go(`#sec-${I.stageMethod}`);
    expect(doc.querySelector('.mx-flash')!.id).toBe(`read-sec-${I.stageMethod}`);
    doc.querySelector<HTMLButtonElement>('[data-set-view="nested"]')!.click();
    go(`#sec-${I.sectionTiling}`);
    expect(doc.querySelector('.mx-flash')!.id).toBe(`sec-${I.sectionTiling}`);
  });

  it('puts the Chinese beside each sentence when 双语对照 is on, and lights a sentence on both sides where it is pointed at', async () => {
    const snap = makeSampleSnapshot();
    snap.workspace.bilingualGlobal = true;
    const fold = snap.boxes.find((b) => b.id === I.foldClaims) as FoldBox;
    fold.payload.paragraphs[1].sentences[0].zhAssist = '我们认为缺少的一条原则是让 attention 算法感知 IO [1]。';
    const { win, doc } = live(buildOfflineHtml(await sampleData(snap), opts()));
    expect(doc.body.dataset.bilingual).toBe('on');
    const pair = [...doc.querySelectorAll(`#read-${I.foldClaims} [data-pair="${I.foldClaims}:1:0"]`)];
    expect(pair.map((s) => s.parentElement!.className)).toEqual(['mx-en', 'mx-zh']);
    expect(pair[1].textContent).toBe('我们认为缺少的一条原则是让 attention 算法感知 IO [1]。');
    expect(doc.querySelector(`#read-${I.foldClaims} [data-paragraph="0"] .mx-zh`)!.textContent).toBe('（未翻译）');
    pair[1].dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true }));
    expect(pair.map((s) => s.classList.contains('mx-sync'))).toEqual([true, true]);
    pair[1].dispatchEvent(new win.MouseEvent('mouseout', { bubbles: true }));
    expect(pair.map((s) => s.classList.contains('mx-sync'))).toEqual([false, false]);
    doc.querySelector<HTMLButtonElement>('[data-toggle="bilingual"]')!.click();
    expect(doc.body.dataset.bilingual).toBe('off');
    expect(doc.querySelector('[data-toggle="bilingual"]')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('notes the first use of a term the reader has not mastered, and the notes can be hidden; a citation names its references', async () => {
    const { doc } = live(buildOfflineHtml(await sampleData(), opts()));
    // as in the app, a few words of it in the text and all of it on the pointer (HBM is mastered); printed the same, as
    // a whole sentence at every first use buries the paper: the glossary at the end has all of it
    const note = '让序列里每个位置按相关度加权汇总所有位置的信息。';
    expect([...doc.querySelectorAll(`#read-${I.foldClaims} .mx-term-note`)].map((e) => [e.textContent, e.getAttribute('title')])).toEqual([['让序列里每个位置按相关度加权汇总…', note]]);
    const printed = dom(buildPrintHtml(await sampleData(), opts()));
    expect([...printed.querySelectorAll(`#read-${I.foldClaims} .mx-term-note`)].map((e) => e.textContent)).toEqual(['让序列里每个位置按相关度加权汇总…']);
    expect(printed.querySelector('.mx-end')!.textContent).toContain(note);
    expect(doc.querySelector(`#read-${I.foldClaims} .mx-cite`)!.getAttribute('title')).toBe('参考文献 1');
    expect(doc.body.dataset.termNotes).toBe('on');
    doc.querySelector<HTMLButtonElement>('[data-toggle="term-notes"]')!.click();
    expect(doc.body.dataset.termNotes).toBe('off');
  });

  it('shows a figure as its picture, else its table, else says where it is in the paper', async () => {
    const html = buildOfflineHtml(await sampleData(), opts({ view: 'nested' }));
    // the boxes have the picture that stands by its page; the page puts it there when it opens
    expect(dom(html).querySelector(`#box-${I.figure} img`)!.getAttribute('src')).toBeNull();
    expect(live(html).doc.querySelector(`#box-${I.figure} img`)!.getAttribute('src')).toBe(`data:image/png;base64,${PNG_B64}`);

    const snap = makeSampleSnapshot();
    const figure = snap.boxes.find((b) => b.id === I.figure)!;
    if (figure.type !== 'figure_table') throw new Error('the sample has no figure');
    figure.payload.figureId = null; // no picture of it was kept
    const without = dom(buildOfflineHtml(await sampleData(snap), opts({ view: 'nested' })));
    expect(without.querySelector(`#box-${I.figure} img`)).toBeNull();
    expect(without.querySelector(`#box-${I.figure} .mx-missing`)!.textContent).toBe('没有提取到图片，见原文第 2 页。');
    figure.payload.structuredData = { columns: ['Model', 'Speedup'], rows: [['GPT-2', '3×']] };
    const table = dom(buildOfflineHtml(await sampleData(snap), opts({ view: 'nested' })));
    expect([...table.querySelectorAll(`#box-${I.figure} td`)].map((e) => e.textContent)).toEqual(['GPT-2', '3×']);
    expect(table.querySelector(`#box-${I.figure} .mx-missing`)).toBeNull();
  });

  it('keeps an interactive figure in its sandbox', async () => {
    const html = buildOfflineHtml(await sampleData(), opts());
    expect(html).toContain('<iframe sandbox="allow-scripts" srcdoc="');
    expect(html).not.toContain('allow-same-origin');
    expect(html).toContain('&lt;input type=&quot;range&quot;');
  });

  it('has the dictionary of the paper and what to read next in drawers that Escape closes', async () => {
    const { doc, key } = live(buildOfflineHtml(await sampleData(), opts()));
    expect([...doc.querySelectorAll('[data-dict-tab]')].map((b) => b.getAttribute('data-dict-tab'))).toEqual(['language_vocab', 'domain_term', 'math_symbol']);
    const dict = doc.getElementById('mx-dict')!;
    expect(dict.textContent).toContain('intractable');
    expect(dict.textContent).toContain('序列长度');
    expect(dict.querySelector(`a[href="#card-${I.foldClaims}"]`)!.textContent).toBe('首次出现 · P.1');
    const next = doc.getElementById('mx-readnext')!;
    for (const t of ['Training deep nets with sublinear memory cost', 'Online softmax', '外部元数据待联网核验']) expect(next.textContent).toContain(t);
    expect(doc.querySelector('[data-open-drawer="mx-readnext"]')!.textContent).toBe('待读引用论文 1 | 待深挖概念 0');
    doc.querySelector<HTMLButtonElement>('[data-open-drawer="mx-dict"]')!.click();
    expect(dict.getAttribute('data-open')).toBe('true');
    key('Escape');
    expect(dict.getAttribute('data-open')).toBe('false');
  });

  it('search dims the cards and blocks without the words, also words that only their original has', async () => {
    const { win, doc } = live(buildOfflineHtml(await sampleData(), opts({ view: 'nested' })));
    const input = doc.getElementById('mx-search') as HTMLInputElement;
    const search = (q: string) => {
      input.value = q;
      input.dispatchEvent(new win.Event('input', { bubbles: true }));
    };
    search('recompute');
    expect(idsOf(doc.querySelectorAll('.mx-by-argument .mx-part:not(.mx-miss)'))).toEqual([I.foldMethod]);
    search('');
    expect(doc.querySelectorAll('.mx-miss')).toHaveLength(0);
  });

  it('lets no text close a script, and no path on this computer or model setting out', async () => {
    const snap = makeSampleSnapshot();
    const attack = '</script><script>window.pwned=1</script>';
    const note = snap.boxes.find((b) => b.id === I.note);
    if (note?.type === 'note') note.payload.markdownContent = `看这段代码 ${attack} 结束，见 /Users/someone/Documents/paper.pdf`;
    const fold = snap.boxes.find((b) => b.id === I.foldClaims) as FoldBox;
    fold.payload.title = `IO ${attack}`;
    fold.payload.paragraphs[0].text += ' Stored at /Users/someone/Documents/papers/flash.pdf .';
    snap.treeNodes[1].title = attack;
    snap.sources[0].storagePath = '/Users/someone/Documents/MaxResearch/data/sources/ws_sample/src.pdf';
    (snap as unknown as Record<string, unknown>).modelSettings = { providers: { anthropic: { apiKey: 'sk-ant-secret-1234' } } };

    const html = buildOfflineHtml(await sampleData(snap), opts());
    expect(html).not.toContain('<script>window.pwned');
    expect(count(html, /<script\b/gi)).toBe(1);
    expect(count(html, /<\/script>/gi)).toBe(1);
    expect(dom(html).getElementById(`card-${I.foldClaims}`)!.querySelector('.mx-title')!.textContent).toContain(attack);
    expect(html).not.toContain('/Users/');
    expect(html).not.toContain('storagePath');
    expect(html).not.toMatch(/sk-ant-secret|apiKey|modelSettings/);
  });

  it('can hold only some of the cards', async () => {
    const page = dom(buildOfflineHtml(await sampleData(), opts({ cardIds: [I.foldMethod] })));
    expect([...page.querySelectorAll('[id^="card-"]')].map((e) => e.id)).toEqual([`card-${I.foldMethod}`]);
    expect(idsOf(page.querySelectorAll('.mx-by-argument .mx-extra'))).toEqual([I.figure, I.region, I.citation, I.interactive]);
    expect(page.querySelectorAll('.mx-link')).toHaveLength(0); // the other ends are not in the file
    expect(page.querySelector('main')!.textContent).not.toContain('IO-aware exact attention');
  });

  it('leaves out the kinds a filter hides, from the cards it keeps too', async () => {
    const page = dom(buildOfflineHtml(await sampleData(), opts({ cardIds: [I.foldMethod], hidden: ['figure', 'citation'] })));
    expect(idsOf(page.querySelectorAll('.mx-by-argument .mx-extra'))).toEqual([I.region, I.interactive]);
  });

  it('says so when there is nothing in it', async () => {
    const empty: WorkspaceSnapshot = { ...makeSampleSnapshot(), treeNodes: [], boxes: [], edges: [] }; // the file, and nothing made from it
    expect(dom(buildOfflineHtml(await sampleData(empty), opts())).querySelector('main')!.textContent).toContain('没有内容');
  });
});

describe('the PDF', () => {
  it('prints 通读 on A4: the cover, the paper by its pages, its glossary and what to read next; no script, no frame', async () => {
    const html = buildPrintHtml(await sampleData(), opts());
    expect(html).toMatch(/@page\s*\{\s*size:\s*A4;/);
    expect(html).not.toMatch(/<script\b|<iframe\b/i);
    expect(html).not.toContain('/Users/');
    expect(remoteAssetRefs(html)).toEqual([]);
    expect(html).toContain(`data:image/png;base64,${PNG_B64}`);
    const page = dom(html);
    expect([page.body.dataset.view, page.body.dataset.level]).toEqual(['read', 'full']);
    expect(page.querySelector('.mx-cover h1')!.textContent).toBe(SAMPLE_PAPER_META.title);
    expect(page.querySelector('.mx-cover .mx-meta')!.textContent).toBe('Tri Dao, Daniel Y. Fu, Stefano Ermon, Atri Rudra, Christopher Ré · NeurIPS · 2022');
    expect(page.querySelector('nav, .mx-bar, .mx-top, .mx-drawer')).toBeNull();
    expect(page.querySelector('.mx-by-page')).not.toBeNull();
    expect(page.querySelector('.mx-by-argument')).toBeNull(); // only what is printed is in it
    for (const t of ['专业术语速查', '语言生词速查', '数学符号表', '读后拓展清单']) expect(page.body.textContent).toContain(t);
  });

  it('prints the boxes and the tree by the argument on a wide page, and 通读 with less text folded on A4', async () => {
    const data = await sampleData();
    const nested = buildPrintHtml(data, opts({ view: 'nested', level: 'topic' }));
    expect(nested).toMatch(/@page\s*\{\s*size:\s*A3 landscape;/);
    const page = dom(nested);
    expect([page.body.dataset.view, page.body.dataset.level]).toEqual(['nested', 'topic']);
    expect([page.querySelector('.mx-by-page'), page.querySelector('.mx-by-argument')!.tagName]).toEqual([null, 'DIV']);
    const read = dom(buildPrintHtml(data, opts({ level: 'takeaway' })));
    expect([read.querySelector('.mx-by-page'), read.querySelector('.mx-by-argument'), read.querySelector('.mx-by-rows')!.tagName]).toEqual([null, null, 'DIV']);
    expect(buildPrintHtml(data, opts({ level: 'takeaway' }))).toMatch(/@page\s*\{\s*size:\s*A4;/);
  });

  it('makes a tree too deep for the paper smaller, so that it fits across', async () => {
    const zoomOf = (html: string) => Number(/\.mx-by-argument\{zoom:([\d.]+)\}/.exec(html)?.[1]);
    const data = await sampleData();
    expect(zoomOf(buildPrintHtml(data, opts({ view: 'tree', level: 'topic' })))).toBe(1);
    const snap = makeSampleSnapshot();
    let parent: string = I.pointRecompute;
    for (let i = 0; i < 5; i++) {
      const node: ArgumentTreeNode = { id: `tn_deep_${i}`, workspaceId: SAMPLE_WS_ID, parentId: parent, stage: null, title: `第 ${i} 层`, order: 0 };
      snap.treeNodes.push(node);
      parent = node.id;
    }
    expect(zoomOf(buildPrintHtml(await sampleData(snap), opts({ view: 'tree', level: 'topic' })))).toBeCloseTo(1490 / (9 * 300), 3);
  });

  it('prints with fonts the browser can embed as fonts, so words can be found and copied in a PDF reader', async () => {
    const data = await sampleData();
    for (const view of ['read', 'nested', 'tree'] as const) {
      const html = buildPrintHtml(data, opts({ view }));
      const printCss = html.slice(html.lastIndexOf('<style>'), html.indexOf('</head>'));
      // the system UI fonts (San Francisco, PingFang) reach a PDF as outlines only: text in them is cut into pieces
      const family = /--sk-font-family:([^;}]+)/.exec(printCss)?.[1] ?? '';
      expect(family).toMatch(/^\s*"Helvetica Neue"/);
      expect(family).toContain('"Heiti SC"');
      expect(family).not.toMatch(/-apple-system|BlinkMacSystemFont|SF Pro|PingFang/);
      const mono = /--sk-font-mono:([^;}]+)/.exec(printCss)?.[1] ?? '';
      expect(mono).toMatch(/^\s*Menlo/);
      expect(mono).not.toMatch(/ui-monospace|SF Mono/);
      // Heiti has two weights: Light is its normal text weight, Medium its bold
      expect(printCss).toMatch(/@font-face\{[^}]*local\("STHeitiSC-Light"\)[^}]*font-weight:\s*100 499/);
      expect(printCss).toMatch(/@font-face\{[^}]*local\("STHeitiSC-Medium"\)[^}]*font-weight:\s*500 900/);
    }
    // the page read on screen keeps the app's own fonts
    expect(buildOfflineHtml(data, opts())).not.toContain('STHeitiSC-Light');
  });

  it('keeps a short block on one page and lets a long one run on to the next, breaking only between its parts', async () => {
    const snapshot = makeSampleSnapshot();
    const qa = snapshot.boxes.find((b) => b.id === I.qa);
    if (qa?.type !== 'qa') throw new Error('the sample has no question');
    const answer = Array.from({ length: 30 }, (_, i) => `${i + 1}. 这一条回答有意写得比较长，用来把这个追问撑到超过半页纸的高度，好检查分页规则。`).join('\n');
    qa.payload.messages.push({ id: 'msg_long', role: 'assistant', content: answer, createdAt: '2026-12-18T00:00:00.000Z' });

    const html = buildPrintHtml(await sampleData(snapshot), opts());
    const page = dom(html);
    const classesOf = (id: string) => page.querySelector(`[data-box-id="${id}"]`)!.className.split(' ');
    expect(classesOf(I.qa)).toContain('mx-flow');
    expect(classesOf(I.note)).not.toContain('mx-flow');
    expect(page.querySelector(`#read-${I.foldClaims} .mx-card`)!.className.split(' ')).not.toContain('mx-flow');
    expect(page.querySelector(`#read-${I.figure}`)!.className.split(' ')).not.toContain('mx-flow');

    const css = html.slice(0, html.indexOf('<body'));
    // a block that would not fit on what is left of a page moves to the next one, unless it is a long one
    expect(css).toMatch(/\.mx-card,\.mx-extra\{break-inside: avoid;/);
    expect(css).toMatch(/\.mx-flow\{break-inside: auto;/);
    // inside a long one a list item, a table row, a formula or a figure is never cut in two, and a title is not left behind
    expect(css).toMatch(/\.mx-flow :is\(li,tr,blockquote,p\)\{break-inside: avoid;/);
    expect(css).toMatch(/\.katex-display,[^{]*img[^{]*\{break-inside: avoid;/);
    expect(css).toMatch(/:is\(\.mx-kind,\.mx-name,\.mx-chapter,\.mx-title\)\{break-after: avoid;/);
  });
});

describe('generatePdf', () => {
  it('falls back to the print HTML without a browser', async () => {
    const r = await generatePdf('<!doctype html><p>x</p>', { browserPath: null });
    expect(r.pdfBuffer).toBeUndefined();
    expect(r.printHtmlFallback).toContain('<p>x</p>');
  });
});

describe('export routes', () => {
  const post = async (path: string, payload: object) => {
    const app = buildServer({ storage: await seededStorage() });
    const res = await app.inject({ method: 'POST', url: `/api/workspaces/${path}`, payload });
    await app.close();
    return res;
  };

  it('the web page is a download named after the paper', async () => {
    const res = await post(`${SAMPLE_WS_ID}/export/html`, { view: 'tree', level: 'topic' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(String(res.headers['content-disposition'])).toMatch(/^attachment; filename="maxresearch-export\.html"; filename\*=UTF-8''/);
    expect(res.body).toMatch(/<body data-view="tree" data-level="topic"/);
  });

  it('refuses a view there is not, and a paper there is not', async () => {
    expect((await post(`${SAMPLE_WS_ID}/export/html`, { view: 'canvas', level: 'full' })).statusCode).toBe(400);
    expect((await post('ws_missing/export/html', { view: 'read', level: 'full' })).statusCode).toBe(404);
  });

  it('the PDF route gives the print page when no browser is available', async () => {
    const prev = process.env.CHROME_PATH;
    process.env.CHROME_PATH = 'none';
    try {
      const res = await post(`${SAMPLE_WS_ID}/export/pdf`, { view: 'read', level: 'full' });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { printHtmlFallback: string }).printHtmlFallback).toMatch(/size:\s*A4/);
    } finally {
      if (prev === undefined) delete process.env.CHROME_PATH;
      else process.env.CHROME_PATH = prev;
    }
  });
});
