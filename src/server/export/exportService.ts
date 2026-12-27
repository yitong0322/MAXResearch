// The paper as one offline .html and as a PDF, the way one of its three views shows it (render.ts, style.ts).
//
// Safety rules every export follows:
// - Zero network: SmartKit tokens and KaTeX CSS (fonts as base64 woff2) are inlined, formulas are rendered here, the
//   pictures of figures are inside it as data: URIs (the app's own addresses of them are dropped).
// - The page's one script is fixed text (runtime.ts): nothing of the paper or of the user is put into a script.
// - Only known fields are read (sources are never rendered; storagePath / imagePath are only used to read pictures),
//   and every string is scrubbed of local absolute paths. Model settings are never read.
// - An interactive figure keeps `<iframe sandbox="allow-scripts" srcdoc=…>`, never allow-same-origin.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { StorageAdapter } from '../../shared/adapters';
import type { ExportRequest } from '../../shared/api';
import { markedIn } from '../../shared/cardText';
import { cardsOf, filterOutline, keepCards, outlineOf, shownBoxes } from '../../shared/outline';
import { DICTIONARY_KINDS, type PaperDictionaryItem, type ReadNextItem, type WorkspaceSnapshot } from '../../shared/types';
import { LEVEL_LABELS, VIEW_LABELS } from '../../web/components/paper/words';
import { linksOf, tagsOf } from '../../web/views/links';
import { katexInlineCss, smartKitTokensCss } from './assets';
import { unifyRadicalText } from './pdfText';
import {
  argumentHtml,
  byPageHtml,
  contextOf,
  DICT_TAB_LABELS,
  dictionaryListHtml,
  esc,
  pendingOf,
  readNextHtml,
  rowsHtml,
  termLookup,
  treeLevels,
  treeNavHtml,
  type ExportModel,
} from './render';
import { OFFLINE_RUNTIME } from './runtime';
import { pageCss, paperCss, printCss } from './style';

/** Reads a stored file as base64; null when it is not there. */
export type AssetReader = (path: string) => Promise<string | null>;

export interface ExportData {
  snapshot: WorkspaceSnapshot;
  dictionary: PaperDictionaryItem[];
  readNext: ReadNextItem[];
  /** Figure box id → its picture as a data: URI. */
  figureImages: Map<string, string>;
  /** Folders of this computer to scrub besides the home folder: the app's data folder. */
  localPathPrefixes?: string[];
}

// --- scrubbing ------------------------------------------------------------------------------------------------------------

const PATH_PLACEHOLDER = '[本机路径已移除]';
const LOCAL_PATH_RE =
  /(?:file:\/\/[^\s"'<>()`]*|\/(?:Users|home|private\/var|private\/tmp|var\/folders|Volumes|tmp)\/[^\s"'<>()`]*|[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\s"'<>()`]*)/g;
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function scrubLocalPaths(text: string, prefixes: string[] = []): string {
  let out = text.replace(LOCAL_PATH_RE, PATH_PLACEHOLDER);
  for (const p of prefixes) {
    if (p && p.length > 1) out = out.replace(new RegExp(`${escapeRegExp(p)}[^\\s"'<>()\`]*`, 'g'), PATH_PLACEHOLDER);
  }
  return out;
}

function scrubDeep<T>(value: T, prefixes: string[]): T {
  if (typeof value === 'string') return scrubLocalPaths(value, prefixes) as T;
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, prefixes)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubDeep(v, prefixes);
    return out as T;
  }
  return value;
}

// --- what goes into it ----------------------------------------------------------------------------------------------------

const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };

function toDataUri(path: string, b64: string): string {
  if (b64.startsWith('data:image/')) return b64;
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? 'png';
  return `data:${IMAGE_MIME[ext] ?? 'image/png'};base64,${b64.replace(/\s+/g, '')}`;
}

/**
 * Snapshot, the paper dictionary, the read-next list and the pictures of the figures of one workspace; null when it does
 * not exist. A picture is found through the parsed paper (ParsedFigure.imagePath) and read with `readAsset`.
 */
export async function collectExportData(storage: StorageAdapter, workspaceId: string, readAsset: AssetReader): Promise<ExportData | null> {
  const snapshot = await storage.getWorkspaceSnapshot(workspaceId);
  if (!snapshot) return null;
  const [dictionary, readNext] = await Promise.all([storage.listDictionary({ workspaceId }), storage.listReadNext(workspaceId)]);
  const figureImages = new Map<string, string>();
  const parsedCache = new Map<string, Awaited<ReturnType<StorageAdapter['getParsedPaper']>>>();
  for (const b of snapshot.boxes) {
    if (b.type !== 'figure_table' || !b.payload.sourceId || !b.payload.figureId) continue;
    const sid = b.payload.sourceId;
    if (!parsedCache.has(sid)) parsedCache.set(sid, await storage.getParsedPaper(sid).catch(() => null));
    const fig = parsedCache.get(sid)?.figures.find((f) => f.id === b.payload.figureId);
    if (!fig?.imagePath) continue;
    const b64 = await readAsset(fig.imagePath).catch(() => null);
    if (b64) figureImages.set(b.id, toDataUri(fig.imagePath, b64));
  }
  return { snapshot, dictionary, readNext, figureImages };
}

/** The paper as its views see it, every string scrubbed; with `cardIds`, only those cards and what is theirs, and with
 * `hidden` without the kinds of marks a filter hides. */
function buildModel(data: ExportData, { cardIds, hidden = [] }: ExportRequest): ExportModel {
  const prefixes = [...(data.localPathPrefixes ?? []), homedir()].filter((p) => p && p !== '/');
  const { workspace, boxes, treeNodes, edges, sources } = data.snapshot;
  const clean = scrubDeep(
    {
      workspace: { id: workspace.id, title: workspace.title },
      // the app's address of a picture; the picture itself is in `images`
      boxes: boxes.map((b) => (b.type === 'figure_table' ? { ...b, payload: { ...b.payload, imageUrl: null } } : b)),
      treeNodes,
      edges,
      sources,
    },
    prefixes,
  );
  const keep = cardIds ? new Set(cardIds) : null;
  const whole = outlineOf(clean);
  const outline = filterOutline(keep ? keepCards(whole, (c) => keep.has(c.box.id)) : whole, hidden);
  const kept = new Set(cardsOf(outline).flatMap((c) => c.extras.map((e) => e.id)).concat(outline.loose.extras.map((e) => e.id)));
  const paper = workspace.paper;
  const byline = paper ? [paper.authors.slice(0, 6).join(', '), paper.venue, paper.year].filter(Boolean).map(String).join(' · ') : '';
  const dictionary = scrubDeep(data.dictionary, prefixes);
  return {
    title: scrubLocalPaths(paper?.title || workspace.title || 'MAXResearch 精读', prefixes),
    byline: scrubLocalPaths(byline, prefixes),
    workspaceId: workspace.id,
    outline,
    marked: markedIn(shownBoxes(clean.boxes, hidden)),
    // every link has a name on both of its ends, wherever they stand
    links: tagsOf(linksOf(outline, clean.edges, 'nested').map((l) => ({ ...l, far: true }))),
    terms: termLookup(dictionary),
    dictionary,
    readNext: scrubDeep(data.readNext, prefixes),
    images: new Map([...data.figureImages].filter(([id]) => kept.has(id))),
  };
}

function headHtml(title: string, css: string[]): string {
  return (
    `<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />` +
    `<meta name="generator" content="MAXResearch" /><title>${esc(title)}</title>` +
    [smartKitTokensCss(), katexInlineCss(), ...css].map((c) => `<style>${c}</style>`).join('') +
    `</head>`
  );
}

const bodyAttrs = ({ view, level }: ExportRequest, bilingual: boolean) =>
  `data-view="${view}" data-level="${level}" data-bilingual="${bilingual ? 'on' : 'off'}"`;

// --- the offline page -----------------------------------------------------------------------------------------------------

const VIEW_KEYS = ['read', 'nested', 'tree'] as const;
const LEVEL_KEYS = ['full', 'takeaway', 'topic'] as const;

/**
 * One self-contained .html read without network: the paper in the three views and with the three amounts of text,
 * switched with the bar at the bottom or 1–3 and [ ]; the framework beside it; 双语对照 and 术语微注; the dictionary of
 * the paper and what to read next in drawers; search.
 */
export function buildOfflineHtml(data: ExportData, options: ExportRequest): string {
  const model = buildModel(data, options);
  const bilingual = data.snapshot.workspace.bilingualGlobal;
  const { readNext, dictionary } = model;
  const page = contextOf(model, 'live', 'page');
  const views = VIEW_KEYS.map(
    (v, i) => `<button type="button" data-set-view="${v}" aria-pressed="${v === options.view}" title="按 ${i + 1}">${VIEW_LABELS[v]}</button>`,
  ).join('');
  const levels = LEVEL_KEYS.map(
    (l) => `<button type="button" data-set-level="${l}" aria-pressed="${l === options.level}" title="按 ] 多一些文字，按 [ 少一些">${LEVEL_LABELS[l]}</button>`,
  ).join('');
  const tabs = DICTIONARY_KINDS.map(
    (k) => `<button type="button" data-dict-tab="${k}" aria-pressed="${k === 'domain_term'}">${DICT_TAB_LABELS[k]} ${dictionary.filter((d) => d.entry.kind === k).length}</button>`,
  ).join('');
  const panels = DICTIONARY_KINDS.map((k) => `<div class="mx-dict-panel" data-panel="${k}">${dictionaryListHtml(page, k)}</div>`).join('');
  const close = '<button type="button" class="mx-close" data-close-drawer aria-label="关闭">✕</button>';
  return (
    `<!doctype html>\n<html lang="zh-CN">` +
    headHtml(model.title, [paperCss, pageCss]) +
    `<body ${bodyAttrs(options, bilingual)} data-term-notes="on">` +
    `<header class="mx-top"><h1 title="${esc(model.title)}">${esc(model.title)}</h1>` +
    `<button type="button" class="mx-btn" data-toggle="bilingual" aria-pressed="${bilingual}">双语对照</button>` +
    `<button type="button" class="mx-btn" data-toggle="term-notes" aria-pressed="true">术语微注</button>` +
    `<button type="button" class="mx-btn" data-open-drawer="mx-dict" aria-pressed="false">本篇词典</button>` +
    `<button type="button" class="mx-btn" data-open-drawer="mx-readnext" aria-pressed="false">待读引用论文 ${pendingOf(readNext, 'paper')} | 待深挖概念 ${pendingOf(readNext, 'concept')}</button>` +
    `<input id="mx-search" type="search" placeholder="搜索卡片和原文" aria-label="搜索卡片和原文" /></header>` +
    `<div class="mx-page-area"><div class="mx-scroll"><main class="mx-paper">` +
    // the pictures and interactive figures are in it once, by the pages; the other views show the same ones
    byPageHtml(page) +
    rowsHtml(contextOf(model, 'live', 'rows', true)) +
    argumentHtml(contextOf(model, 'live', 'argument', true)) +
    `<p class="mx-foot">由 MAXResearch 导出于 ${new Date().toISOString().slice(0, 10)}，断网也能打开。</p></main></div>` +
    `${treeNavHtml(model)}</div>` +
    `<div class="mx-bar" role="toolbar" aria-label="视图">${views}<i></i>${levels}</div>` +
    `<aside class="mx-drawer" id="mx-dict" data-open="false" data-tab="domain_term" aria-label="本篇词典"><div class="mx-drawer-head"><h2>本篇词典</h2>${close}</div>` +
    `<div class="mx-tabs" role="group" aria-label="词典分栏">${tabs}</div><div class="mx-drawer-body">${panels}</div></aside>` +
    `<aside class="mx-drawer" id="mx-readnext" data-open="false" aria-label="读后拓展清单"><div class="mx-drawer-head"><h2>读后拓展清单</h2>${close}</div>` +
    `<div class="mx-drawer-body">${readNextHtml(readNext)}</div></aside>` +
    `<script>${OFFLINE_RUNTIME}</script>` +
    `</body></html>\n`
  );
}

// --- the PDF ----------------------------------------------------------------------------------------------------------------

/** How wide a page of the PDF of the boxes and the tree is, in CSS pixels (A3 across, less its margins). */
const PAPER_WIDTH = 1490;
/** How much wider each level of sections makes the tree. */
const TREE_LEVEL = 300;

/**
 * A document without a script to print: the cover, the paper in the view and with the text it was exported with (通读 on
 * A4, the boxes and the tree across A3), then the glossary of the paper and what to read next. A card, a formula and a
 * figure are never cut by a page; a long block runs on.
 */
export function buildPrintHtml(data: ExportData, options: ExportRequest): string {
  const model = buildModel(data, options);
  const { view, level } = options;
  const order = view !== 'read' ? 'argument' : level === 'full' ? 'page' : 'rows';
  const ctx = contextOf(model, 'print', order);
  const paper = order === 'page' ? byPageHtml(ctx) : order === 'rows' ? rowsHtml(ctx) : argumentHtml(ctx);
  const zoom = view === 'tree' ? Math.min(1, PAPER_WIDTH / (treeLevels(model.outline) * TREE_LEVEL)) : 1;
  const list = (kind: (typeof DICTIONARY_KINDS)[number], title: string) => `<section><h2>${title}</h2>${dictionaryListHtml(ctx, kind)}</section>`;
  return (
    `<!doctype html>\n<html lang="zh-CN" data-theme="light">` +
    headHtml(model.title, [paperCss, printCss(view, zoom)]) +
    `<body ${bodyAttrs(options, data.snapshot.workspace.bilingualGlobal)}><main class="mx-paper">` +
    `<header class="mx-cover"><h1>${esc(model.title)}</h1>${model.byline ? `<p class="mx-meta">${esc(model.byline)}</p>` : ''}` +
    `<p class="mx-quiet">${VIEW_LABELS[view]} · ${LEVEL_LABELS[level]} · MAXResearch 精读笔记</p></header>` +
    paper +
    `<div class="mx-end">${list('domain_term', '专业术语速查')}${list('language_vocab', '语言生词速查')}${list('math_symbol', '数学符号表')}` +
    `<section><h2>读后拓展清单</h2>${readNextHtml(model.readNext)}</section></div>` +
    `</main></body></html>\n`
  );
}

// --- headless Chromium ------------------------------------------------------------------------------------------------------

const MAC_BROWSERS = [
  'Google Chrome.app/Contents/MacOS/Google Chrome',
  'Chromium.app/Contents/MacOS/Chromium',
  'Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  'Brave Browser.app/Contents/MacOS/Brave Browser',
  'Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
];
const LINUX_BROWSERS = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
const WIN_BROWSERS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

/** CHROME_PATH (set to "none" to disable), else the usual Chrome / Chromium / Edge install paths. */
export function findLocalChromium(): string | null {
  const env = process.env.CHROME_PATH;
  if (env !== undefined) {
    if (env.trim() === '' || env.trim().toLowerCase() === 'none') return null;
    if (existsSync(env)) return env;
  }
  const candidates =
    process.platform === 'darwin'
      ? [...MAC_BROWSERS.map((p) => `/Applications/${p}`), ...MAC_BROWSERS.map((p) => join(homedir(), 'Applications', p))]
      : process.platform === 'win32'
        ? [...WIN_BROWSERS, join(homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe')]
        : LINUX_BROWSERS;
  return candidates.find((p) => existsSync(p)) ?? null;
}

const run = (file: string, args: string[], timeout: number) =>
  new Promise<void>((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err) => (err ? reject(err) : resolve()));
  });

export interface PdfGenerateOptions {
  /** Browser executable; null forces the print fallback; undefined auto-detects. */
  browserPath?: string | null;
  timeoutMs?: number;
}

/** Print `html` to a vector PDF with a local headless Chromium; without one (or on failure) return the HTML. */
export async function generatePdf(html: string, opts: PdfGenerateOptions = {}): Promise<{ pdfBuffer?: Buffer; printHtmlFallback?: string }> {
  const browser = opts.browserPath === undefined ? findLocalChromium() : opts.browserPath;
  if (!browser) return { printHtmlFallback: html };
  const dir = await mkdtemp(join(tmpdir(), 'maxresearch-pdf-'));
  try {
    const input = join(dir, 'paper.html');
    const output = join(dir, 'paper.pdf');
    await writeFile(input, html, 'utf8');
    await run(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-sync',
        '--hide-scrollbars',
        '--mute-audio',
        `--user-data-dir=${join(dir, 'profile')}`,
        '--no-pdf-header-footer',
        '--print-to-pdf-no-header',
        `--print-to-pdf=${output}`,
        '--virtual-time-budget=10000',
        pathToFileURL(input).href,
      ],
      opts.timeoutMs ?? 90_000,
    );
    const pdf = await readFile(output);
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('Browser did not write a PDF');
    return { pdfBuffer: unifyRadicalText(pdf, html) };
  } catch {
    return { printHtmlFallback: html };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
