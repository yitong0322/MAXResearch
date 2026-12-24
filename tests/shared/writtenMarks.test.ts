// Marks in what a card says (its sentence and its points): how they are anchored and found again after the card changes;
// and an underline beside the highlight.
import { describe, expect, it } from 'vitest';
import { findWritten, isLost, isWritten, markedIn, rangesIn, writtenOf } from '../../src/shared/cardText';
import { createBox } from '../../src/shared/factories';
import { inWords, marksOf, MARKS } from '../../src/shared/outline';
import { HighlightBoxPayloadSchema } from '../../src/shared/schemas';
import type { FoldBox, PageQuote, TextQuote } from '../../src/shared/types';

const card = (takeaway: string, key: string[]): FoldBox =>
  createBox({
    type: 'fold',
    workspaceId: 'ws',
    id: 'card',
    payload: { levels: { takeaway, key }, paragraphs: [{ sourceParagraphIndex: 0, kind: 'text', text: '原文第一段', pageNumber: null, sentences: [] }] },
  }) as FoldBox;
const said = (text: string, paragraphIndex: number, start: number): TextQuote => ({ text, boxId: 'card', ranges: [{ paragraphIndex, start, end: start + text.length }], written: true });

describe('words of what a card says', () => {
  it('are in its sentence, then in its points', () => {
    expect(writtenOf(card('一句话', ['要点一', '要点二']).payload.levels)).toEqual(['一句话', '要点一', '要点二']);
    expect(isWritten(said('要点', 1, 0))).toBe(true);
    expect(isWritten({ text: '原文', boxId: 'card', ranges: [] })).toBe(false);
  });

  it('are not words of the original of the card', () => {
    expect(rangesIn(card('原文第一段', []), said('原文', 0, 0))).toEqual([]);
  });

  it('are found where they were marked while the words there are the same', () => {
    expect(findWritten(['特征值大', '两个特征值都大'], said('特征值', 1, 2))).toEqual([{ paragraphIndex: 1, start: 2, end: 5 }]);
  });

  it('are found again where they stand now when the card was written anew; nowhere when they are gone', () => {
    expect(findWritten(['新写的一句话：两个特征值', '要点'], said('特征值', 1, 2))).toEqual([{ paragraphIndex: 0, start: 9, end: 12 }]);
    expect(findWritten(['全换了'], said('特征值', 1, 2))).toEqual([]);
  });

  it('are lost when they are no longer in it, however it is set in Markdown', () => {
    const levels = card('**拉格朗日**乘子法引入 $\\lambda$', ['约束 *最优化*']).payload.levels;
    expect(isLost(levels, said('拉格朗日乘子法', 0, 0))).toBe(false);
    expect(isLost(levels, said('约束 最优化', 1, 0))).toBe(false);
    expect(isLost(levels, said('梯度下降', 1, 0))).toBe(true);
    expect(isLost(levels, { text: '梯度下降', boxId: 'card', ranges: [] })).toBe(false);
  });

  it('come before the words of the original, which are read after them', () => {
    const page: PageQuote = { text: 'x', sourceId: 's', page: 1, rects: [{ x: 0, y: 0, w: 1, h: 1 }] };
    expect(inWords(said('一句', 1, 0), page)).toBeLessThan(0);
    expect(inWords(page, said('一句', 1, 0))).toBeGreaterThan(0);
  });
});

describe('an underline', () => {
  const underline = createBox({ type: 'highlight', workspaceId: 'ws', id: 'u', payload: { quote: said('一句', 0, 0), color: 'pink', style: 'underline' } });
  const highlight = createBox({ type: 'highlight', workspaceId: 'ws', id: 'h', payload: { quote: said('一句', 0, 0), color: 'pink' } });

  it('is a mark of its own, which old data never has', () => {
    expect(markedIn([underline, highlight]).map((m) => [m.id, m.style])).toEqual([['u', 'underline'], ['h', 'highlight']]);
    expect(HighlightBoxPayloadSchema.parse({ quote: said('一句', 0, 0), color: 'blue' })).not.toHaveProperty('style');
    expect(HighlightBoxPayloadSchema.parse(underline.payload)).toMatchObject({ style: 'underline', quote: { written: true } });
  });

  it('counts as such for the filter, and as what its colour means', () => {
    expect(MARKS).toContain('underline');
    expect([...marksOf({ highlights: [underline], extras: [], unproven: false })]).toEqual(['underline']);
    expect([...marksOf({ highlights: [underline, highlight], extras: [], unproven: false })].sort()).toEqual(['highlight', 'underline']);
    const claim = createBox({ type: 'highlight', workspaceId: 'ws', id: 'c', payload: { quote: said('一句', 0, 0), color: 'yellow', style: 'underline' } });
    expect([...marksOf({ highlights: [claim], extras: [], unproven: false })].sort()).toEqual(['claim', 'underline']);
  });
});
