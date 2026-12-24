import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CanvasBoxSchema,
  FoldLevelsOutputSchema,
  CollectClassificationSchema,
  CreateWorkspaceBodySchema,
  DictionaryEntrySchema,
  DictionaryExtractionSchema,
  JsonExtractionError,
  LibraryLayoutSchema,
  OpenPaperBodySchema,
  SkeletonOutputSchema,
  WorkspaceSchema,
  WorkspaceSnapshotSchema,
  extractAndValidateJson,
} from '../../src/shared/schemas';
import { BOX_TYPES } from '../../src/shared/types';
import { createBox, redactKey } from '../../src/shared/factories';
import { makeSampleDictionary, makeSampleSnapshot } from '../helpers/sampleSnapshot';

describe('extractAndValidateJson', () => {
  const skeleton = {
    title: 'FlashAttention',
    stages: [
      { stage: 'problem', nodes: [{ title: 'Attention 太慢', paragraphRange: [0, 1] }] },
      {
        stage: 'method',
        takeaway: '作者怎么做',
        nodes: [
          {
            title: 'Tiling',
            paragraphRange: [2, 4],
            takeaway: '先分块',
            children: [{ title: '重计算', paragraphRange: [4, 4], children: [{ title: '代价', paragraphRange: [4, 4] }] }],
          },
        ],
      },
    ],
  };

  it('parses JSON wrapped in ```json fences with surrounding prose', () => {
    const raw = `好的，下面是论证脉络：\n\n\`\`\`json\n${JSON.stringify(skeleton, null, 2)}\n\`\`\`\n\n希望对你有帮助。`;
    const out = extractAndValidateJson(raw, SkeletonOutputSchema);
    expect(out.stages[1].stage).toBe('method');
    expect(out).toEqual(skeleton);
  });

  it('parses bare JSON with prose, braces inside strings and trailing commas', () => {
    const raw = `Here: {"takeaway":"把计算留在 {SRAM}","key":["减少 HBM IO",],"interactiveSuggestion":null,} done`;
    const out = extractAndValidateJson(raw, FoldLevelsOutputSchema);
    expect(out.takeaway).toBe('把计算留在 {SRAM}');
    expect(out.key).toEqual(['减少 HBM IO']);
  });

  it('validates the collect classification and dictionary extraction outputs', () => {
    const term = extractAndValidateJson(
      '{"kind":"domain_term","canonicalTerm":"Classifier-Free Guidance","intuitionZh":"…","roleInPaperZh":"…"}',
      CollectClassificationSchema,
    );
    expect(term.kind === 'domain_term' && term.aliases).toEqual([]);
    const dict = extractAndValidateJson('{"terms":[],"symbols":[{"latexSymbol":"z_t","meaningZh":"时刻 t 的隐变量"}]}', DictionaryExtractionSchema);
    expect(dict.symbols[0].latexSymbol).toBe('z_t');
  });

  it('throws JsonExtractionError when there is no JSON or validation fails', () => {
    expect(() => extractAndValidateJson('no json here', SkeletonOutputSchema)).toThrow(JsonExtractionError);
    try {
      extractAndValidateJson('```json\n{"title":"x","stages":[]}\n```', SkeletonOutputSchema);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(JsonExtractionError);
      expect((e as JsonExtractionError).code).toBe('INVALID_MODEL_JSON');
    }
  });
});

describe('canvas schemas', () => {
  it('a card the user made wider or narrower keeps that width; one without is read as before', () => {
    const wide = createBox({ type: 'fold', workspaceId: 'ws1', payload: { width: 412 } });
    const plain = createBox({ type: 'fold', workspaceId: 'ws1' });
    expect(CanvasBoxSchema.parse(wide)).toEqual(wide);
    expect(CanvasBoxSchema.parse(plain)).toEqual(plain);
    expect('width' in plain.payload).toBe(false);
    expect(CanvasBoxSchema.safeParse({ ...wide, payload: { ...wide.payload, width: -3 } }).success).toBe(false);
  });

  it('accepts every one of the box types (discriminated union)', () => {
    for (const type of BOX_TYPES) {
      const box = createBox({ type, workspaceId: 'ws1' });
      expect(CanvasBoxSchema.safeParse(box).success, type).toBe(true);
    }
  });

  it('rejects a payload that does not match its type', () => {
    const note = createBox({ type: 'note', workspaceId: 'ws1' });
    const bad = { ...note, type: 'fold' };
    expect(CanvasBoxSchema.safeParse(bad).success).toBe(false);
  });

  it('a card names its section, what was added to it names the card and the page it is for', () => {
    const card = createBox({ type: 'fold', workspaceId: 'ws1', treeNodeId: 'n1', payload: { pages: [3, 4] } });
    const note = createBox({ type: 'note', workspaceId: 'ws1', homeId: card.id });
    const onPage = createBox({ type: 'note', workspaceId: 'ws1', page: { sourceId: 'src', page: 13, y: 0.25 } });
    expect([card, note, onPage].map((b) => CanvasBoxSchema.parse(b))).toEqual([card, note, onPage]);
    expect([card, note].map((b) => Object.keys(b).sort())).toEqual([['id', 'payload', 'treeNodeId', 'type', 'workspaceId'], ['homeId', 'id', 'page', 'payload', 'type', 'workspaceId']]);
    expect([note.page, onPage.homeId]).toEqual([null, null]);
  });

  it('takes a document with its three views and where each was left, and no other view or level', () => {
    const { workspace } = makeSampleSnapshot();
    const left = { ...workspace, view: 'nested', views: { ...workspace.views, nested: { level: 'takeaway', viewport: { x: 1, y: 2, zoom: 0.5 } } } };
    expect(WorkspaceSchema.parse(left)).toEqual(left);
    expect(WorkspaceSchema.safeParse({ ...workspace, view: 'mindmap' }).success).toBe(false);
    expect(WorkspaceSchema.safeParse({ ...workspace, views: { ...workspace.views, read: { ...workspace.views.read, level: 'brief' } } }).success).toBe(false);
  });

  it('validates dictionary entries of every kind', () => {
    for (const e of makeSampleDictionary().entries) expect(DictionaryEntrySchema.safeParse(e).success, e.kind).toBe(true);
    const bad = { ...makeSampleDictionary().entries[0], masteryStatus: 'known' };
    expect(DictionaryEntrySchema.safeParse(bad).success).toBe(false);
  });

  it('validates the shared sample snapshot', () => {
    const result = WorkspaceSnapshotSchema.safeParse(makeSampleSnapshot());
    expect(result.success).toBe(true);
  });

  it('redacts keys to the last 4 chars', () => {
    expect(redactKey('sk-or-v1-123456abcd')).toBe('****abcd');
    expect(redactKey('abc')).toBe('****');
    expect(redactKey(undefined)).toBeUndefined();
  });
});

describe('smartkit-tokens.css', () => {
  const css = readFileSync(resolve(__dirname, '../../src/web/styles/smartkit-tokens.css'), 'utf8');

  it('contains SmartKit neutral colors', () => {
    for (const hex of ['#F8F9FB', '#111316', '#37352F', '#416FA2', '#FFFFFF', '#24272C', '#3D5066', '#B1D1F4']) {
      expect(css).toContain(hex);
    }
  });

  it('defines all 9 color families x 8 steps', () => {
    for (const family of ['gray', 'blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple']) {
      expect(css).toContain(`--sk-${family}-`);
      for (const step of ['surface', 'soft', 'mid', 'strong', 'solid', 'text', 'deep', 'on']) {
        expect(css).toContain(`--sk-${family}-${step}:`);
      }
    }
  });

  it('defines the six font sizes, radii and motion curve', () => {
    for (const size of ['34px', '22px', '15px', '13px', '12px', '11px']) expect(css).toContain(size);
    for (const r of ['24px', '16px', '12px', '10px', '9999px', '44px']) expect(css).toContain(r);
    expect(css).toContain('cubic-bezier(0.32, 0.72, 0, 1)');
    expect(css).toContain('blur(20px)');
  });
});

describe('the document sidebar: what is stored and what is asked', () => {
  const workspace = () => makeSampleSnapshot().workspace;

  it('keeps the mark that the user named a document, through a save of the canvas', () => {
    expect(WorkspaceSchema.parse({ ...workspace(), titleSetByUser: true }).titleSetByUser).toBe(true);
    const snapshot = makeSampleSnapshot();
    const saved = WorkspaceSnapshotSchema.parse({ ...snapshot, workspace: { ...snapshot.workspace, titleSetByUser: true } });
    expect(saved.workspace.titleSetByUser).toBe(true);
  });

  it('takes a document that was never named by the user', () => {
    expect(WorkspaceSchema.parse(workspace()).titleSetByUser).toBeUndefined();
  });

  it('takes an arrangement with folders inside folders', () => {
    const layout = [
      { kind: 'document', id: 'ws_a' },
      { kind: 'folder', id: 'fld_1', name: 'Transformer 系列', children: [{ kind: 'document', id: 'ws_b' }, { kind: 'folder', id: 'fld_2', name: '还没读的', children: [] }] },
    ];
    expect(LibraryLayoutSchema.parse(layout)).toEqual(layout);
  });

  it('refuses a folder without a name and an entry that is neither folder nor document', () => {
    expect(LibraryLayoutSchema.safeParse([{ kind: 'folder', id: 'fld_1', name: '  ', children: [] }]).success).toBe(false);
    expect(LibraryLayoutSchema.safeParse([{ kind: 'file', id: 'x' }]).success).toBe(false);
    expect(LibraryLayoutSchema.safeParse([{ kind: 'folder', id: 'fld_1', name: 'a'.repeat(201), children: [] }]).success).toBe(false);
  });

  it('trims the name of a new document and refuses one that is only spaces', () => {
    expect(CreateWorkspaceBodySchema.parse({ title: '  A  ' })).toEqual({ title: 'A' });
    expect(CreateWorkspaceBodySchema.safeParse({ title: '   ' }).success).toBe(false);
    expect(CreateWorkspaceBodySchema.parse({ title: 'A', parentFolderId: null })).toEqual({ title: 'A', parentFolderId: null });
    expect(CreateWorkspaceBodySchema.parse({ title: 'A', parentFolderId: 'fld_1' }).parentFolderId).toBe('fld_1');
    expect(CreateWorkspaceBodySchema.safeParse({ title: 'A', parentFolderId: '' }).success).toBe(false);
  });

  it('lets a paper be opened into a folder', () => {
    expect(OpenPaperBodySchema.parse({ input: '2205.14135', parentFolderId: 'fld_1' })).toEqual({ input: '2205.14135', parentFolderId: 'fld_1' });
    expect(OpenPaperBodySchema.parse({ input: '2205.14135' })).toEqual({ input: '2205.14135' });
  });
});
