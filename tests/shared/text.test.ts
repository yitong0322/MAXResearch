import { describe, expect, it } from 'vitest';
import {
  countSentences,
  dictionaryKey,
  paperKey,
  parseWikilinks,
  shouldShowTermNote,
  splitSentences,
  toSentencePairs,
} from '../../src/shared/text';

const sentences = (t: string) => splitSentences(t).map(({ start, end }) => t.slice(start, end));

describe('splitSentences', () => {
  it('splits plain sentences and keeps offsets exact', () => {
    const t = 'We propose X. It is fast! Is it exact?  Yes.';
    expect(sentences(t)).toEqual(['We propose X.', 'It is fast!', 'Is it exact?', 'Yes.']);
    for (const p of toSentencePairs(t)) expect(t.slice(p.start, p.end)).toBe(p.en);
  });

  it('does not split after academic abbreviations, decimals or inside inline math', () => {
    const t = 'As shown by Dao et al. in Fig. 2 the loss drops to 0.5 here. We use $a. B$ as e.g. a bound. Done.';
    expect(sentences(t)).toEqual([
      'As shown by Dao et al. in Fig. 2 the loss drops to 0.5 here.',
      'We use $a. B$ as e.g. a bound.',
      'Done.',
    ]);
  });

  it('handles empty text and text without a terminator', () => {
    expect(splitSentences('')).toEqual([]);
    expect(sentences('  no full stop  ')).toEqual(['no full stop']);
  });
});

describe('helpers', () => {
  it('parses unique wikilinks with aliases', () => {
    expect(parseWikilinks('see [[FlashAttention]] and [[KV-Cache|cache]] and [[FlashAttention]]')).toEqual(['FlashAttention', 'KV-Cache']);
    expect(parseWikilinks('no links [here]')).toEqual([]);
  });

  it('builds stable paper keys: arXiv > DOI > title', () => {
    expect(paperKey({ arxivId: 'arXiv:2205.14135v2', doi: '10.1/x', title: 'T' })).toBe('arxiv:2205.14135');
    expect(paperKey({ arxivId: null, doi: 'https://doi.org/10.1145/ABC', title: 'T' })).toBe('doi:10.1145/abc');
    expect(paperKey({ arxivId: null, doi: null, title: '  Attention Is All You Need! ' })).toBe('title:attention is all you need');
  });

  it('shows a term micro note only on the first occurrence of an unmastered term', () => {
    expect(shouldShowTermNote({ isFirstInPaper: true }, 'new')).toBe(true);
    expect(shouldShowTermNote({ isFirstInPaper: true }, undefined)).toBe(true);
    expect(shouldShowTermNote({ isFirstInPaper: false }, 'learning')).toBe(false);
    expect(shouldShowTermNote({ isFirstInPaper: true }, 'mastered')).toBe(false);
  });

  it('normalises dictionary keys and counts sentences', () => {
    expect(dictionaryKey('  Classifier-Free   Guidance ')).toBe('classifier-free guidance');
    expect(countSentences('它是一种加速方法。这里把它当黑盒即可。')).toBe(2);
  });
});
