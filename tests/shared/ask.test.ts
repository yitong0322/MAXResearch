import { describe, expect, it } from 'vitest';
import { answerContent, citedOnly, mostCitedPage, readAnswer, sourcesOf, type AskAnswer, type AskExcerpt, type AskRecord, type AskScope } from '../../src/shared/ask';
import { createBox, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import { WorkspaceSnapshotSchema } from '../../src/shared/schemas';
import type { WorkspaceSnapshot } from '../../src/shared/types';

const excerpt = (page: number | null, text: string, documentId = 'ws'): AskExcerpt => ({ documentId, sourceId: page === null ? null : 'src', page, text });

describe('an answer as the model writes it', () => {
  it('is a sentence for each line, each with the excerpts it comes from', () => {
    const { said, outside } = readAnswer('Highway Networks 用 gating 调节信息流。[#1]\nPlain networks 越深越难优化。[#2][#3]', 3);
    expect(said).toEqual([
      { text: 'Highway Networks 用 gating 调节信息流。', from: [0] },
      { text: 'Plain networks 越深越难优化。', from: [1, 2] },
    ]);
    expect(outside).toEqual([]);
  });

  it('knows the ways a model writes its numbers, and leaves out those there are no excerpts for', () => {
    expect(readAnswer('A is B [#1, #2].', 3).said).toEqual([{ text: 'A is B.', from: [0, 1] }]);
    expect(readAnswer('A 是 B。【#2】【#2】', 3).said).toEqual([{ text: 'A 是 B。', from: [1] }]);
    expect(readAnswer('A is B. [#4][#0][#3]', 3).said).toEqual([{ text: 'A is B.', from: [2] }]);
    expect(readAnswer('A is B. [#1，3]', 3).said).toEqual([{ text: 'A is B.', from: [0, 2] }]);
  });

  it('does not take the reference marks of the paper itself for its sources', () => {
    expect(readAnswer('它沿用了 LSTM 的 gating [2]。[#1]', 3).said).toEqual([{ text: '它沿用了 LSTM 的 gating [2]。', from: [0] }]);
  });

  it('ends a Chinese sentence with a Chinese full stop', () => {
    expect(readAnswer('收敛更快.[#1]\nIt converges.[#1]\n收敛到 0.5.[#1]', 1).said.map((s) => s.text)).toEqual(['收敛更快。', 'It converges.', '收敛到 0.5.']);
  });

  it('cuts a line into its sentences where each has its own numbers', () => {
    expect(readAnswer('A 是 X。[#1] B 是 Y。[#2]', 2).said).toEqual([
      { text: 'A 是 X。', from: [0] },
      { text: 'B 是 Y。', from: [1] },
    ]);
    expect(readAnswer('A is X [#1]. B is Y [#2].', 2).said).toEqual([
      { text: 'A is X.', from: [0] },
      { text: 'B is Y.', from: [1] },
    ]);
  });

  it('keeps apart what the paper does not say', () => {
    const { said, outside } = readAnswer('论文只用了 SGD with momentum。[#1]\n<outside>\n- Adam 也常用。\n- Residual connection 可以看成 gate 恒开。[#1]\n</outside>', 1);
    expect(said).toEqual([{ text: '论文只用了 SGD with momentum。', from: [0] }]);
    expect(outside).toEqual(['Adam 也常用。', 'Residual connection 可以看成 gate 恒开。']);
  });

  it('also where the model names that part in words, or puts it on the same line', () => {
    expect(readAnswer('A. [#1]\n**论文外补充：**\nB.', 1).outside).toEqual(['B.']);
    expect(readAnswer('A. [#1]\nBeyond the paper:\nB.', 1).outside).toEqual(['B.']);
    expect(readAnswer('A. [#1]\n<outside> B.', 1).outside).toEqual(['B.']);
  });

  it('without bullets, numbers of a list, fences and empty lines; numbers alone on a line go with the line before', () => {
    expect(readAnswer('```\n- A.\n\n2. B.\n[#2]\n```', 2).said).toEqual([
      { text: 'A.', from: [] },
      { text: 'B.', from: [1] },
    ]);
  });

  it('while it comes, numbers and the sign of the other part not yet whole are not shown', () => {
    expect(readAnswer('A 是 X。[', 2, true).said).toEqual([{ text: 'A 是 X。', from: [] }]);
    expect(readAnswer('A 是 X。[#1', 2, true).said).toEqual([{ text: 'A 是 X。', from: [] }]);
    expect(readAnswer('A 是 X。[#1][#', 2, true).said).toEqual([{ text: 'A 是 X。', from: [0] }]);
    expect(readAnswer('A. [#1]\n<outs', 2, true)).toEqual({ said: [{ text: 'A.', from: [0] }], outside: [] });
  });
});

describe('what is kept of an answer', () => {
  it('only the excerpts it names, numbered anew', () => {
    const answer: AskAnswer = {
      excerpts: [excerpt(1, 'a'), excerpt(2, 'b'), excerpt(3, 'c'), excerpt(4, 'd')],
      said: [{ text: 'x', from: [3] }, { text: 'y', from: [1, 3] }],
      outside: ['z'],
    };
    expect(citedOnly(answer)).toEqual({
      excerpts: [excerpt(2, 'b'), excerpt(4, 'd')],
      said: [{ text: 'x', from: [1] }, { text: 'y', from: [0, 1] }],
      outside: ['z'],
    });
  });
});

describe('the sources of a sentence', () => {
  const one: AskScope = { documentIds: ['ws'], sectionId: null };
  const answer: AskAnswer = {
    excerpts: [excerpt(14, 'a'), excerpt(14, 'b'), excerpt(15, 'c'), excerpt(null, 'd'), excerpt(3, 'e', 'other')],
    said: [],
    outside: [],
  };

  it('are its pages, each once with all its words', () => {
    expect(sourcesOf([2, 0, 1], answer, one)).toEqual([
      { key: 'ws src 14', label: 'P.14', excerpts: [answer.excerpts[0], answer.excerpts[1]] },
      { key: 'ws src 15', label: 'P.15', excerpts: [answer.excerpts[2]] },
    ]);
  });

  it('or the original where it has no pages; with several papers, which one', () => {
    expect(sourcesOf([3], answer, one).map((s) => s.label)).toEqual(['原文']);
    const several: AskScope = { documentIds: ['other', 'ws'], sectionId: null };
    expect(sourcesOf([0, 4], answer, several).map((s) => s.label)).toEqual(['第 1 篇 P.3', '第 2 篇 P.14']);
  });
});

describe('an answer as the text of a question card', () => {
  it('says its pages after each sentence, and what the paper does not say apart', () => {
    const answer: AskAnswer = {
      excerpts: [excerpt(13, 'a'), excerpt(14, 'b')],
      said: [{ text: 'A 是 X。', from: [0, 1] }, { text: '论文没有讲 Y。', from: [] }, { text: 'A is X.', from: [0, 1] }],
      outside: ['Y 是 Z。'],
    };
    // a sentence has the brackets of its own language
    expect(answerContent(answer, { documentIds: ['ws'], sectionId: null })).toBe('A 是 X。（P.13、P.14）\n论文没有讲 Y。\nA is X. (P.13, P.14)\n\n**论文外补充**\n- Y 是 Z。');
  });
});

describe('the page an answer is most about', () => {
  it('is the one it names most, the first of those where several are named as often', () => {
    const answer: AskAnswer = {
      excerpts: [excerpt(14, 'a'), excerpt(9, 'b'), excerpt(14, 'c'), excerpt(9, 'd'), excerpt(3, 'e', 'other')],
      said: [{ text: 'x', from: [0, 1] }, { text: 'y', from: [2, 3, 4] }, { text: 'z', from: [4] }],
      outside: [],
    };
    expect(mostCitedPage(answer, 'ws')).toEqual({ sourceId: 'src', page: 9 });
    expect(mostCitedPage({ ...answer, said: [{ text: 'x', from: [0, 2, 1] }] }, 'ws')).toEqual({ sourceId: 'src', page: 14 });
    expect(mostCitedPage(answer, 'nowhere')).toBeNull();
  });
});

describe('what is saved of asking', () => {
  it('is all kept by the checks of a save: the records, and the answer of a question card made from one', () => {
    const answer: AskAnswer = { excerpts: [{ ...excerpt(14, 'a'), cardId: 'card' }], said: [{ text: 'x', from: [0] }], outside: ['y'] };
    const ws = createWorkspace('论文', 'ws');
    const qa = createBox({
      type: 'qa', workspaceId: 'ws', id: 'qa',
      payload: { messages: [{ id: 'm', role: 'assistant', content: 'x（P.14）', createdAt: ws.createdAt, asked: answer }] },
    });
    const asked: AskRecord[] = [{ id: 'r', question: '?', scope: { documentIds: ['ws'], sectionId: 'node' }, answer, createdAt: ws.createdAt, pinnedId: 'qa' }];
    const snapshot: WorkspaceSnapshot = { ...emptySnapshot(ws), boxes: [qa], asked };
    expect(WorkspaceSnapshotSchema.parse(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
  });
});
