// The first document of someone new: a guide that is an ordinary canvas.
// Its cards show what they tell of: the sentence about highlights is highlighted, the card about notes has a note. The
// user can change or delete all of it. The five stages of the argument, which every document has, go by the names of its
// chapters. It is written once, in the language the computer had then.
import { createBox, createEdge, createWorkspace, emptySnapshot, newId, nowIso } from '../../shared/factories';
import { writtenOf } from '../../shared/cardText';
import { stageId } from '../../shared/outline';
import { ARGUMENT_STAGES } from '../../shared/types';
import type { ArgumentTreeNode, CanvasBox, ColorFamily, FoldBox, MarkStyle, TextQuote, Workspace, WorkspaceSnapshot } from '../../shared/types';
import type { GuideLanguage } from '../../shared/api';

type CardKey = 'canvas' | 'views' | 'read' | 'marks' | 'colors' | 'notes' | 'questions' | 'links' | 'demo' | 'account' | 'ask' | 'import' | 'done';

interface CardText { title: string; takeaway: string; key: string[] }
interface GuideText {
  title: string;
  chapters: Array<{ title: string; cards: CardKey[] }>;
  cards: Record<CardKey, CardText>;
  /** Words of a card that are marked, as they stand in it. */
  marks: Array<{ card: CardKey; text: string; color: ColorFamily; style?: MarkStyle }>;
  annotation: { text: string; note: string };
  note: string;
  question: { text: string; ask: string; answer: string };
  link: string;
  demo: DemoText;
  todo: string;
}
interface DemoText { title: string; about: string; prompt: string; heading: string; slider: string; low: string; high: string; words: string[] }

const CHAPTERS: CardKey[][] = [
  ['canvas', 'views', 'read'],
  ['marks', 'colors', 'notes'],
  ['questions', 'links', 'demo'],
  ['account', 'ask'],
  ['import', 'done'],
];
const chapters = (...titles: string[]) => titles.map((title, i) => ({ title, cards: CHAPTERS[i] }));

const zh: GuideText = {
  title: 'MAXResearch 使用指南',
  chapters: chapters('看懂画布', '读和标记', '追问和连起来', '问 AI', '开始读论文'),
  cards: {
    canvas: {
      title: '这是一块真的画布',
      takeaway: '这里的卡片都可以点、可以改、可以删，随便试。',
      key: ['拖动空白处移动画布，双指捏合放大缩小', '双击卡片直接改文字', '改错了按 ⌘Z 撤销'],
    },
    views: {
      title: '三种看法',
      takeaway: '同一篇论文可以换三种看法：按 1 是树状图，按 2 是嵌套框，按 3 是通读。',
      key: ['现在看到的是嵌套框', '导入论文以后，通读里左边是原文，右边是卡片', '按 [ 文字少一些，按 ] 文字多一些'],
    },
    read: {
      title: '读一张卡片',
      takeaway: '标题下面这一句是结论，再下面是要点。',
      key: ['论文的卡片上有页码，点它就看到那一页原文', '拖卡片右下角可以改宽度，双击那个角恢复', '想找什么，按 ⌘K 搜索'],
    },
    marks: {
      title: '高亮和下划线',
      takeaway: '这句话是高亮的。',
      key: ['这一条画了下划线', '先点一下卡片，再选中几个字，旁边会出来高亮、下划线和颜色', '点已经标记的字，可以换颜色或删除'],
    },
    colors: {
      title: '四种颜色各有意思',
      takeaway: '用颜色记下一句话在论证里起什么作用。',
      key: ['黄色是核心主张', '蓝色是方法', '绿色是证据', '红色是存疑或局限', '用顶上的筛选，可以把某一种藏起来'],
    },
    notes: {
      title: '批注和笔记',
      takeaway: '批注写给某几个字，笔记写给整张卡片。',
      key: ['先点一下卡片，再选中几个字，点「批注」', '点一下卡片，再点「笔记」', '下面两条就是例子，双击可以改'],
    },
    questions: {
      title: '就一处追问',
      takeaway: '先点一下卡片，再选中看不懂的地方，点「追问」。',
      key: ['问题和回答留在卡片下面', '可以接着问，也可以从中间分叉'],
    },
    links: {
      title: '把卡片连起来',
      takeaway: '按 L，先点一张卡片，再点另一张。',
      key: ['这张卡片已经连到「批注和笔记」', '点这张卡片最下面那一行，可以改它们的关系，或自己起名', '也可以让 AI 找出卡片之间的联系'],
    },
    demo: {
      title: '动手看懂',
      takeaway: '难懂的公式，可以让 AI 做成能操作的演示。',
      key: ['打开下面这个，拖一拖滑块', '点一下卡片，再点「互动演示」，就能做一个新的'],
    },
    account: {
      title: '先连上 AI',
      takeaway: '拆解论文、追问和问 AI 都要用你自己的 AI 账号。',
      key: ['按 ⌘, 打开设置，在「账号」里连', '电脑上登录过 Claude Code、Codex 或 Antigravity，会自动找到', '也可以连 OpenRouter，或粘贴 API Key'],
    },
    ask: {
      title: '在右边问 AI',
      takeaway: '右边的「问 AI」能回答整篇论文的问题，也能直接改画布。',
      key: ['试试说：把相关的卡片连起来', 'AI 改了画布，可以一键撤销', '回答可以总结成卡片'],
    },
    import: {
      title: '导入第一篇论文',
      takeaway: '点右上角的「导入论文」，粘贴 arXiv 链接、编号或 DOI，也可以把 PDF 拖进窗口。',
      key: ['论文会放进一份新文档，不会和这份指南混在一起', 'AI 会把它拆成卡片，按论证的顺序排好', '扫描的 PDF 没有文字，暂时读不了'],
    },
    done: {
      title: '看完就可以删掉',
      takeaway: '在左边的文档列表里右键这份指南，选「删除」。',
      key: ['删掉的文档在回收站里放 30 天', '想留着当草稿纸也可以'],
    },
  },
  marks: [
    { card: 'marks', text: '这句话是高亮的', color: 'yellow' },
    { card: 'marks', text: '这一条画了下划线', color: 'blue', style: 'underline' },
    { card: 'colors', text: '黄色是核心主张', color: 'yellow' },
    { card: 'colors', text: '蓝色是方法', color: 'blue' },
    { card: 'colors', text: '绿色是证据', color: 'green' },
    { card: 'colors', text: '红色是存疑或局限', color: 'red' },
  ],
  annotation: { text: '批注写给某几个字', note: '这是一条批注，写给上面标了颜色的那几个字。' },
  note: '这是一条笔记，写给整张卡片。\n\n可以写 **Markdown** 和公式：$E = mc^2$',
  question: { text: '看不懂的地方', ask: '追问是什么样子？', answer: '就是这样：上面是你的问题，这里是 AI 的回答。这一段是事先写好的例子。连上 AI 以后，你可以在下面接着问。' },
  link: '标记以后接着做',
  demo: {
    title: 'Softmax 的 temperature',
    about: 'softmax(z / T)',
    prompt: '做一个演示：拖动滑块改变 softmax 的 temperature，看概率分布怎么变。',
    heading: '拖动滑块，看模型选下一个词的概率怎么变',
    slider: 'temperature',
    low: 'T 小：几乎只选最可能的词',
    high: 'T 大：每个词的机会更平均',
    words: ['cat', 'dog', 'bird', 'fish'],
  },
  todo: '- [ ] 连上 AI\n- [ ] 导入第一篇论文\n- [ ] 高亮一句重要的话',
};

// The app itself speaks Chinese only: its buttons are named as they are written, with what they mean.
const en: GuideText = {
  title: 'MAXResearch guide',
  chapters: chapters('Find your way around', 'Read and mark', 'Ask and connect', 'Ask AI', 'Start reading'),
  cards: {
    canvas: {
      title: 'This is a real canvas',
      takeaway: 'You can click, edit and delete every card here, so try things out.',
      key: ['Drag an empty area to move around, pinch to zoom', 'Double-click a card to edit its text', 'Press ⌘Z to undo'],
    },
    views: {
      title: 'Three views',
      takeaway: 'See the same paper in three ways: press 1 for the tree, 2 for boxes, 3 for reading.',
      key: ['You are looking at boxes now', 'Once you import a paper, reading shows its pages on the left and the cards on the right', 'Press [ for less text and ] for more'],
    },
    read: {
      title: 'Read a card',
      takeaway: 'The sentence under the title is the conclusion, with the key points below it.',
      key: ['Cards from a paper have page numbers: click one to see that page', 'Drag the bottom-right corner to change the width, double-click it to reset', 'Press ⌘K to search'],
    },
    marks: {
      title: 'Highlight and underline',
      takeaway: 'This sentence is highlighted.',
      key: ['This one is underlined', 'Click a card, then select some words: 高亮 (highlight), 下划线 (underline) and the colors appear beside them', 'Click marked words to change the color or delete the mark'],
    },
    colors: {
      title: 'Four colors with a meaning',
      takeaway: 'Use a color to note what a sentence does in the argument.',
      key: ['Yellow is a main claim', 'Blue is a method', 'Green is evidence', 'Red is a doubt or a limitation', 'The filter at the top hides any of them'],
    },
    notes: {
      title: 'Annotations and notes',
      takeaway: 'An annotation is about a few words, a note is about the whole card.',
      key: ['Click a card, select some words, then click 批注 (annotate)', 'Click a card, then click 笔记 (note)', 'The two below are examples: double-click one to edit it'],
    },
    questions: {
      title: 'Ask about one spot',
      takeaway: 'Click a card, select what you do not understand, then click 追问 (ask).',
      key: ['The question and its answer stay under the card', 'You can ask more, or branch off halfway'],
    },
    links: {
      title: 'Connect cards',
      takeaway: 'Press L, click one card, then click another.',
      key: ['This card is already connected to “Annotations and notes”', 'Click the last line of this card to say how the two are related', 'AI can also look for connections between your cards'],
    },
    demo: {
      title: 'Learn by trying',
      takeaway: 'AI can turn a difficult formula into a demo you can play with.',
      key: ['Open the one below and drag the slider', 'To make another, click a card, then 互动演示 (interactive demo)'],
    },
    account: {
      title: 'Connect AI first',
      takeaway: 'Breaking down papers and answering questions use your own AI account.',
      key: ['Press ⌘, to open the settings and connect one under 账号 (accounts)', 'Claude Code, Codex or Antigravity is found by itself if you are signed in on this computer', 'You can also connect OpenRouter or paste an API key'],
    },
    ask: {
      title: 'Ask AI on the right',
      takeaway: 'The 问 AI (Ask AI) panel answers questions about the whole paper, and can change the canvas for you.',
      key: ['Try: connect the related cards', 'You can undo what AI changed with one click', 'An answer can be turned into a card'],
    },
    import: {
      title: 'Import your first paper',
      takeaway: 'Click 导入论文 (import paper) at the top right and paste an arXiv link, an arXiv ID or a DOI, or drop a PDF on the window.',
      key: ['The paper gets a new document of its own, apart from this guide', 'AI breaks it down into cards, in the order of its argument', 'Scanned PDFs have no text and cannot be read yet'],
    },
    done: {
      title: 'Delete this when you are done',
      takeaway: 'Right-click this guide in the list on the left and choose 删除 (delete).',
      key: ['Deleted documents stay in the trash for 30 days', 'Or keep it as scratch paper'],
    },
  },
  marks: [
    { card: 'marks', text: 'This sentence is highlighted', color: 'yellow' },
    { card: 'marks', text: 'This one is underlined', color: 'blue', style: 'underline' },
    { card: 'colors', text: 'Yellow is a main claim', color: 'yellow' },
    { card: 'colors', text: 'Blue is a method', color: 'blue' },
    { card: 'colors', text: 'Green is evidence', color: 'green' },
    { card: 'colors', text: 'Red is a doubt or a limitation', color: 'red' },
  ],
  annotation: { text: 'An annotation is about a few words', note: 'This is an annotation. It is about the colored words above.' },
  note: 'This is a note about the whole card.\n\nYou can write **Markdown** and formulas: $E = mc^2$',
  question: { text: 'what you do not understand', ask: 'What does a question look like?', answer: 'Like this: your question is above, and the answer from AI is here. This one was written in advance as an example. Once AI is connected, you can go on asking below.' },
  link: 'the next step after marking',
  demo: {
    title: 'The temperature of softmax',
    about: 'softmax(z / T)',
    prompt: 'Make a demo: drag a slider to change the temperature of softmax and see how the probabilities change.',
    heading: 'Drag the slider and see how likely each next word becomes',
    slider: 'temperature',
    low: 'Low T: almost always the most likely word',
    high: 'High T: every word gets a more even chance',
    words: ['cat', 'dog', 'bird', 'fish'],
  },
  todo: '- [ ] Connect AI\n- [ ] Import a first paper\n- [ ] Highlight one important sentence',
};

export const GUIDE_TEXTS: Record<GuideLanguage, GuideText> = { zh, en };

/** The demo, as the model writes them: one page that needs nothing from outside. */
function demoPage(lang: GuideLanguage, t: DemoText): string {
  return `<!doctype html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><title>${t.title}</title><style>
:root{color-scheme:light dark}
body{margin:0;padding:28px;font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:light-dark(#fff,#1b1d21);color:light-dark(#37352f,#e6e6e4)}
main{max-width:560px;margin:0 auto}h1{font-size:17px;margin:0 0 20px}
label{display:flex;gap:12px;align-items:center;margin-bottom:20px}input{flex:1}output{min-width:2.5em;text-align:right;font-variant-numeric:tabular-nums}
.row{display:grid;grid-template-columns:48px 1fr 48px;gap:12px;align-items:center;margin:10px 0}
.track{height:18px;border-radius:9px;background:light-dark(#eef0f3,#2b2e34);overflow:hidden}.bar{height:100%;border-radius:9px;background:#3b82f6}
.n{text-align:right;font-variant-numeric:tabular-nums}p{color:light-dark(#787774,#9b9a97)}
</style></head><body><main><h1>${t.heading}</h1>
<label>${t.slider}<input id="t" type="range" min="0.2" max="5" step="0.1" value="1"><output id="v"></output></label>
<div id="rows"></div><p id="say"></p></main><script>
const words=${JSON.stringify(t.words)},scores=[3,2,1,0.5],slider=document.getElementById('t');
document.getElementById('rows').innerHTML=words.map(w=>'<div class="row"><span>'+w+'</span><div class="track"><div class="bar"></div></div><span class="n"></span></div>').join('');
function draw(){const T=Number(slider.value),e=scores.map(s=>Math.exp(s/T)),sum=e.reduce((a,b)=>a+b,0);
document.getElementById('v').textContent=T.toFixed(1);
document.querySelectorAll('.row').forEach((r,i)=>{const p=Math.round(e[i]/sum*100);r.querySelector('.bar').style.width=p+'%';r.querySelector('.n').textContent=p+'%'});
document.getElementById('say').textContent=T<1?${JSON.stringify(t.low)}:T>1?${JSON.stringify(t.high)}:''}
slider.addEventListener('input',draw);draw();
</script></body></html>`;
}

/** Words of what a card says. */
function wordsOf(card: FoldBox, text: string): TextQuote {
  const texts = writtenOf(card.payload.levels);
  const paragraphIndex = texts.findIndex((t) => t.includes(text));
  if (paragraphIndex < 0) throw new Error(`The guide marks words that no card says: ${text}`);
  const start = texts[paragraphIndex].indexOf(text);
  return { text, boxId: card.id, ranges: [{ paragraphIndex, start, end: start + text.length }], written: true };
}

export const guideTitle = (lang: GuideLanguage): string => GUIDE_TEXTS[lang].title;

/** The guide as the content of `workspace`. */
export function guideSnapshot(lang: GuideLanguage, workspace: Workspace = createWorkspace(guideTitle(lang))): WorkspaceSnapshot {
  const t = GUIDE_TEXTS[lang];
  const workspaceId = workspace.id;
  const treeNodes: ArgumentTreeNode[] = [];
  const cards = {} as Record<CardKey, FoldBox>;
  t.chapters.forEach((chapter, i) => {
    const stage = ARGUMENT_STAGES[i];
    const parentId = stageId(workspaceId, stage);
    treeNodes.push({ id: parentId, workspaceId, parentId: null, stage, title: chapter.title, order: i });
    chapter.cards.forEach((key, order) => {
      const { title, takeaway } = t.cards[key];
      const points = process.platform === 'win32' ? t.cards[key].key.map((point) => point.replace('⌘', 'Ctrl+')) : t.cards[key].key;
      const id = newId('tn');
      treeNodes.push({ id, workspaceId, parentId, stage: null, title, order });
      // as a card of the user's own: AI does not write over it without asking
      cards[key] = createBox({ type: 'fold', workspaceId, treeNodeId: id, payload: { title, levels: { takeaway, key: points }, userEdited: true, status: 'ready' } });
    });
  });

  const note = (home: CardKey, markdownContent: string, colorTheme: ColorFamily, quote?: TextQuote): CanvasBox =>
    createBox({ type: 'note', workspaceId, homeId: cards[home].id, payload: { markdownContent, colorTheme, ...(quote ? { quote } : {}) } });
  const now = nowIso();
  const htmlBundle = demoPage(lang, t.demo);
  const boxes: CanvasBox[] = [
    ...Object.values(cards),
    ...t.marks.map(({ card, text, color, style }) =>
      createBox({ type: 'highlight', workspaceId, payload: { quote: wordsOf(cards[card], text), color, ...(style ? { style } : {}) } })),
    note('notes', t.annotation.note, 'orange', wordsOf(cards.notes, t.annotation.text)),
    note('notes', t.note, 'teal'),
    createBox({
      type: 'qa', workspaceId, homeId: cards.questions.id,
      payload: {
        quote: wordsOf(cards.questions, t.question.text),
        messages: [
          { id: newId('msg'), role: 'user', content: t.question.ask, createdAt: now },
          { id: newId('msg'), role: 'assistant', content: t.question.answer, createdAt: now },
        ],
      },
    }),
    createBox({
      type: 'interactive', workspaceId, homeId: cards.demo.id,
      payload: {
        title: t.demo.title, sourceFormulaOrText: t.demo.about, prompt: t.demo.prompt, htmlBundle, status: 'ready', contextBoxId: cards.demo.id,
        revisionHistory: [{ id: newId('rev'), instruction: t.demo.prompt, htmlBundle, createdAt: now }],
      },
    }),
    note('import', t.todo, 'green'),
  ];
  return {
    ...emptySnapshot({
      ...workspace,
      // the boxes with all that is in them: without a paper there are no pages to read
      view: 'nested',
      views: { ...workspace.views, nested: { ...workspace.views.nested, level: 'full' } },
    }),
    treeNodes,
    boxes,
    edges: [createEdge({ workspaceId, sourceBoxId: cards.links.id, targetBoxId: cards.notes.id, relationType: 'custom', label: t.link })],
  };
}
