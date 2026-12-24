// Sample data shared by every workstream's tests: a small parsed paper, a document with all 7 box types and a
// 3-level argumentation tree, a paper dictionary (vocab / term / symbol) and a read-next item.
// Every factory call returns fresh objects, so tests may mutate them.
import {
  createBox,
  createEdge,
  createReadNextItem,
  createSymbolEntry,
  createTermEntry,
  createVocabEntry,
  createWorkspace,
  unverifiedPaper,
} from '../../src/shared/factories';
import { toSentencePairs } from '../../src/shared/text';
import type {
  ArgumentTreeNode,
  DictionaryEntry,
  PaperDictionaryLink,
  PaperMeta,
  ParsedPaper,
  ReadNextItem,
  SourceDocument,
  WorkspaceSnapshot,
} from '../../src/shared/types';

export const SAMPLE_WS_ID = 'ws_sample';

export const SAMPLE_IDS = {
  stageClaims: 'tn_stage_claims',
  stageMethod: 'tn_stage_method',
  stageEvidence: 'tn_stage_evidence',
  sectionTiling: 'tn_section_tiling',
  pointRecompute: 'tn_point_recompute',
  source: 'src_arxiv',
  foldClaims: 'box_fold_claims',
  foldMethod: 'box_fold_method',
  figure: 'box_figure',
  citation: 'box_citation',
  qa: 'box_qa',
  note: 'box_note',
  interactive: 'box_interactive',
  /** Words of foldClaims on page 1. */
  highlight: 'box_highlight',
  /** A note on words of foldClaims on page 2. */
  annotation: 'box_annotation',
  /** A note on what was framed on page 2; it stands with the figure. */
  region: 'box_region',
  termAttention: 'term_attention',
  termHbm: 'term_hbm',
  vocabIntractable: 'vocab_intractable',
  symbolN: 'sym_n',
  readNext: 'rn_sample',
} as const;

export const SAMPLE_PAPER_META: PaperMeta = {
  title: 'FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness',
  authors: ['Tri Dao', 'Daniel Y. Fu', 'Stefano Ermon', 'Atri Rudra', 'Christopher Ré'],
  year: 2022,
  venue: 'NeurIPS',
  doi: null,
  arxivId: '2205.14135',
  url: 'https://arxiv.org/abs/2205.14135',
  abstract: 'Transformers are slow and memory-hungry on long sequences...',
};

const P = [
  'Transformers are slow and memory-hungry on long sequences, since the time and memory complexity of self-attention are quadratic in sequence length $N$.',
  'We argue that a missing principle is making attention algorithms IO-aware [1].',
  'We propose FlashAttention, an IO-aware exact attention algorithm that uses tiling to reduce the number of memory reads/writes between GPU high bandwidth memory (HBM) and GPU on-chip SRAM.',
  'Computing exact attention is often considered intractable for long inputs, e.g. Fig. 1 shows the cost.',
  'We recompute attention in the backward pass instead of storing the $N \\times N$ matrix, as in [2].',
];

/** A parsed paper with 6 blocks (1 heading), 1 figure, 2 references and 2 citation mentions. */
export function makeSampleParsedPaper(): ParsedPaper {
  return {
    meta: structuredClone(SAMPLE_PAPER_META),
    origin: 'arxiv_html',
    pageCount: 12,
    paragraphs: [
      { index: 0, kind: 'heading', text: '1 Introduction', pageNumber: 1, sectionPath: ['1 Introduction'], headingLevel: 1 },
      { index: 1, kind: 'text', text: P[0], pageNumber: 1, sectionPath: ['1 Introduction'] },
      { index: 2, kind: 'text', text: P[1], pageNumber: 1, sectionPath: ['1 Introduction'] },
      { index: 3, kind: 'text', text: P[2], pageNumber: 2, sectionPath: ['1 Introduction'] },
      { index: 4, kind: 'text', text: P[3], pageNumber: 2, sectionPath: ['1 Introduction'] },
      { index: 5, kind: 'text', text: P[4], pageNumber: 4, sectionPath: ['3 Method', '3.1 Recomputation'] },
    ],
    figures: [
      {
        id: 'fig-1',
        kind: 'figure',
        label: 'Figure 1',
        caption: 'FlashAttention speedup over PyTorch attention on GPT-2.',
        pageNumber: 2,
        imagePath: null,
        structuredData: null,
        cropRect: null,
      },
    ],
    references: [
      {
        index: 1,
        key: 'ref-1',
        rawText: 'A. Aggarwal and J. S. Vitter. The input/output complexity of sorting and related problems. 1988.',
        title: 'The input/output complexity of sorting and related problems',
        authors: ['A. Aggarwal', 'J. S. Vitter'],
        year: 1988,
        doi: '10.1145/48529.48535',
        arxivId: null,
      },
      {
        index: 2,
        key: 'ref-2',
        rawText: 'T. Chen et al. Training deep nets with sublinear memory cost. arXiv:1604.06174, 2016.',
        title: 'Training deep nets with sublinear memory cost',
        authors: ['T. Chen'],
        year: 2016,
        doi: null,
        arxivId: '1604.06174',
      },
    ],
    citationMentions: [
      { paragraphIndex: 2, start: P[1].indexOf('[1]'), end: P[1].indexOf('[1]') + 3, referenceIndexes: [1] },
      { paragraphIndex: 5, start: P[4].indexOf('[2]'), end: P[4].indexOf('[2]') + 3, referenceIndexes: [2] },
    ],
  };
}

export function makeSampleSnapshot(): WorkspaceSnapshot {
  const ws = createWorkspace('FlashAttention', SAMPLE_WS_ID, structuredClone(SAMPLE_PAPER_META));
  ws.createdAt = '2026-12-18T00:00:00.000Z';
  ws.updatedAt = '2026-12-18T00:00:00.000Z';
  const I = SAMPLE_IDS;

  const treeNodes: ArgumentTreeNode[] = [
    { id: I.stageClaims, workspaceId: ws.id, parentId: null, stage: 'claims', title: '核心主张与贡献', order: 1 },
    { id: I.stageMethod, workspaceId: ws.id, parentId: null, stage: 'method', title: '方法架构与推导', order: 2 },
    { id: I.stageEvidence, workspaceId: ws.id, parentId: null, stage: 'evidence', title: '实验证据与消融', order: 3 },
    { id: I.sectionTiling, workspaceId: ws.id, parentId: I.stageMethod, stage: null, title: 'Tiling 与重计算', order: 0 },
    { id: I.pointRecompute, workspaceId: ws.id, parentId: I.sectionTiling, stage: null, title: '反向传播重计算', order: 0 },
  ];

  const source: SourceDocument = {
    id: I.source,
    workspaceId: ws.id,
    kind: 'arxiv',
    title: SAMPLE_PAPER_META.title,
    fileName: null,
    mimeType: 'application/pdf',
    url: 'https://arxiv.org/abs/2205.14135',
    arxivId: '2205.14135',
    doi: null,
    storagePath: null,
    pageCount: 12,
    createdAt: '2026-12-18T00:00:00.000Z',
  };

  const para = (sourceParagraphIndex: number, text: string, pageNumber: number) => ({
    sourceParagraphIndex,
    kind: 'text' as const,
    text,
    pageNumber,
    sentences: toSentencePairs(text),
  });

  const foldClaims = createBox({
    type: 'fold',
    id: I.foldClaims,
    workspaceId: ws.id,
    treeNodeId: I.stageClaims,
    payload: {
      title: 'IO-aware exact attention',
      sourceId: I.source,
      status: 'ready',
      levels: {
        takeaway: 'FlashAttention 用 tiling 减少 HBM 读写，在不近似的前提下加速 attention。',
        key: ['attention 的瓶颈是 HBM 的 IO，而不是 FLOPs', 'tiling 让计算留在 SRAM 里'],
      },
      paragraphs: [para(1, P[0], 1), para(2, P[1], 1), para(3, P[2], 2)],
      termOccurrences: [
        { entryId: I.termAttention, paragraphIndex: 0, start: P[0].indexOf('self-attention'), end: P[0].indexOf('self-attention') + 14, isFirstInPaper: true },
        { entryId: I.termHbm, paragraphIndex: 2, start: P[2].indexOf('HBM'), end: P[2].indexOf('HBM') + 3, isFirstInPaper: true },
      ],
      citationMentions: [{ paragraphIndex: 1, start: P[1].indexOf('[1]'), end: P[1].indexOf('[1]') + 3, referenceIndexes: [1] }],
    },
  });

  const foldMethod = createBox({
    type: 'fold',
    id: I.foldMethod,
    workspaceId: ws.id,
    treeNodeId: I.sectionTiling,
    payload: {
      title: 'Recomputation',
      sourceId: I.source,
      status: 'ready',
      levels: {
        takeaway: '反向传播时重算 attention，而不是存下 N×N 矩阵。',
        key: ['省显存', '多一点 FLOPs 换少很多 IO'],
      },
      paragraphs: [para(4, P[3], 2), para(5, P[4], 4)],
      termOccurrences: [],
      citationMentions: [{ paragraphIndex: 1, start: P[4].indexOf('[2]'), end: P[4].indexOf('[2]') + 3, referenceIndexes: [2] }],
      interactiveSuggestion: {
        reason: '重计算与显存的取舍适合用滑块演示',
        prompt: '用滑块调序列长度 N，对比存储与重算的显存占用',
        sourceFormulaOrText: 'N \\times N',
      },
    },
  });

  const figure = createBox({
    type: 'figure_table',
    id: I.figure,
    workspaceId: ws.id,
    homeId: I.foldMethod, // which speaks of "Fig. 1"
    payload: {
      kind: 'figure',
      label: 'Figure 1',
      sourceId: I.source,
      figureId: 'fig-1',
      imageUrl: `/api/sources/${I.source}/figures/fig-1`, // set by ingest when the parser extracted an image
      caption: 'FlashAttention speedup over PyTorch attention on GPT-2.',
      keyTakeawayZh: '在 GPT-2 上相对 PyTorch attention 有明显加速。',
      pageNumber: 2,
      status: 'ready',
    },
  });

  const citation = createBox({
    type: 'citation',
    id: I.citation,
    workspaceId: ws.id,
    homeId: I.foldMethod,
    payload: {
      citationKey: 'ref-2',
      referenceIndex: 2,
      paper: unverifiedPaper({
        title: 'Training deep nets with sublinear memory cost',
        authors: ['T. Chen'],
        year: 2016,
        venue: null,
        doi: null,
        arxivId: '1604.06174',
        url: null,
        abstract: null,
      }),
      status: 'ready',
    },
  });

  const qa = createBox({
    type: 'qa',
    id: I.qa,
    workspaceId: ws.id,
    homeId: I.foldClaims,
    payload: {
      quote: { text: 'IO-aware', sourceId: I.source, page: 1, rects: [{ x: 0.6, y: 0.34, w: 0.1, h: 0.02 }] },
      messages: [
        { id: 'm1', role: 'user', content: '为什么 IO 是瓶颈？', createdAt: '2026-12-18T00:00:00.000Z' },
        { id: 'm2', role: 'assistant', content: 'HBM 带宽远低于 SRAM。', createdAt: '2026-12-18T00:00:01.000Z' },
      ],
    },
  });

  const note = createBox({
    type: 'note',
    id: I.note,
    workspaceId: ws.id,
    homeId: I.foldClaims,
    payload: { markdownContent: '对比 [[Self-Attention]] 的标准实现', wikilinks: ['Self-Attention'] },
  });

  const interactive = createBox({
    type: 'interactive',
    id: I.interactive,
    workspaceId: ws.id,
    homeId: I.foldMethod,
    payload: {
      title: '显存占用随 N 变化',
      sourceFormulaOrText: 'N \\times N',
      prompt: '用滑块调 N',
      htmlBundle: '<!doctype html><html><head></head><body><input type="range"></body></html>',
      status: 'ready',
      contextBoxId: I.foldMethod,
    },
  });

  const edges = [
    createEdge({ id: 'edge_evidence', workspaceId: ws.id, sourceBoxId: I.figure, targetBoxId: I.foldClaims, relationType: 'supports_claim', label: '实验数据支撑' }),
    createEdge({ id: 'edge_cite', workspaceId: ws.id, sourceBoxId: I.foldClaims, targetBoxId: I.citation, relationType: 'citation_ref' }),
  ];

  const highlight = createBox({
    type: 'highlight',
    id: I.highlight,
    workspaceId: ws.id,
    payload: { quote: { text: 'a missing principle', sourceId: I.source, page: 1, rects: [{ x: 0.2, y: 0.3, w: 0.2, h: 0.02 }] }, color: 'yellow' },
  });

  const annotation = createBox({
    type: 'note',
    id: I.annotation,
    workspaceId: ws.id,
    page: { sourceId: I.source, page: 2, y: 0.4 },
    payload: {
      quote: { text: P[2].slice(0, 60), sourceId: I.source, page: 2, rects: [{ x: 0.1, y: 0.4, w: 0.8, h: 0.02 }] },
      colorTheme: 'blue',
      markdownContent: '和 [[KV-Cache]] 的思路有什么关系？',
      wikilinks: ['KV-Cache'],
    },
  });

  const region = createBox({
    type: 'note',
    id: I.region,
    workspaceId: ws.id,
    homeId: I.figure,
    payload: {
      quote: { text: '', sourceId: I.source, page: 2, rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.1 }], region: true },
      colorTheme: 'red',
      markdownContent: '这个对比基线是不是太弱？',
    },
  });

  return {
    workspace: ws,
    treeNodes,
    boxes: [foldClaims, foldMethod, figure, citation, qa, note, interactive, highlight, annotation, region],
    edges,
    sources: [source],
  };
}

/** Paper dictionary of the sample workspace: two terms (one mastered), one vocab word and one math symbol. */
export function makeSampleDictionary(): { entries: DictionaryEntry[]; links: PaperDictionaryLink[] } {
  const I = SAMPLE_IDS;
  const anchor = (boxId: string, paragraphIndex: number, sourceParagraphIndex: number, pageNumber: number) => ({
    workspaceId: SAMPLE_WS_ID,
    boxId,
    paragraphIndex,
    sourceParagraphIndex,
    pageNumber,
    quote: null,
  });
  const entries: DictionaryEntry[] = [
    createTermEntry({
      id: I.termAttention,
      canonicalTerm: 'Self-Attention',
      aliases: ['self-attention'],
      intuitionZh: '让序列里每个位置按相关度加权汇总所有位置的信息。',
      paperRoles: [{ workspaceId: SAMPLE_WS_ID, paperTitle: 'FlashAttention', roleZh: '被加速的对象' }],
      firstAnchor: anchor(I.foldClaims, 0, 1, 1),
      masteryStatus: 'learning',
    }),
    createTermEntry({
      id: I.termHbm,
      canonicalTerm: 'HBM',
      aliases: ['high bandwidth memory'],
      intuitionZh: 'GPU 上容量大但比 SRAM 慢的显存。',
      paperRoles: [{ workspaceId: SAMPLE_WS_ID, paperTitle: 'FlashAttention', roleZh: 'IO 瓶颈所在' }],
      firstAnchor: anchor(I.foldClaims, 2, 3, 2),
      masteryStatus: 'mastered',
    }),
    createVocabEntry({
      id: I.vocabIntractable,
      lemma: 'intractable',
      phonetic: '/ɪnˈtræktəbl/',
      contextualMeaningZh: '难以处理的（计算上不可行）',
      collocations: ['computationally intractable'],
      examples: [{ sentence: P[3], workspaceId: SAMPLE_WS_ID, paperTitle: 'FlashAttention', pageNumber: 2 }],
    }),
    createSymbolEntry({
      id: I.symbolN,
      workspaceId: SAMPLE_WS_ID,
      latexSymbol: 'N',
      meaningZh: '序列长度',
      dimensionsOrType: '\\mathbb{N}',
      definedAtAnchor: anchor(I.foldClaims, 0, 1, 1),
    }),
  ];
  const links: PaperDictionaryLink[] = [I.termAttention, I.termHbm, I.vocabIntractable].map((entryId) => ({
    workspaceId: SAMPLE_WS_ID,
    entryId,
    firstAnchor: null,
    addedBy: 'ai',
    createdAt: '2026-12-18T00:00:00.000Z',
  }));
  return { entries, links };
}

export function makeSampleReadNext(): ReadNextItem {
  return createReadNextItem({
    id: SAMPLE_IDS.readNext,
    workspaceId: SAMPLE_WS_ID,
    kind: 'paper',
    label: 'Training deep nets with sublinear memory cost',
    reason: '重计算思路的来源',
    referenceIndex: 2,
    paper: unverifiedPaper({
      title: 'Training deep nets with sublinear memory cost',
      authors: ['T. Chen'],
      year: 2016,
      venue: null,
      doi: null,
      arxivId: '1604.06174',
      url: null,
      abstract: null,
    }),
    createdAt: '2026-12-18T00:00:00.000Z',
  });
}
