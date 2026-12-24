import { describe, expect, it } from 'vitest';
import { assignPageNumbers } from '../../src/server/parser/pages';
import type { ParagraphKind, ParsedPaper } from '../../src/shared/types';

const paper = (paragraphs: Array<string | [ParagraphKind, string]>, figures: Array<[label: string, caption: string]> = []) =>
  ({
    paragraphs: paragraphs.map((p, index) => ({ index, kind: typeof p === 'string' ? 'text' : p[0], text: typeof p === 'string' ? p : p[1], pageNumber: null, sectionPath: [] })),
    figures: figures.map(([label, caption], i) => ({ id: `fig-${i}`, label, caption, pageNumber: null })),
  }) as unknown as ParsedPaper;
const pagesOf = (p: ParsedPaper, pages: string[]) => {
  assignPageNumbers(p, pages);
  return p.paragraphs.map((x) => x.pageNumber);
};

const A = 'Alpha beta gamma delta epsilon.';
const Z = 'Zeta eta theta iota kappa lambda.';
const references = Array.from({ length: 5 }, (_, i) => `[${i}] Somebody. Some other title. 20${i}0.`);

describe('the page of a paragraph', () => {
  it('is the one its first words are on; what cannot be found stays with the one before', () => {
    expect(pagesOf(paper([A, ['equation', '$$x$$'], Z]), [A, Z])).toEqual([1, 1, 2]);
  });

  it('is found behind any number of pages of references', () => {
    expect(pagesOf(paper([A, Z]), [A, ...references, Z])).toEqual([1, 7]);
  });

  it('is not led astray by words that are said again much later', () => {
    const again = 'We use the same setup as before in all our runs.';
    expect(pagesOf(paper([A, again, Z, 'Omicron pi rho sigma tau upsilon.']), [A, `${Z} Omicron pi rho sigma tau upsilon.`, again])).toEqual([1, 1, 2, 2]);
  });

  it('is found where the page has amounts in dollars on it', () => {
    expect(pagesOf(paper([A, Z]), [A, `It costs only $500. ${Z} The other is $80.`])).toEqual([1, 2]);
  });

  it('is found by the words after a formula, with the letters a PDF joins, and over a word it breaks', () => {
    expect(pagesOf(paper([A, 'Given $x \\in X$, the first efficient transformation follows.']), [A, 'Given x ∈ X, the ﬁrst eﬃcient trans-\nformation follows.'])).toEqual([1, 2]);
  });

  it('is found by later words when the first are printed differently', () => {
    expect(pagesOf(paper([A, 'According to Zhang et al. 2019, the deformation field of the sensor is smooth.', Z]), [A, 'According to [57], the deformation field of the sensor is smooth.', Z])).toEqual([1, 2, 3]);
  });

  it('is the first one found, for what stands before it', () => {
    expect(pagesOf(paper([['heading', 'Abstract'], Z]), ['Only a title.', Z])).toEqual([2, 2]);
  });

  it('of a heading that cannot be found is that of the words under it', () => {
    expect(pagesOf(paper([A, ['heading', 'IV-B1 Setup'], Z]), [A, Z])).toEqual([1, 2, 2]);
  });

  it('of a heading is found without the number the paper gives it', () => {
    expect(pagesOf(paper([A, ['heading', 'III-A 3D Deformation Field Extraction'], ['equation', 'x']]), [A, 'A. 3D Deformation Field Extraction'])).toEqual([1, 2, 2]);
  });

  it('stays unknown when nothing of the paper is in the PDF', () => {
    expect(pagesOf(paper([A, Z]), ['?', '?'])).toEqual([null, null]);
  });
});

describe('the page of a figure', () => {
  const page = (label: string, caption: string, pages: string[]) => {
    const p = paper([], [[label, caption]]);
    assignPageNumbers(p, pages);
    return p.figures[0].pageNumber;
  };

  it('is the one its caption is on, however the label is written there', () => {
    expect(page('Figure 3', 'Examples of marker deformation.', ['nothing', 'Fig. 3: Examples of marker deformation.'])).toBe(2);
    expect(page('TABLE II', 'Policy performance for the task.', ['nothing', 'Table 2. Policy performance for the task.'])).toBe(2);
  });

  it('is the one with its label, when the words of the caption are on several', () => {
    expect(page('TABLE II', 'Policy performance.', ['We report policy performance. ', 'TABLE I\nPolicy performance of others', 'TABLE II\nPolicy performance.'])).toBe(3);
  });

  it('stays unknown when its caption is nowhere', () => {
    expect(page('Figure 3', 'Examples of marker deformation.', ['nothing'])).toBeNull();
  });
});
