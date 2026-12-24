import { describe, expect, it } from 'vitest';
import { findLetters, findWords, joinLines, lettersOf, type Around } from '../../src/shared/words';

describe('lines that belong together', () => {
  it('are joined with a space, Chinese without', () => {
    expect(joinLines('scene points', 'in both images')).toBe('scene points in both images');
    expect(joinLines('特征值', '很大')).toBe('特征值很大');
    expect(joinLines('', 'a')).toBe('a');
    expect(joinLines('a', '')).toBe('a');
  });

  it('a word broken at the end of a line is whole again, a double name keeps its hyphen', () => {
    expect(joinLines('feature detec-', 'tion')).toBe('feature detection');
    expect(joinLines('the Harris-', 'Laplace detector')).toBe('the Harris- Laplace detector');
  });
});

const found = (texts: string[], words: string, around?: Around) =>
  findWords(texts, words, around).map(({ paragraphIndex, start, end }) => `${paragraphIndex}:${texts[paragraphIndex].slice(start, end)}`);

describe('words found again', () => {
  it('in one text, or over several', () => {
    expect(found(['abc def', 'ghi'], 'def')).toEqual(['0:def']);
    expect(found(['1. Intro', 'Detection', ': detect same', ' points.'], 'Detection: detect same points')).toEqual(['1:Detection', '2:: detect same', '3: points']);
  });

  it('wherever lines were broken and spaces put', () => {
    expect(found(['  Harris  corner', 'detec-', 'tion'], 'Harris corner detection')).toEqual(['0:Harris  corner', '1:detec-', '2:tion']);
    expect(found(['特征', '值 λ'], '特 征值λ')).toEqual(['0:特征', '1:值 λ']);
  });

  it('in capitals or small letters, and with letters a typesetter joined or put an accent on', () => {
    expect(found(['The HARRIS detector'], 'harris')).toEqual(['0:HARRIS']);
    expect(found(['an e\uFB00icient \uFB01eld'], 'efficient field')).toEqual(['0:e\uFB00icient \uFB01eld']);
    expect(found(['of Poincare\u0301 maps'], 'Poincaré')).toEqual(['0:Poincare\u0301']);
  });

  it('whatever signs the one or the other has: quotes, dashes, hyphens', () => {
    expect(found(['a “slow–fast” policy'], '"slow-fast"')).toEqual(['0:“slow–fast”']);
    expect(found(['as shown (Fig. 3), we'], '(Fig. 3)')).toEqual(['0:(Fig. 3)']);
  });

  it('words that are only signs, as they are', () => {
    expect(found(['x ≥ 0 and y ≥ 1'], '≥')).toEqual(['0:≥']);
  });

  it('nothing where they are not, or where there are none', () => {
    expect(findWords(['abc'], 'abd')).toEqual([]);
    expect(findWords(['abc'], ' \uf0a7 ')).toEqual([]);
    expect(findWords([], 'a')).toEqual([]);
  });
});

describe('words that are there more than once', () => {
  const text = 'A tactile policy needs tactile data. The tactile sensor is slow.';

  it('are the first ones when nothing is known of what stands around them', () => {
    expect(findWords([text], 'tactile')).toEqual([{ paragraphIndex: 0, start: 2, end: 9 }]);
    expect(findWords(['Intact it acts.'], 'act')).toEqual([{ paragraphIndex: 0, start: 3, end: 6 }]);
    expect(findWords(['Intact, an act.'], 'act')).toEqual([{ paragraphIndex: 0, start: 11, end: 14 }]); // a word of its own comes first
  });

  it('but that these are the ones is sure only of words that stand there once', () => {
    const isSure = (words: string, around?: Around) => findLetters([lettersOf(text)], words, around)?.isSure;
    expect([isSure('policy'), isSure('tactile'), isSure('tactile', { after: ' sensor is' }), isSure('polic')]).toEqual([true, false, true, false]);
    expect(isSure('A tactile policy needs tactile data')).toBe(true);
  });

  it('are those with the same words around them', () => {
    const at = (around: Around) => findWords([text], 'tactile', around)[0].start;
    expect(at({ before: 'policy needs ', after: ' data.' })).toBe(text.indexOf('tactile data'));
    expect(at({ before: 'data. The ' })).toBe(text.indexOf('tactile sensor'));
    expect(at({ after: ' sensor is' })).toBe(text.indexOf('tactile sensor'));
  });

  it('also where the words around them are broken by something else', () => {
    const page = ['the policy is reactive and', 'arXiv:2303.02881v3', 'the policy is slow when it plans'];
    expect(found(page, 'the policy', { before: 'reactive and ', after: ' is slow when it' })).toEqual(['2:the policy']);
  });
});

describe('formulas, which the original has in LaTeX and the page in letters', () => {
  const original = 'We predict $\\mathbf{A}_t\\in\\mathbb{R}^{T\\times D}$ with loss $\\lambda_{KL}L_{KL}$ and $\\hat{\\alpha}=\\log x$.';

  it('are the same words', () => {
    expect(found(['We predict At ∈ R T×D with', 'loss λKLLKL and ˆα = log x.'], original)).toEqual(['0:We predict At ∈ R T×D with', '1:loss λKLLKL and ˆα = log x.']);
  });

  it('are found as a whole when only a part of one is meant', () => {
    expect(found([original], 'predict A')).toEqual(['0:predict $\\mathbf{A}_t\\in\\mathbb{R}^{T\\times D}$']);
    expect(found([original], 'KL and')).toEqual(['0:$\\lambda_{KL}L_{KL}$ and']);
  });

  it('do not keep the words around them from being found when the page has their letters in another order', () => {
    const page = ['the encoder downsamples', 'ˆ Z = D E (A + σ 2 k ) t', 'to a latent one, which the decoder reads'];
    expect(found(page, 'encoder downsamples $\\hat{\\mathbf{Z}}_{t}^{k}=\\mathcal{E}_{D}(\\mathbf{A}+\\sigma_k^2)$ to a latent one')).toEqual(['0:encoder downsamples', '1:ˆ Z = D E (A + σ 2 k ) t', '2:to a latent one']);
  });
});

describe('words with something else in between', () => {
  const said = 'these methods operate in an open-loop state during the execution of action chunks';

  it('are found in pieces, without what stands between them', () => {
    const page = ['However, these methods operate in an open-loop', 'arXiv:2503.02881v3 [cs.RO] 23 Apr 2025', 'state during the execution of action chunks, which'];
    expect(found(page, said)).toEqual(['0:these methods operate in an open-loop', '2:state during the execution of action chunks']);
  });

  it('and where a few of them are written in another way', () => {
    expect(found(['Bi-ACT [9] and Kobayashi et al. [34] use bilateral control'], 'Kobayashi et al. 2024 use bilateral control')).toEqual(['0:Kobayashi et al. [34] use bilateral control']);
  });

  it('but not when most of them are missing', () => {
    expect(found(['these methods operate on something else altogether, as the authors write'], said)).toEqual([]);
  });

  it('a short phrase is there as it is or not at all', () => {
    expect(found(['an open question, a loop'], 'open loop')).toEqual([]);
  });
});
