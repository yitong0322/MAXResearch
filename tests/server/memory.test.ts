// What a conversation of the chat remembers: its earlier turns, newest first, up to what the model answering is given.
import { describe, expect, it } from 'vitest';
import { DEFAULT_MEMORY_CHARS, fitMemory, MEMORY_CHARS } from '../../src/server/pipeline/memory';

const turn = (n: number, size = 100) => ({ question: `q${n}`, answer: 'a'.repeat(size) });

describe('fitMemory', () => {
  it('keeps every turn that fits, in order', () => {
    const before = [turn(1), turn(2), turn(3)];
    expect(fitMemory(before, 10_000)).toEqual(before);
  });

  it('leaves the oldest out first', () => {
    const kept = fitMemory([turn(1, 500), turn(2, 500), turn(3, 500)], 1100);
    expect(kept.map((t) => t.question)).toEqual(['q2', 'q3']);
  });

  it('keeps the last turn even when it alone is too long, cut to fit', () => {
    const kept = fitMemory([turn(1), turn(2, 5000)], 1000);
    expect(kept).toHaveLength(1);
    expect(kept[0].question).toBe('q2');
    expect(kept[0].question.length + kept[0].answer.length).toBeLessThanOrEqual(1000);
  });

  it('gives smaller models less', () => {
    expect(MEMORY_CHARS.ollama).toBeLessThan(MEMORY_CHARS['claude-cli']);
    expect(MEMORY_CHARS['claude-cli']).toBe(DEFAULT_MEMORY_CHARS);
  });
});
