import { describe, expect, it } from 'vitest';
import { cardsOf, outlineOf } from '../../src/shared/outline';
import { WorkspaceSnapshotSchema } from '../../src/shared/schemas';
import { upgradeSnapshot, type OldBox, type OldSnapshot } from '../../src/shared/upgrade';

const ws = 'ws_old';
const FOLD = {
  title: '', sourceId: 'src', stage: 'method', levels: { topic: '', takeaway: '', key: [], brief: '' }, activeLevelOverride: 'key', bilingualMode: 'en_only',
  paragraphs: [{ sourceParagraphIndex: 0, kind: 'text', text: 'The words.', pageNumber: 1, sentences: [] }], termOccurrences: [], citationMentions: [],
  highlights: [], annotations: [], userEdited: false, status: 'ready', interactiveSuggestion: null,
};
const META = { title: 'Cited', authors: [], year: null, venue: null, doi: null, arxivId: null, url: null, abstract: null };
const PAYLOAD: Record<string, object> = {
  fold: FOLD,
  group: { title: '', stageKind: 'method', color: 'teal', treeNodeId: null, collapsed: false },
  figure_table: {
    kind: 'figure', label: 'Fig. 1', sourceId: 'src', figureId: 'fig-1', imageUrl: null, structuredData: null, caption: '', keyTakeawayZh: '', pageNumber: null, cropRect: null,
    highlights: [], annotations: [], status: 'ready',
  },
  citation: {
    citationKey: 'ref-1', referenceIndex: 1, abstract: null, comparisonWithCurrentZh: '', status: 'ready',
    paper: { meta: META, verificationStatus: 'unverified_context_only', retracted: false, correctionNotice: null, matchedBy: null, citationCount: null, fetchedAt: '' },
  },
  note: { markdownContent: '', colorTheme: 'yellow', wikilinks: [], tags: [] },
  qa: { sourceAnchor: null, parentQABoxId: null, messages: [], foldSummary: null, status: 'ready' },
  interactive: { title: '', sourceFormulaOrText: '', prompt: '', htmlBundle: '', revisionHistory: [], status: 'idle', lastRuntimeError: null, contextBoxId: null },
};

/** A box as it was stored before the three views: with a place and a size of its own. */
const box = (type: string, id: string, [x, y]: [number, number], payload: object = {}, more: object = {}) =>
  ({
    id, workspaceId: ws, type, position: { x, y }, size: { w: 420, h: 260 }, parentGroupId: null, treeNodeId: null, collapsed: false, hidden: false, zIndex: 1,
    payload: { ...PAYLOAD[type], ...payload }, ...more,
  }) as unknown as OldBox;
const words = (text: string) => ({ paragraphs: [{ sourceParagraphIndex: 0, kind: 'text', text, pageNumber: 1, sentences: [] }] });
const card = (title: string, at: [number, number], text = 'The words.', more: object = {}) => box('fold', title, at, { title, ...words(text) }, { treeNodeId: `n ${title}`, ...more });
const node = (title: string, parent: string | null = null, linkedBoxIds: string[] = []) =>
  ({ id: `n ${title}`, workspaceId: ws, parentId: parent && `n ${parent}`, level: 'section', stage: 'method' as const, title, order: 0, linkedBoxIds });
const line = (from: string, to: string, relationType: string, label: string | null = null) => ({ id: `${from}→${to}`, workspaceId: ws, sourceBoxId: from, targetBoxId: to, relationType, label });

const old = (parts: Partial<OldSnapshot>): OldSnapshot => ({
  workspace: {
    id: ws, title: '旧论文', paper: null, treeRootId: null, activeViewPreset: 'review', globalFoldLevel: 'key', bilingualGlobal: true, viewport: { x: 5, y: 6, zoom: 2 },
    titleSetByUser: true, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z',
  },
  treeNodes: [], boxes: [], edges: [], pdfMarks: [], sources: [], ...parts,
});

const homeOf = (o: OldSnapshot, id: string) => cardsOf(outlineOf(upgradeSnapshot(o))).find((c) => c.extras.some((e) => e.id === id))?.box.id ?? null;

describe('a paper from before the three views', () => {
  it('opens in 通读, every view with the text it starts with', () => {
    expect(upgradeSnapshot(old({})).workspace).toEqual({
      id: ws, title: '旧论文', paper: null, view: 'read', bilingualGlobal: true, titleSetByUser: true,
      views: {
        read: { level: 'full', viewport: null },
        nested: { level: 'takeaway', viewport: null },
        tree: { level: 'topic', viewport: null },
      },
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z',
    });
  });

  it('has nothing left that is not stored any more', () => {
    const up = upgradeSnapshot(old({ treeNodes: [node('A', null, ['A'])], boxes: [card('A', [0, 0]), box('note', 'note', [0, 300]), box('figure_table', 'fig', [0, 600]), box('group', 'g', [0, 0])] }));
    expect(WorkspaceSnapshotSchema.parse(up)).toEqual(up);
    expect(up.boxes.map((b) => Object.keys(b).sort())).toEqual([['id', 'payload', 'treeNodeId', 'type', 'workspaceId'], ...Array(2).fill(['homeId', 'id', 'page', 'payload', 'type', 'workspaceId'])]);
    for (const gone of ['activeLevelOverride', 'stage']) expect(up.boxes[0].payload).not.toHaveProperty(gone);
    expect(Object.keys(up.treeNodes[0]).sort()).toEqual(['id', 'order', 'parentId', 'stage', 'title', 'workspaceId']);
  });

  it('says of a stage which of the five it is, and of nothing in it: that is where it stands', () => {
    const up = upgradeSnapshot(old({ treeNodes: [node('方法'), node('Tiling', '方法')] }));
    expect(up.treeNodes.map((n) => [n.title, n.stage])).toEqual([['方法', 'method'], ['Tiling', null]]);
  });

  it('gives a stage the name the user had written on its frame', () => {
    const up = upgradeSnapshot(old({
      treeNodes: [node('方法架构与推导'), node('实验证据与消融')],
      boxes: [box('group', 'g1', [0, 0], { title: '怎么做的', treeNodeId: 'n 方法架构与推导' }), box('group', 'g2', [0, 900], { title: ' ', treeNodeId: 'n 实验证据与消融' })],
    }));
    expect(up.treeNodes.map((n) => n.title)).toEqual(['怎么做的', '实验证据与消融']);
  });

  it('puts a card that only its section lists into that section', () => {
    const up = upgradeSnapshot(old({ treeNodes: [node('A', null, ['g', 'A'])], boxes: [card('A', [0, 0], '', { treeNodeId: null })] }));
    expect(up.boxes[0]).toMatchObject({ id: 'A', treeNodeId: 'n A' });
  });

});

describe('the short version of a card', () => {
  const brief = { levels: { topic: '', takeaway: '一句话', key: ['要点'], brief: '自己改写的 [[一段]]' } };

  it('is gone, as nothing shows it any more', () => {
    const up = upgradeSnapshot(old({ boxes: [box('fold', 'A', [0, 0], brief)] }));
    expect(up.boxes).toHaveLength(1);
    expect(up.boxes[0]).toMatchObject({ payload: { levels: { takeaway: '一句话', key: ['要点'] } } });
    expect((up.boxes[0].payload as { levels: object }).levels).not.toHaveProperty('brief');
  });

  it('is kept as a note where the user had edited the card', () => {
    const up = upgradeSnapshot(old({ boxes: [box('fold', 'A', [0, 0], { ...brief, userEdited: true })] }));
    expect(up.boxes[1]).toMatchObject({ type: 'note', homeId: 'A', payload: { markdownContent: '自己改写的 [[一段]]', wikilinks: ['一段'] } });
  });
});

describe('what the user had marked in the words of a card', () => {
  const paragraphs = [
    { sourceParagraphIndex: 0, kind: 'text', text: 'We propose a tactile policy.', pageNumber: 2, sentences: [] },
    { sourceParagraphIndex: 1, kind: 'text', text: 'No page is known of this.', pageNumber: null, sentences: [] },
  ];
  const range = (paragraphIndex: number, start: number, end: number) => ({ paragraphIndex, start, end });
  const highlight = (id: string, at: object, color = 'yellow', semantic: string | null = null) => ({ id, range: at, quotedText: '', semantic, color, createdAt: '' });
  const annotation = (id: string, text: string, at: { highlightId?: string; range?: object | null }) => ({ id, text, highlightId: null, range: null, wikilinks: [], createdAt: '', ...at });
  const marked = (highlights: object[], annotations: object[] = [], more: object = {}) => {
    const up = upgradeSnapshot(old({ treeNodes: [node('A')], boxes: [box('fold', 'A', [0, 0], { title: 'A', paragraphs, highlights, annotations, ...more }, { treeNodeId: 'n A' })] }));
    expect(WorkspaceSnapshotSchema.parse(up)).toEqual(up); // nothing of it is in the card any more
    return up.boxes.slice(1);
  };
  const tactile = { text: 'tactile', sourceId: 'src', page: 2, rects: [], before: 'We propose a ', after: ' policy.' };

  it('is on its page now, to be found there, in the colour of what it means', () => {
    expect(marked([highlight('h', range(0, 13, 20), 'blue', 'method')])).toEqual([{ id: 'h', workspaceId: ws, type: 'highlight', payload: { quote: tactile, color: 'blue' } }]);
    expect(marked([highlight('h', range(0, 13, 20), 'purple', 'claim')])).toMatchObject([{ payload: { color: 'yellow' } }]);
  });

  it('stays in the words of the card where there are no pages', () => {
    expect(marked([highlight('h', range(1, 3, 7))])).toMatchObject([{ payload: { quote: { text: 'page', boxId: 'A', ranges: [range(1, 3, 7)] } } }]);
    expect(marked([highlight('h', range(0, 13, 20))], [], { sourceId: null })).toMatchObject([{ payload: { quote: { boxId: 'A', ranges: [range(0, 13, 20)] } } }]);
  });

  it('what was written to a highlight is a note on those words now, in the colour of the highlight', () => {
    const boxes = marked([highlight('h', range(0, 13, 20), 'red', 'critique')], [annotation('a', '和 [[HBM]] 有关', { highlightId: 'h' }), annotation('b', '再看一遍', { highlightId: 'h' })]);
    expect(boxes).toMatchObject(['和 [[HBM]] 有关', '再看一遍'].map((markdownContent) => ({ type: 'note', homeId: 'A', page: null, payload: { markdownContent, colorTheme: 'red', quote: tactile } })));
    expect(boxes.map((b) => [b.id, 'wikilinks' in b.payload && b.payload.wikilinks])).toEqual([['a', ['HBM']], ['b', []]]);
  });

  it('what was written to other words, or to the card, is a note as well; on words it is orange, as it was', () => {
    const boxes = marked([], [annotation('a', '记住', { range: range(0, 13, 20) }), annotation('b', '整张卡的话', {}), annotation('c', '原来的高亮没了', { highlightId: 'gone' })]);
    expect(boxes).toMatchObject([{ id: 'a', payload: { markdownContent: '记住', colorTheme: 'orange', quote: tactile } }, { id: 'b', homeId: 'A' }, { id: 'c', homeId: 'A' }]);
    expect(boxes.slice(1).map((b) => 'quote' in b.payload)).toEqual([false, false]);
  });

  it('what was marked in the caption of a figure is on the page of the figure, or stays in the caption', () => {
    const figure = (pageNumber: number | null) => {
      const up = upgradeSnapshot(old({ boxes: [card('A', [0, 0]), box('figure_table', 'fig', [0, 300], { caption: 'A tactile sensor.', pageNumber, highlights: [highlight('h', range(0, 2, 9))], annotations: [annotation('a', '便宜', { range: range(0, 10, 16) })] })] }));
      expect(WorkspaceSnapshotSchema.parse(up)).toEqual(up);
      return up.boxes.slice(2);
    };
    expect(figure(4)).toMatchObject([
      { id: 'h', payload: { quote: { text: 'tactile', sourceId: 'src', page: 4, rects: [], before: 'A ', after: ' sensor.' } } },
      { id: 'a', homeId: 'fig', payload: { quote: { text: 'sensor', page: 4 } } },
    ]);
    expect(figure(null)).toMatchObject([{ payload: { quote: { text: 'tactile', boxId: 'fig', ranges: [range(0, 2, 9)] } } }, { homeId: 'fig' }]);
  });
});

describe('what the user had marked on the pages of the PDF', () => {
  const rects = [{ x: 0.1, y: 0.4, w: 0.3, h: 0.02 }];
  const mark = (more: object) => ({
    id: 'm', workspaceId: ws, sourceId: 'src', pageNumber: 3, kind: 'text', rects, quotedText: 'a tactile policy', semantic: 'evidence', color: 'green', note: '', wikilinks: [],
    linkedBoxId: null, linkedParagraphIndex: null, createdAt: '', ...more,
  }) as OldSnapshot['pdfMarks'][number];
  const marked = (more: object) => {
    const up = upgradeSnapshot(old({ treeNodes: [node('A')], boxes: [card('A', [0, 0]), box('figure_table', 'fig', [0, 300]), box('note', 'note', [0, 600])], pdfMarks: [mark(more)] }));
    expect(WorkspaceSnapshotSchema.parse(up)).toEqual(up);
    return up.boxes.slice(3);
  };

  it('is a highlight, where it was', () => {
    expect(marked({})).toEqual([{ id: 'm', workspaceId: ws, type: 'highlight', payload: { quote: { text: 'a tactile policy', sourceId: 'src', page: 3, rects }, color: 'green' } }]);
  });

  it('with words of the user it is a note beside it, with the card or figure it was linked to', () => {
    const payload = { markdownContent: '和 [[Tiling]] 有关', wikilinks: ['Tiling'], colorTheme: 'green', quote: { text: 'a tactile policy', sourceId: 'src', page: 3, rects } };
    const page = { sourceId: 'src', page: 3, y: 0.4 };
    expect(marked({ note: '和 [[Tiling]] 有关', linkedBoxId: 'fig' })).toMatchObject([{ id: 'm', type: 'note', homeId: 'fig', page, payload }]);
    for (const linkedBoxId of [null, 'gone', 'note']) expect(marked({ note: '和 [[Tiling]] 有关', linkedBoxId })).toMatchObject([{ homeId: null, page, payload }]);
  });

  it('a frame around something stays one', () => {
    expect(marked({ kind: 'rect', quotedText: '', semantic: null, color: 'pink' })).toMatchObject([{ payload: { quote: { text: '', page: 3, rects, region: true }, color: 'pink' } }]);
  });
});

describe('the figures', () => {
  const tree = { treeNodes: [node('A'), node('B'), node('C')] };

  it('stand with the card that speaks of them, and keep their lines to what they prove', () => {
    const up = upgradeSnapshot(old({
      ...tree,
      boxes: [card('A', [0, 0]), card('B', [0, 900], 'As Fig. 1 shows.'), box('figure_table', 'fig', [0, 100])],
      edges: [line('fig', 'A', 'supports_claim', '实验数据支撑'), line('fig', 'B', 'ablation_proof', '消融印证')],
    }));
    expect(up.boxes.find((b) => b.id === 'fig')).toMatchObject({ homeId: 'B' });
    expect(up.edges.map((e) => [e.sourceBoxId, e.targetBoxId, e.relationType])).toEqual([['fig', 'A', 'supports_claim'], ['fig', 'B', 'ablation_proof']]);
  });

  it('that nobody speaks of stand with a card they prove, or else with the nearest', () => {
    const boxes = [card('A', [0, 0]), card('B', [0, 900]), box('figure_table', 'fig', [0, 100])];
    expect(homeOf(old({ ...tree, boxes, edges: [line('fig', 'B', 'supports_claim')] }), 'fig')).toBe('B');
    expect(homeOf(old({ ...tree, boxes }), 'fig')).toBe('A');
  });
});

describe('what the user had added', () => {
  const tree = { treeNodes: [node('A'), node('B')] };
  const cards = [card('A', [0, 0]), card('B', [0, 2000], 'As Fig. 1 shows.')];

  it('stands with what it was made for', () => {
    const up = upgradeSnapshot(old({
      ...tree,
      boxes: [
        ...cards,
        box('figure_table', 'fig', [0, 0]),
        box('qa', 'question', [0, 0], { sourceAnchor: { boxId: 'B', quotedText: '' } }),
        box('qa', 'follow-up', [0, 0], { parentQABoxId: 'question' }),
        box('qa', 'about the figure', [0, 0], { sourceAnchor: { boxId: 'fig', quotedText: '' } }),
        box('interactive', 'demo', [0, 0], { contextBoxId: 'B' }),
        box('citation', 'cited', [0, 0]),
      ],
      edges: [line('B', 'cited', 'citation_ref')],
    }));
    const homes = Object.fromEntries(up.boxes.flatMap((b) => ('homeId' in b ? [[b.id, b.homeId]] : [])));
    expect(homes).toEqual({ fig: 'B', question: 'B', 'follow-up': 'B', 'about the figure': 'fig', demo: 'B', cited: 'B' });
  });

  it('a question knows the words it was asked about', () => {
    const asked = (sourceAnchor: object | null) => {
      const up = upgradeSnapshot(old({ ...tree, boxes: [...cards, box('qa', 'question', [0, 0], { sourceAnchor })] }));
      expect(WorkspaceSnapshotSchema.parse(up)).toEqual(up);
      return up.boxes[2].payload;
    };
    expect(asked({ boxId: 'B', quotedText: 'Fig. 1' })).toEqual({
      quote: { text: 'Fig. 1', sourceId: 'src', page: 1, rects: [], before: 'As ', after: ' shows.' }, parentQABoxId: null, messages: [], foldSummary: null, status: 'ready',
    });
    expect(asked({ boxId: 'B', quotedText: 'what it does not say' })).toMatchObject({ quote: { text: 'what it does not say', boxId: 'B', ranges: [] } });
    for (const none of [{ boxId: 'B', quotedText: '' }, null]) expect(asked(none)).not.toHaveProperty('quote');
  });

  it('stands with the card it had a line to', () => {
    expect(homeOf(old({ ...tree, boxes: [...cards, box('note', 'note', [0, 0])], edges: [line('note', 'B', 'custom')] }), 'note')).toBe('B');
  });

  it('else with the card it lay nearest to', () => {
    const o = old({ ...tree, boxes: [...cards, box('note', 'high', [460, 100]), box('note', 'low', [0, 1500]), box('note', 'far', [5000, 2300])] });
    expect(['high', 'low', 'far'].map((id) => homeOf(o, id))).toEqual(['A', 'B', 'B']);
  });

  it('is kept when there is no card at all', () => {
    expect(upgradeSnapshot(old({ boxes: [box('note', 'note', [0, 0])] })).boxes).toMatchObject([{ id: 'note', homeId: null }]);
  });
});

describe('its lines', () => {
  const parts = {
    treeNodes: [node('A'), node('B')],
    boxes: [card('A', [0, 0]), card('B', [0, 2000]), box('note', 'note', [0, 260]), box('interactive', 'demo', [0, 520], { contextBoxId: 'A' }), box('citation', 'cited', [0, 700]), box('group', 'g', [0, 0])],
  };
  const lines = (edges: OldSnapshot['edges']) => upgradeSnapshot(old({ ...parts, edges })).edges.map((e) => [e.sourceBoxId, e.targetBoxId, e.relationType, e.label]);

  it('between two cards stay as the user named them', () => {
    expect(lines([line('A', 'B', 'custom', '推出')])).toEqual([['A', 'B', 'custom', '推出']]);
  });

  it('that only showed where something belongs are gone', () => {
    expect(lines([
      line('A', 'B', 'hierarchy'), line('A', 'B', 'qa_branch'), line('A', 'note', 'custom'), line('A', 'demo', 'custom', '互动演示'), line('g', 'B', 'custom'), line('A', 'gone', 'custom'),
      line('A', 'cited', 'citation_ref'),
    ])).toEqual([]);
  });

  it('from a second card that cites the same paper stay', () => {
    expect(lines([line('A', 'cited', 'citation_ref'), line('B', 'cited', 'citation_ref')])).toEqual([['B', 'cited', 'citation_ref', null]]);
  });

  it('from a note to another card start at the card the note stands with', () => {
    expect(lines([line('A', 'note', 'custom'), line('note', 'B', 'custom', '见这里')])).toEqual([['A', 'B', 'custom', '见这里']]);
  });
});
