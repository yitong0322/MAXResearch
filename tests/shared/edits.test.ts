// Edits of the canvas asked for in the chat: what the model may ask for, how that is checked against the paper it was shown, and how it is done.
import { describe, expect, it } from 'vitest';
import { applyEdits, briefOf, briefText, checkOps, EDIT_LIMIT, type EditOp } from '../../src/shared/edits';
import { outlineOf, sectionsOf, stagesOf } from '../../src/shared/outline';
import type { FoldBox, TextQuote } from '../../src/shared/types';
import { makeSampleSnapshot, SAMPLE_IDS as I } from '../helpers';

type Snapshot = ReturnType<typeof makeSampleSnapshot>;
const card = (s: Snapshot, id: string) => s.boxes.find((b): b is FoldBox => b.id === id && b.type === 'fold');
const stage = (s: Snapshot, which: string) => stagesOf(s).find((n) => n.stage === which)!.id;

describe('the brief of the paper the model is shown', () => {
  it('has the five stages, every section, card, note, other block and link, with their ids, and what is picked', () => {
    const s = makeSampleSnapshot();
    const brief = briefOf(s, { picked: [I.foldClaims], words: 'tiling' });
    const stages = stagesOf(s).map((n) => n.id);
    expect(brief.sections.filter((x) => x.fixed).map((x) => x.id)).toEqual(stages);
    expect(brief.sections.filter((x) => !x.fixed).map((x) => [x.id, x.parentId])).toEqual([
      [I.sectionTiling, I.stageMethod],
      [I.pointRecompute, I.sectionTiling],
    ]);
    expect(brief.cards.map((c) => [c.id, c.sectionId])).toEqual([
      [I.foldClaims, I.stageClaims],
      [I.foldMethod, I.sectionTiling],
    ]);
    expect(brief.notes.map((n) => n.id)).toContain(I.note);
    expect(brief.notes.find((n) => n.id === I.note)!.on).toBe(I.foldClaims);
    expect(brief.blocks.map((b) => [b.id, b.kind])).toEqual(
      expect.arrayContaining([
        [I.figure, 'figure_table'],
        [I.citation, 'citation'],
        [I.qa, 'qa'],
        [I.interactive, 'interactive'],
      ]),
    );
    expect(brief.links.map((l) => [l.id, l.kind])).toEqual([
      ['edge_evidence', 'supports_claim'],
      ['edge_cite', 'citation_ref'],
    ]);
    // the words of a picked card go along, so that "this card" can be written about
    expect(brief.cards[0].text).toContain('IO-aware');
    expect(brief.cards[1].text).toBeUndefined();
    expect(brief.picked).toEqual([I.foldClaims]);
    expect(brief.words).toBe('tiling');
  });

  it('reads as an outline with the ids in brackets', () => {
    const text = briefText(briefOf(makeSampleSnapshot(), { picked: [I.foldClaims], words: null }));
    expect(text).toContain(`S [${I.stageMethod}] "方法架构与推导" (a stage: add to it or rename it only)`);
    expect(text).toContain(`  S [${I.sectionTiling}] "Tiling 与重计算"`);
    expect(text).toContain(`C [${I.foldClaims}] "IO-aware exact attention"`);
    expect(text).toContain(`[edge_evidence] [${I.figure}] -supports_claim-> [${I.foldClaims}] "实验数据支撑"`);
    expect(text).toContain(`Picked: [${I.foldClaims}]`);
  });
});

describe('what the model asks for is checked against that brief', () => {
  const brief = briefOf(makeSampleSnapshot(), { picked: [], words: null });

  it('keeps what is well formed and names things that are there', () => {
    const { ops, refused } = checkOps(
      [
        { op: 'rename', id: I.sectionTiling, title: 'Tiling' },
        { op: 'add_card', ref: 'n1', title: '例子', in: I.sectionTiling },
        { op: 'link', from: I.figure, to: 'n1', kind: 'supports_claim' },
      ],
      brief,
    );
    expect(ops.map((o) => o.op)).toEqual(['rename', 'add_card', 'link']);
    expect(refused).toEqual([]);
  });

  it('refuses ids it was not shown (another document), unknown ops, and what is not well formed', () => {
    const { ops, refused } = checkOps(
      [
        { op: 'delete', id: 'box_of_another_document' },
        { op: 'recolor', id: I.foldClaims, color: 'red' },
        { op: 'rename', id: I.foldClaims },
        { op: 'link', from: I.foldClaims, to: I.note, kind: 'custom' }, // a note is no end of a line
        { op: 'link', from: I.foldClaims, to: I.foldMethod, kind: 'citation_ref' }, // drawn from the references only
      ],
      brief,
    );
    expect(ops).toEqual([]);
    expect(refused.map((r) => r.why)).toEqual(['unknown', 'format', 'format', 'unknown', 'format']);
    expect(refused[0]).toMatchObject({ index: 0, op: 'delete', id: 'box_of_another_document' });
  });

  it('a ref can only be used after the op that makes it', () => {
    const { ops, refused } = checkOps(
      [
        { op: 'link', from: 'n1', to: I.foldMethod, kind: 'custom' },
        { op: 'add_card', ref: 'n1', title: '例子', in: I.stageClaims },
      ],
      brief,
    );
    expect(ops.map((o) => o.op)).toEqual(['add_card']);
    expect(refused[0].why).toBe('unknown');
  });

  it(`does at most ${EDIT_LIMIT} in one turn`, () => {
    const many = Array.from({ length: EDIT_LIMIT + 5 }, (_, i) => ({ op: 'add_section', title: `节 ${i}`, in: I.stageMethod }));
    const { ops, refused } = checkOps(many, brief);
    expect(ops).toHaveLength(EDIT_LIMIT);
    expect(refused).toHaveLength(5);
    expect(refused.every((r) => r.why === 'limit')).toBe(true);
  });

  it('a stage may be added to and renamed, but not moved or deleted, and nothing goes beside the stages', () => {
    const { ops, refused } = checkOps(
      [
        { op: 'rename', id: I.stageMethod, title: '方法' },
        { op: 'delete', id: I.stageMethod },
        { op: 'move', id: I.stageMethod, in: I.stageClaims },
        { op: 'add_section', title: '新', in: null },
        { op: 'move', id: I.sectionTiling, in: null },
        { op: 'add_section', title: '新', in: I.stageMethod },
        { op: 'add_card', title: '论证之外', in: null },
      ],
      brief,
    );
    expect(ops.map((o) => o.op)).toEqual(['rename', 'add_section', 'add_card']);
    expect(refused.map((r) => [r.index, r.why])).toEqual([
      [1, 'fixed'],
      [2, 'fixed'],
      [3, 'fixed'],
      [4, 'fixed'],
    ]);
  });
});

describe('doing them', () => {
  it('adds, renames, links and deletes in one go, and says what changed', () => {
    const s = makeSampleSnapshot();
    const ops: EditOp[] = [
      { op: 'add_section', ref: 's1', title: '复杂度分析', in: I.stageMethod },
      { op: 'add_card', ref: 'c1', title: 'IO 复杂度', takeaway: 'HBM 访问次数是 O(N²d²/M)。', points: ['M 是 SRAM 大小', '比标准实现少'], in: 's1' },
      { op: 'rename', id: I.sectionTiling, title: 'Tiling' },
      { op: 'link', from: 'c1', to: I.foldClaims, kind: 'supports_claim' },
      { op: 'delete', id: I.note },
    ];
    const { snapshot, changes, refused } = applyEdits(s, ops);
    expect(refused).toEqual([]);
    const section = snapshot.treeNodes.find((n) => n.title === '复杂度分析')!;
    expect(section.parentId).toBe(I.stageMethod);
    const made = snapshot.boxes.find((b): b is FoldBox => b.type === 'fold' && b.payload.title === 'IO 复杂度')!;
    expect(made.payload).toMatchObject({ userEdited: true, status: 'ready', levels: { takeaway: 'HBM 访问次数是 O(N²d²/M)。', key: ['M 是 SRAM 大小', '比标准实现少'] } });
    const inIt = sectionsOf(outlineOf(snapshot)).find((n) => n.id === section.id)!;
    expect(JSON.stringify(inIt)).toContain(made.id);
    expect(snapshot.treeNodes.find((n) => n.id === I.sectionTiling)!.title).toBe('Tiling');
    expect(snapshot.edges).toContainEqual(expect.objectContaining({ sourceBoxId: made.id, targetBoxId: I.foldClaims, relationType: 'supports_claim' }));
    expect(snapshot.boxes.some((b) => b.id === I.note)).toBe(false);
    expect(changes.map((c) => [c.op, c.target])).toEqual([
      ['add_section', 'section'],
      ['add_card', 'box'],
      ['rename', 'section'],
      ['link', 'link'],
      ['delete', 'none'],
    ]);
    expect(changes[1]).toMatchObject({ id: made.id, title: 'IO 复杂度' });
    expect(changes[2]).toMatchObject({ title: 'Tiling', was: 'Tiling 与重计算' });
    expect(changes[4]).toMatchObject({ title: '对比 [[Self-Attention]] 的标准实现' });
  });

  it('a stage is renamed; a card may be added outside the argument', () => {
    const { snapshot, changes } = applyEdits(makeSampleSnapshot(), [
      { op: 'rename', id: I.stageEvidence, title: '实验' },
      { op: 'add_card', title: '待整理', in: null },
    ]);
    expect(stagesOf(snapshot).find((n) => n.id === I.stageEvidence)!.title).toBe('实验');
    const loose = outlineOf(snapshot).loose.cards.map((c) => c.box.payload.title);
    expect(loose).toEqual(['待整理']);
    expect(changes.map((c) => c.op)).toEqual(['rename', 'add_card']);
  });

  it('a stage that nothing was put into yet can be added to', () => {
    const s = makeSampleSnapshot();
    const { snapshot, refused } = applyEdits(s, [{ op: 'add_card', title: '局限', in: stage(s, 'limitations') }]);
    expect(refused).toEqual([]);
    const limits = outlineOf(snapshot).chapters.find((c) => c.id === stage(s, 'limitations'))!;
    expect(JSON.stringify(limits)).toContain('局限');
  });

  it('does not touch what it is given', () => {
    const s = makeSampleSnapshot();
    const before = JSON.stringify(s);
    applyEdits(s, [{ op: 'delete', id: I.foldClaims }]);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('writes a card as the user would, and a note, with its [[links]]', () => {
    const { snapshot } = applyEdits(makeSampleSnapshot(), [
      { op: 'write_card', id: I.foldMethod, points: ['省显存', '重算比读 HBM 快'] },
      { op: 'write_note', id: I.note, text: '和 [[KV-Cache]] 比较' },
      { op: 'add_note', ref: 'n', text: '一个例子：…', on: I.foldClaims },
    ]);
    expect(card(snapshot, I.foldMethod)!.payload).toMatchObject({ userEdited: true, levels: { takeaway: '反向传播时重算 attention，而不是存下 N×N 矩阵。', key: ['省显存', '重算比读 HBM 快'] } });
    expect(snapshot.boxes.find((b) => b.id === I.note)).toMatchObject({ payload: { markdownContent: '和 [[KV-Cache]] 比较', wikilinks: ['KV-Cache'] } });
    expect(snapshot.boxes.find((b) => b.type === 'note' && b.payload.markdownContent === '一个例子：…')).toMatchObject({ homeId: I.foldClaims });
  });

  it('moves a card into another stage, and takes a line away', () => {
    const { snapshot, changes } = applyEdits(makeSampleSnapshot(), [
      { op: 'move', id: I.foldMethod, in: I.stageEvidence },
      { op: 'unlink', id: 'edge_cite' },
    ]);
    const evidence = outlineOf(snapshot).chapters.find((c) => c.id === I.stageEvidence)!;
    expect(JSON.stringify(evidence)).toContain(I.foldMethod);
    expect(snapshot.edges.map((e) => e.id)).toEqual(['edge_evidence']);
    expect(changes.map((c) => [c.op, c.to])).toEqual([
      ['move', '实验证据与消融'],
      ['unlink', 'Training deep nets with sublinear memory cost'],
    ]);
  });

  it('merges cards into the first: the words of the others follow its own, and what was with them comes along', () => {
    const s = makeSampleSnapshot();
    // words marked in the second card's own text
    const quote: TextQuote = { text: 'recompute', boxId: I.foldMethod, ranges: [{ paragraphIndex: 0, start: 4, end: 13 }] };
    s.boxes.push({ id: 'box_hl_b', workspaceId: s.workspace.id, type: 'highlight', payload: { quote, color: 'blue' } });
    const { snapshot, changes } = applyEdits(s, [{ op: 'merge', ids: [I.foldClaims, I.foldMethod], title: 'IO-aware 与重计算', takeaway: '两招一起省 IO。' }]);
    const merged = card(snapshot, I.foldClaims)!;
    expect(card(snapshot, I.foldMethod)).toBeUndefined();
    expect(merged.payload.title).toBe('IO-aware 与重计算');
    expect(merged.payload.levels.takeaway).toBe('两招一起省 IO。');
    expect(merged.payload.paragraphs).toHaveLength(5);
    expect(merged.payload.levels.key).toEqual(['attention 的瓶颈是 HBM 的 IO，而不是 FLOPs', 'tiling 让计算留在 SRAM 里', '省显存', '多一点 FLOPs 换少很多 IO']);
    // the citation marker of the second card's second paragraph is now in the fifth
    expect(merged.payload.citationMentions.map((m) => m.paragraphIndex)).toEqual([1, 4]);
    // the blocks of the second card stand with the first now; the highlight is in its words
    expect(snapshot.boxes.find((b) => b.id === I.interactive)).toMatchObject({ homeId: I.foldClaims });
    expect(snapshot.boxes.find((b) => b.id === I.citation)).toMatchObject({ homeId: I.foldClaims });
    expect(snapshot.boxes.find((b) => b.id === 'box_hl_b')).toMatchObject({ payload: { quote: { boxId: I.foldClaims, ranges: [{ paragraphIndex: 3, start: 4, end: 13 }] } } });
    expect(changes).toEqual([expect.objectContaining({ op: 'merge', id: I.foldClaims, title: 'IO-aware 与重计算', count: 2 })]);
  });

  it('what is gone by the time it is done, or changes nothing, is said, not done', () => {
    const before = makeSampleSnapshot();
    const untouched = structuredClone(before);
    const { snapshot, refused, changes } = applyEdits(before, [
      { op: 'delete', id: 'box_gone' },
      { op: 'link', from: I.figure, to: I.foldClaims, kind: 'supports_claim' }, // that line is there already
      { op: 'rename', id: I.foldClaims, title: 'IO-aware exact attention' }, // its name already
    ]);
    expect(changes).toEqual([]);
    expect(refused.map((r) => r.why)).toEqual(['unknown', 'nothing', 'nothing']);
    expect(snapshot).toEqual(untouched);
  });

  it('keeps a stage where it is, even when that was not checked before', () => {
    const { refused } = applyEdits(makeSampleSnapshot(), [
      { op: 'delete', id: I.stageClaims },
      { op: 'move', id: I.stageClaims, in: I.stageMethod },
      { op: 'add_section', title: '新', in: null },
    ]);
    expect(refused.map((r) => r.why)).toEqual(['fixed', 'fixed', 'fixed']);
  });
});
