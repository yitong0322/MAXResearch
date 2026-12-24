// How the exported paper looks. The page holds it in three orders (render.ts): by its pages for 通读 Full, in rows for 通读
// with less text, by its argument for 嵌套框 and 树状图. <body> names the view and how much text (data-view, data-level), and
// the orders it does not need are hidden. Colours, type sizes, corners and motion are the app's tokens.
import { COLOR_FAMILIES, type PaperView, type RelationType } from '../../shared/types';
import { LINK_STYLES } from '../../web/views/links';

const families = COLOR_FAMILIES.map(
  (f) => `.mx-c-${f}{--c:var(--sk-${f}-solid);--c-mid:var(--sk-${f}-mid);--c-on:var(--sk-${f}-on);--c-text:var(--sk-${f}-text);--c-surface:var(--sk-${f}-surface)}`,
).join('\n');
const links = (Object.keys(LINK_STYLES) as RelationType[]).map((k) => `.mx-l-${k}{--l:${LINK_STYLES[k].color};--l-text:${LINK_STYLES[k].text}}`).join('\n');

const PIECES = `
*{box-sizing:border-box}
html{scroll-padding-top:84px}
body{margin:0;background:var(--sk-page);color:var(--sk-ink);font-family:var(--sk-font-family);font-size:var(--sk-font-caption);line-height:var(--sk-line-body);-webkit-font-smoothing:antialiased}
p,ul,ol,blockquote,h1,h2,h3,h4,h5,h6{margin:0;padding:0}
a{color:var(--sk-primary)}
${families}
${links}
.mx-paper{padding:28px 32px 120px}
.mx-empty,.mx-none,.mx-pages,.mx-page,.mx-tag,.mx-meta,.mx-quiet{color:var(--sk-ink2)}
.mx-root,.mx-name,.mx-title,.mx-row-name{font-size:var(--sk-font-body);font-weight:var(--sk-weight-tag)}
.mx-pages{margin-left:8px;font-size:var(--sk-font-mini);font-weight:var(--sk-weight-body);white-space:nowrap}
.mx-page{margin-right:6px;font-size:var(--sk-font-mini);font-weight:var(--sk-weight-body)}
.mx-kind .mx-page{margin:0 0 0 8px}
.mx-chapter{display:flex;align-items:center;gap:10px;font-size:var(--sk-font-number);font-weight:var(--sk-weight-tag);color:var(--sk-ink)}
.mx-chapter::before{content:"";flex:none;width:10px;height:10px;border-radius:50%;background:var(--c)}
.mx-card{display:grid;gap:8px;padding:12px 14px;border:1px solid var(--sk-border);border-radius:var(--sk-radius-input);background:var(--sk-card);box-shadow:var(--sk-shadow-card)}
.mx-chapter-tag{font-size:var(--sk-font-mini);font-weight:var(--sk-weight-tag);color:var(--c-text)}
.mx-key,.mx-marks{display:grid;gap:4px;padding-left:16px}
.mx-marks{padding:8px 0 0;border-top:1px solid var(--sk-border);list-style:none}
.mx-hl{padding:0 1px;border-radius:4px;background:var(--c-mid);color:var(--c-on)}
.mx-ul{background:none;color:inherit;text-decoration:underline solid 2px var(--c-text);text-underline-offset:3px}
.mx-asked{background:none;color:inherit;text-decoration:underline dotted 2px var(--sk-pink-solid);text-underline-offset:3px}
.mx-links{display:flex;flex-wrap:wrap;gap:6px}
.mx-link{max-width:100%;overflow:hidden;padding:2px 9px;border:1px solid color-mix(in srgb,var(--l) 40%,transparent);border-radius:var(--sk-radius-pill);color:var(--l-text);font-size:var(--sk-font-mini);text-decoration:none;text-overflow:ellipsis;white-space:nowrap}
.mx-link b{font-weight:var(--sk-weight-tag)}
.mx-extra{display:grid;gap:6px;margin:10px 0 0 20px;padding:10px 14px;border:1px solid var(--sk-border);border-radius:var(--sk-radius-input);background:var(--sk-card)}
.mx-tint{background:var(--c-surface)}
.mx-kind{font-size:var(--sk-font-tag);font-weight:var(--sk-weight-tag);color:var(--c-text,var(--sk-ink2))}
.mx-ask,.mx-cited{font-weight:var(--sk-weight-tag)}
.mx-extra blockquote,.mx-dict-entry blockquote{padding-left:10px;border-left:2px solid var(--c,var(--sk-border));color:var(--sk-ink2)}
.mx-pic{display:block;width:100%;height:auto;max-height:240px;object-fit:contain;border-radius:var(--sk-radius-list-icon)}
.mx-caption{color:var(--sk-ink2)}
.mx-missing{padding:16px;border:1px dashed var(--sk-border);border-radius:var(--sk-radius-input);color:var(--sk-ink2);text-align:center}
.mx-table-wrap{overflow-x:auto}
.mx-table{border-collapse:collapse;font-size:var(--sk-font-mini)}
.mx-table th,.mx-table td{padding:3px 8px;border:1px solid var(--sk-border);text-align:left}
.mx-table th{background:var(--sk-fill)}
.mx-md>*+*{margin-top:6px}
.mx-md ul,.mx-md ol{padding-left:18px}
.mx-md img{display:block;max-width:100%}
.mx-md pre{overflow:auto;padding:8px 10px;border-radius:var(--sk-radius-list-icon);background:var(--sk-fill)}
.mx-md code,.mx-md pre{font-family:var(--sk-font-mono)}
.mx-tag{margin-right:8px;font-size:var(--sk-font-mini)}
.mx-badges{display:flex;flex-wrap:wrap;gap:6px}
.mx-badge{padding:1px 8px;border-radius:var(--sk-radius-pill);font-size:var(--sk-font-mini)}
.mx-badge-ok{background:var(--sk-green-surface);color:var(--sk-green-text)}
.mx-badge-warn{background:var(--sk-orange-surface);color:var(--sk-orange-text)}
.mx-badge-bad{background:var(--sk-red-surface);color:var(--sk-red-text)}
.mx-abstract summary{cursor:pointer;color:var(--sk-ink2)}
.mx-compare{padding:10px 12px;border-radius:var(--sk-radius-info);background:var(--sk-orange-surface)}
.mx-compare-title{font-weight:var(--sk-weight-tag);color:var(--sk-orange-text)}
.mx-term{text-decoration:underline solid var(--sk-border);text-underline-offset:3px}
.mx-term-note{margin:0 2px 0 4px;padding:1px 8px;border-radius:var(--sk-radius-pill);background:var(--sk-purple-surface);color:var(--sk-purple-text);font-size:var(--sk-font-mini);-webkit-box-decoration-break:clone;box-decoration-break:clone}
body[data-term-notes="off"] .mx-term-note{display:none}
.mx-cite{color:var(--sk-primary)}
.mx-s{border-radius:4px;transition:background var(--sk-duration-press) var(--sk-ease)}
.mx-s.mx-sync{background:var(--sk-blue-surface)}
iframe{display:block;width:100%;height:360px;border:0;border-radius:var(--sk-radius-list-icon);background:var(--sk-card)}
.mx-flash{outline:2px solid var(--sk-primary-solid);outline-offset:3px}
.mx-miss{opacity:.25}
`;

/** Only the order the view reads it in. */
const ORDERS = `
.mx-by-page,.mx-by-rows,.mx-by-argument{display:none}
[data-view="read"][data-level="full"] .mx-by-page,[data-view="read"]:not([data-level="full"]) .mx-by-rows{display:grid}
[data-view="nested"] .mx-by-argument,[data-view="tree"] .mx-by-argument{display:block}
`;

/** 通读 Full: the pages at the left, the cards beside them. */
const BY_PAGE = `
.mx-by-page{gap:24px;max-width:1080px;margin:0 auto}
.mx-by-page>.mx-chapter{margin-top:16px}
.mx-by-page>.mx-part{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:32px;align-items:start}
.mx-by-page>.mx-extra{margin-left:0;max-width:640px}
.mx-original{display:grid;gap:10px;padding-left:16px;border-left:4px solid var(--sk-teal-mid);font-size:var(--sk-font-body)}
.mx-fig .mx-original{border-left-color:var(--sk-green-mid)}
.mx-heading .mx-en{font-weight:var(--sk-weight-tag)}
.mx-eq{overflow-x:auto}
.mx-zh{display:none}
body[data-bilingual="on"] .mx-by-page{max-width:1320px}
body[data-bilingual="on"] .mx-original>.mx-para:not(.mx-eq){display:grid;grid-template-columns:1fr 1fr;gap:16px}
body[data-bilingual="on"] .mx-zh{display:block;font-size:var(--sk-font-caption);color:var(--sk-ink2)}
.mx-by-page .mx-marks>.mx-in-text,.mx-by-page .mx-marks:not(:has(>li:not(.mx-in-text))){display:none}
`;

/** 通读 Takeaway: each chapter, the sections in it in a sentence. Topic: the contents, to any depth. */
const ROWS = `
.mx-by-rows{gap:12px;max-width:720px;margin:0 auto}
.mx-by-rows>.mx-chapter{margin-top:20px}
.mx-by-rows>.mx-chapter:first-child{margin-top:0}
.mx-row{display:grid;gap:6px;padding:12px 14px;border:1px solid var(--sk-border);border-radius:var(--sk-radius-input);background:var(--sk-card);box-shadow:var(--sk-shadow-card)}
.mx-row-head{display:flex;align-items:baseline;gap:8px}
.mx-row-head .mx-pages{margin-left:auto}
.mx-row-says{display:grid;gap:4px;font-size:var(--sk-font-body)}
.mx-by-rows>.mx-extra{margin-left:0}
.mx-row[tabindex]{cursor:pointer}
.mx-row:focus-visible{outline:2px solid var(--sk-primary-solid);outline-offset:2px}
.mx-row-figs{display:flex;flex-wrap:wrap;gap:8px}
.mx-row-figs img{height:64px;width:auto;max-width:100%;border-radius:var(--sk-radius-list-icon)}
.mx-row .mx-marks{padding-top:6px}
.mx-mark-kind{margin-right:6px;font-size:var(--sk-font-mini);font-weight:var(--sk-weight-tag);color:var(--c-text,var(--sk-ink2))}
[data-level="takeaway"] .mx-deep,[data-level="takeaway"] :is(.mx-one,.mx-own) .mx-row-name{display:none}
[data-level="topic"] .mx-by-rows{gap:0}
[data-level="topic"] .mx-by-rows>.mx-chapter{margin:20px 0 6px}
[data-level="topic"] .mx-row{padding:7px 0 7px calc(max(0,var(--d) - 1) * 24px);border:0;border-bottom:1px solid var(--sk-border);border-radius:0;background:none;box-shadow:none}
[data-level="topic"] :is(.mx-row-says,.mx-own,.mx-by-rows>.mx-extra){display:none}
`;

/** How much text a card has, in the boxes and the tree. */
const LEVELS = `
.mx-gist{display:none}
body:not([data-level="full"]) .mx-key:not(.mx-alone){display:none}
body[data-level="topic"] :is(.mx-take,.mx-says,.mx-key,.mx-marks,.mx-links,.mx-extra,.mx-gist){display:none}
`;

/** 嵌套框: a section that has others in it, and every stage, is a box around them. */
const NESTED = `
[data-view="nested"] .mx-root{display:none}
[data-view="nested"] .mx-parts{display:flex;flex-wrap:wrap;align-items:flex-start;gap:16px}
[data-view="nested"] .mx-sec{flex:1 1 auto;padding:12px 16px 16px;border:1.5px dashed color-mix(in srgb,var(--c) 75%,transparent);border-radius:var(--sk-radius-info);background:color-mix(in srgb,var(--c) 7%,transparent)}
[data-view="nested"] .mx-sec:not(:has(.mx-part)){flex:none}
[data-view="nested"] .mx-head{display:grid;gap:4px;max-width:640px;margin-bottom:10px}
[data-view="nested"] .mx-name{color:var(--c-text)}
[data-view="nested"] :is(.mx-leaf,.mx-leaf>.mx-parts){display:contents}
[data-view="nested"] .mx-leaf>.mx-head{display:none}
[data-view="nested"] .mx-part{width:256px}
`;

/** 树状图: the paper at the left, its argument opening to the right, each name level with the first of what is in it (a
 * page is read from the top: a name in the middle of a long branch would be far down it); the sections by name. The
 * lines meet the middle of the first line of each name, 16px down. */
const TREE = `
[data-view="tree"] .mx-by-argument{display:flex;align-items:flex-start;width:max-content}
[data-view="tree"] .mx-root{flex:none;max-width:260px;padding:6px 12px;border-radius:var(--sk-radius-list-icon);background:var(--sk-ink);color:var(--sk-page);font-size:var(--sk-font-caption)}
[data-view="tree"] .mx-sec{display:flex;align-items:flex-start}
[data-view="tree"] .mx-head{flex:none;display:grid;gap:4px;max-width:320px;padding:6px 12px;border-radius:var(--sk-radius-list-icon);background:var(--sk-card);box-shadow:var(--sk-shadow-list)}
[data-view="tree"] [data-depth="0"]>.mx-head{background:var(--c-surface);box-shadow:none}
[data-view="tree"] [data-depth="0"]>.mx-head>.mx-name{color:var(--c-text)}
[data-view="tree"] .mx-name{font-size:var(--sk-font-caption)}
[data-view="tree"] .mx-gist{display:grid;gap:4px;color:var(--sk-ink2)}
[data-view="tree"] :is(.mx-part,.mx-extra){display:none}
[data-view="tree"] .mx-parts{position:relative;display:flex;flex-direction:column;gap:6px;padding-left:36px}
[data-view="tree"] .mx-parts:not(:has(>section)){display:none}
[data-view="tree"] .mx-parts::before{content:"";position:absolute;left:0;top:16px;width:18px;border-top:1.5px solid var(--sk-border)}
[data-view="tree"] .mx-parts>section{position:relative}
[data-view="tree"] .mx-parts>section::before{content:"";position:absolute;left:-18px;top:16px;width:18px;border-top:1.5px solid var(--sk-border)}
[data-view="tree"] .mx-parts>section::after{content:"";position:absolute;left:-18px;top:-3px;bottom:-3px;border-left:1.5px solid var(--sk-border)}
[data-view="tree"] .mx-parts>section:first-of-type::after{top:16px}
[data-view="tree"] .mx-parts>section:last-of-type::after{bottom:auto;height:19px}
[data-view="tree"] .mx-parts>section:only-of-type::after{display:none}
`;

export const paperCss = PIECES + ORDERS + BY_PAGE + ROWS + LEVELS + NESTED + TREE;

/** The page read on screen: the bar at the top, the framework beside it, the views at the bottom, the drawers. */
export const pageCss = `
.mx-top{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:8px;padding:10px 20px;border-bottom:1px solid var(--sk-border);background:var(--sk-page)}
.mx-top h1{flex:1;min-width:0;overflow:hidden;font-size:var(--sk-font-body);font-weight:var(--sk-weight-tag);text-overflow:ellipsis;white-space:nowrap}
.mx-btn{height:32px;padding:0 12px;border:1px solid var(--sk-border);border-radius:var(--sk-radius-pill);background:var(--sk-card);color:var(--sk-ink2);font:inherit;white-space:nowrap;cursor:pointer;transition:transform var(--sk-duration-press) var(--sk-ease)}
.mx-btn:active,.mx-bar button:active{transform:scale(var(--sk-press-scale))}
.mx-btn[aria-pressed="true"]{border-color:transparent;background:var(--sk-blue-surface);color:var(--sk-blue-text)}
.mx-top input{width:200px;height:32px;padding:0 12px;border:1px solid var(--sk-border);border-radius:var(--sk-radius-input);background:var(--sk-card);color:var(--sk-ink);font:inherit}
.mx-page-area{display:flex;align-items:flex-start}
.mx-scroll{flex:1;min-width:0;overflow-x:auto}
.mx-tree{position:sticky;top:53px;flex:none;width:260px;max-height:calc(100vh - 53px);overflow-y:auto;padding:16px 12px 96px;border-left:1px solid var(--sk-border)}
.mx-tree ul{margin:0;padding:0;list-style:none}
.mx-tree ul ul{padding-left:14px}
.mx-tree a{display:block;overflow:hidden;padding:5px 8px;border-radius:var(--sk-radius-list-icon);color:var(--sk-ink);text-decoration:none;text-overflow:ellipsis;white-space:nowrap}
.mx-tree>ul>li>a{font-weight:var(--sk-weight-tag)}
.mx-tree a:hover{background:var(--sk-fill)}
.mx-bar{position:fixed;left:calc(50% - 130px);bottom:16px;z-index:3;display:flex;align-items:center;gap:2px;padding:4px;border:1px solid var(--sk-border);border-radius:var(--sk-radius-pill);background:var(--sk-card);box-shadow:var(--sk-shadow-pill);transform:translateX(-50%)}
.mx-bar button{height:40px;padding:0 16px;border:0;border-radius:var(--sk-radius-pill);background:none;color:var(--sk-ink2);font:inherit;cursor:pointer;transition:transform var(--sk-duration-press) var(--sk-ease)}
.mx-bar button[aria-pressed="true"]{background:var(--sk-blue-surface);color:var(--sk-blue-text);font-weight:var(--sk-weight-tag)}
.mx-bar i{width:1px;height:20px;margin:0 6px;background:var(--sk-border)}
.mx-drawer{position:fixed;top:64px;right:16px;bottom:16px;z-index:4;display:flex;flex-direction:column;width:min(400px,calc(100vw - 32px));padding:16px;border:1px solid var(--sk-border);border-radius:var(--sk-radius-card);background:var(--sk-card);box-shadow:var(--sk-shadow-card);transform:translateX(calc(100% + 32px));transition:transform var(--sk-duration-panel) var(--sk-ease)}
.mx-drawer[data-open="true"]{transform:none}
.mx-drawer-head{display:flex;align-items:center;gap:8px;margin-bottom:12px}
.mx-drawer-head h2{flex:1;font-size:var(--sk-font-body);font-weight:var(--sk-weight-tag)}
.mx-close{border:0;background:none;color:var(--sk-ink2);font:inherit;font-size:var(--sk-font-body);cursor:pointer}
.mx-tabs{display:flex;gap:4px;margin-bottom:12px}
.mx-tabs button{height:30px;padding:0 12px;border:0;border-radius:var(--sk-radius-pill);background:var(--sk-fill);color:var(--sk-ink2);font:inherit;cursor:pointer}
.mx-tabs button[aria-pressed="true"]{background:var(--sk-blue-surface);color:var(--sk-blue-text);font-weight:var(--sk-weight-tag)}
.mx-drawer-body{flex:1;min-height:0;overflow:auto}
.mx-dict-panel{display:none}
.mx-drawer[data-tab="language_vocab"] [data-panel="language_vocab"],.mx-drawer[data-tab="domain_term"] [data-panel="domain_term"],.mx-drawer[data-tab="math_symbol"] [data-panel="math_symbol"]{display:block}
${LISTS()}
@media (max-width:760px){.mx-tree{display:none}.mx-bar{left:50%}.mx-top input{width:120px}}
@media (prefers-reduced-motion: reduce){.mx-drawer,.mx-s,.mx-btn,.mx-bar button{transition:none}}
`;

/** The dictionary and the list of what to read next, in a drawer and at the end of the PDF. */
function LISTS(): string {
  return `
.mx-dict-list,.mx-rn-list{display:grid;gap:8px;margin:0;padding:0;list-style:none}
.mx-dict-entry,.mx-rn-item{display:grid;gap:4px;padding:10px 12px;border:1px solid var(--sk-border);border-radius:var(--sk-radius-info);background:var(--sk-card)}
.mx-dict-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px}
.mx-mastery{margin-left:auto;padding:0 8px;border-radius:var(--sk-radius-pill);background:var(--sk-fill);color:var(--sk-ink2);font-size:var(--sk-font-mini)}
.mx-mastery-mastered{background:var(--sk-green-surface);color:var(--sk-green-text)}
.mx-mastery-learning{background:var(--sk-yellow-surface);color:var(--sk-yellow-text)}
.mx-jump{font-size:var(--sk-font-mini);color:var(--sk-primary)}
.mx-rn-group+.mx-rn-group{margin-top:16px}
.mx-rn-title{margin-bottom:8px;font-size:var(--sk-font-tag);font-weight:var(--sk-weight-tag);color:var(--sk-ink2)}
.mx-count{display:inline-block;min-width:20px;border-radius:var(--sk-radius-pill);background:var(--sk-blue-surface);color:var(--sk-blue-text);font-size:var(--sk-font-mini);text-align:center}
.mx-rn-item{grid-template-columns:auto 1fr;align-items:start;gap:10px}
.mx-rn-status{padding:1px 8px;border-radius:var(--sk-radius-pill);background:var(--sk-blue-surface);color:var(--sk-blue-text);font-size:var(--sk-font-mini)}
.mx-rn-done .mx-rn-status{background:var(--sk-green-surface);color:var(--sk-green-text)}
.mx-rn-done .mx-rn-label{color:var(--sk-ink3);text-decoration:line-through}
.mx-rn-label{font-weight:var(--sk-weight-tag)}
`;
}

/**
 * Fonts for print. Chrome can put a font into a PDF as a font only when it has plain TrueType outlines; the system UI
 * fonts (San Francisco, PingFang) arrive as bare outlines cut into hundreds of pieces, and a PDF reader then cannot find
 * or copy a word that spans two pieces. Helvetica Neue, Heiti and Menlo embed as fonts. Heiti has two weights: Light is
 * its normal text weight, Medium its bold. The page read on screen keeps the app's fonts.
 */
const PRINT_FONTS = `
@font-face{font-family:"MX Print CJK";src:local("STHeitiSC-Light"),local("Heiti SC Light");font-weight:100 499}
@font-face{font-family:"MX Print CJK";src:local("STHeitiSC-Medium"),local("Heiti SC Medium");font-weight:500 900}
:root{--sk-font-family:"Helvetica Neue",Arial,"MX Print CJK","Heiti SC","STHeiti","Microsoft YaHei","Noto Sans CJK SC",sans-serif;--sk-font-mono:Menlo,Consolas,"Courier New",monospace}
`;

const PAPER: Record<PaperView, string> = { read: 'A4', nested: 'A3 landscape', tree: 'A3 landscape' };

/** The PDF: the view as it was exported. `zoom`: how far a tree must shrink to be no wider than the paper. */
export const printCss = (view: PaperView, zoom: number) => `${PRINT_FONTS}
@page { size: ${PAPER[view]}; margin: 12mm; }
html,body{background:var(--sk-card);-webkit-print-color-adjust:exact;print-color-adjust:exact}
.mx-paper{padding:0}
.mx-by-argument{zoom:${Number(zoom.toFixed(4))}}
.mx-card,.mx-extra,.mx-row,.mx-fig,.mx-pic,.mx-dict-entry,.mx-rn-item{box-shadow:none}
.mx-card,.mx-extra{break-inside: avoid; page-break-inside: avoid;}
.mx-flow{break-inside: auto; page-break-inside: auto;}
.mx-flow :is(li,tr,blockquote,p){break-inside: avoid; page-break-inside: avoid;}
.katex-display,.mx-eq,img,table,pre,.mx-fig,.mx-row,.mx-dict-entry,.mx-rn-item{break-inside: avoid; page-break-inside: avoid;}
:is(.mx-kind,.mx-name,.mx-chapter,.mx-title){break-after: avoid; page-break-after: avoid;}
.mx-para{orphans:2;widows:2}
.mx-by-page{max-width:none}
.mx-by-page>.mx-part{grid-template-columns:minmax(0,1fr) 250px;gap:20px}
body[data-bilingual="on"] .mx-original>.mx-para:not(.mx-eq){display:block}
body[data-bilingual="on"] .mx-zh{margin-top:4px}
.mx-cover{display:grid;gap:6px;margin-bottom:24px}
.mx-cover h1{font-size:var(--sk-font-number);font-weight:var(--sk-weight-title)}
.mx-end{display:grid;gap:16px;margin-top:32px;break-before:page}
.mx-end h2{font-size:var(--sk-font-body);font-weight:var(--sk-weight-tag)}
`;
