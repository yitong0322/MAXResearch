import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseArxivHtml } from '../../src/server/parser/arxivHtml';
import { resolveIdentifier } from '../../src/server/parser/identifiers';
import { PaperParser, type FetchLike } from '../../src/server/parser/paperParser';
import { parsePdfBuffer } from '../../src/server/parser/pdfPaper';
import { findCitationMentions, parseReferenceText } from '../../src/server/parser/references';
import { makePdf, makePositionedPdf, type PositionedText } from '../fixtures/parser/makePdf';

/** Pages are drawn with the canvas that comes with PDF.js; where it is not installed, figures have no picture. */
const canDraw = await import('@napi-rs/canvas').then(
  () => true,
  () => false,
);

const FIXTURES = join(__dirname, '../fixtures/parser');
const latexmlHtml = () => readFileSync(join(FIXTURES, 'arxiv-latexml.html'), 'utf8');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxresearch-parser-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('resolveIdentifier', () => {
  it.each([
    ['2205.14135', '2205.14135', null],
    ['arXiv:2205.14135v2', '2205.14135', null],
    ['  arxiv: 2205.14135 ', '2205.14135', null],
    ['https://arxiv.org/abs/2205.14135v3', '2205.14135', null],
    ['https://arxiv.org/pdf/2205.14135.pdf', '2205.14135', null],
    ['https://arxiv.org/pdf/2205.14135v1', '2205.14135', null],
    ['https://arxiv.org/html/2205.14135v2', '2205.14135', null],
    ['http://ar5iv.labs.arxiv.org/html/1706.03762', '1706.03762', null],
    ['hep-th/9901001', 'hep-th/9901001', null],
    ['https://arxiv.org/abs/math.GT/0309136v1', 'math.GT/0309136', null],
    ['10.48550/arXiv.2205.14135', '2205.14135', '10.48550/arxiv.2205.14135'],
    ['https://doi.org/10.48550/arXiv.1706.03762', '1706.03762', '10.48550/arxiv.1706.03762'],
  ])('%s → arXiv %s', (input, arxivId, doi) => {
    const r = resolveIdentifier(input);
    expect(r.arxivId).toBe(arxivId);
    expect(r.doi).toBe(doi);
    expect(r.absUrl).toMatch(new RegExp(`^https://arxiv\\.org/abs/${arxivId.replace('.', '\\.')}`));
    expect(r.pdfUrl).toMatch(/^https:\/\/arxiv\.org\/pdf\//);
  });

  it('keeps an explicit version in the URLs', () => {
    expect(resolveIdentifier('2205.14135v2')).toMatchObject({ version: 'v2', pdfUrl: 'https://arxiv.org/pdf/2205.14135v2' });
  });

  it.each([
    ['10.1145/3530811', '10.1145/3530811'],
    ['https://doi.org/10.1145/3530811', '10.1145/3530811'],
    ['doi: 10.18653/V1/N19-1423.', '10.18653/v1/n19-1423'],
  ])('DOI %s', (input, doi) => {
    expect(resolveIdentifier(input)).toMatchObject({ arxivId: null, doi, pdfUrl: null, absUrl: `https://doi.org/${doi}` });
  });

  it.each(['hello', '', 'https://example.com/abs/2205.14135', '2205.1', 'https://arxiv.org/abs/notanid'])(
    'rejects %j with INVALID_IDENTIFIER',
    (input) => {
      expect(() => resolveIdentifier(input)).toThrow(expect.objectContaining({ code: 'INVALID_IDENTIFIER' }));
    },
  );
});

describe('parseArxivHtml (LaTeXML)', () => {
  const { parsed, figureImageUrls } = parseArxivHtml(latexmlHtml(), 'https://arxiv.org/html/2401.00001', '2401.00001');

  it('reads metadata without footnotes or affiliations', () => {
    expect(parsed.origin).toBe('arxiv_html');
    expect(parsed.meta).toMatchObject({
      title: 'Tiny Attention: A Test Paper',
      authors: ['Ada Lovelace', 'Alan Turing'],
      arxivId: '2401.00001',
      year: 2024,
      url: 'https://arxiv.org/abs/2401.00001',
    });
    expect(parsed.meta.abstract).toBe('Attention is quadratic in sequence length $N$. We make it IO-aware.');
  });

  it('keeps reading order, section paths and inline LaTeX; drops footnotes', () => {
    const view = parsed.paragraphs.map((p) => [p.kind, p.text.slice(0, 24), p.sectionPath.join(' > ')]);
    expect(view).toEqual([
      ['heading', 'Abstract', 'Abstract'],
      ['text', 'Attention is quadratic i', 'Abstract'],
      ['heading', '1 Introduction', '1 Introduction'],
      ['text', 'Transformer models [2] a', '1 Introduction'],
      ['heading', '2 Method', '2 Method'],
      ['heading', '2.1 Tiling', '2 Method > 2.1 Tiling'],
      ['text', 'Standard attention compu', '2 Method > 2.1 Tiling'],
      ['equation', '$$\\mathbf{O}=\\mathrm{sof', '2 Method > 2.1 Tiling'],
      ['text', 'where $\\mathbf{Q},\\mathb', '2 Method > 2.1 Tiling'],
    ]);
    expect(parsed.paragraphs.map((p) => p.index)).toEqual(parsed.paragraphs.map((_, i) => i));
    expect(parsed.paragraphs[3].text).toBe('Transformer models [2] are widely used. Approximate methods [1, 3] trade quality for speed.');
    expect(parsed.paragraphs.map((p) => p.text).join(' ')).not.toContain('footnote');
    expect(parsed.paragraphs[2].headingLevel).toBe(1);
    expect(parsed.paragraphs[5].headingLevel).toBe(2);
  });

  it('turns display math into equation paragraphs with latex (no equation number)', () => {
    const eq = parsed.paragraphs.find((p) => p.kind === 'equation')!;
    expect(eq.latex).toBe('\\mathbf{O}=\\mathrm{softmax}(\\mathbf{Q}\\mathbf{K}^{\\top})\\mathbf{V}');
    expect(eq.text).toBe(`$$${eq.latex}$$`);
  });

  it('records citation mentions with offsets into the paragraph text', () => {
    const texts = parsed.citationMentions.map((m) => parsed.paragraphs[m.paragraphIndex].text.slice(m.start, m.end));
    expect(texts).toEqual(['[2]', '[1, 3]', 'Aggarwal and Vitter [1]']);
    expect(parsed.citationMentions.map((m) => m.referenceIndexes)).toEqual([[2], [1, 3], [1]]);
  });

  it('parses the reference list (title, authors, year, DOI, arXiv id)', () => {
    expect(parsed.references).toHaveLength(3);
    expect(parsed.references[0]).toMatchObject({
      index: 1,
      key: 'bib.bib1',
      title: 'The input/output complexity of sorting and related problems',
      authors: ['Alok Aggarwal', 'Jeffrey Vitter'],
      year: 1988,
      doi: '10.1145/48529.48535',
      arxivId: null,
    });
    expect(parsed.references[1]).toMatchObject({ title: 'Attention is all you need', arxivId: '1706.03762', year: 2017 });
    expect(parsed.references[2]).toMatchObject({ authors: ['Iz Beltagy'], year: 2020 });
  });

  it('extracts figures and tables (structured table data, absolute image URLs)', () => {
    expect(parsed.figures.map((f) => [f.id, f.kind, f.label, f.caption])).toEqual([
      ['fig-1', 'figure', 'Figure 1', 'Speedup over the $\\mathrm{softmax}$ baseline.'],
      ['tab-1', 'table', 'Table 1', 'Training time.'],
    ]);
    expect(parsed.figures[1].structuredData).toEqual({
      columns: ['Model', 'Time (min)'],
      rows: [['Baseline', '20.0 $\\pm$ 1.5'], ['Ours', '17.4']],
    });
    expect(figureImageUrls.get('fig-1')).toBe('https://arxiv.org/html/2401.00001v1/x1.png');
  });
});

describe('references helpers', () => {
  it('parses numbered and author-year reference strings without guessing missing fields', () => {
    expect(parseReferenceText('[4] A. Smith and B. Doe. A great paper title. In NeurIPS, 2020.', 4)).toMatchObject({
      index: 4,
      authors: ['A. Smith', 'B. Doe'],
      title: 'A great paper title',
      year: 2020,
      doi: null,
    });
    expect(parseReferenceText('Rami Al-Rfou and Llion Jones. 2018. Character-level language modeling. arXiv preprint arXiv:1808.04444.', 1)).toMatchObject({
      title: 'Character-level language modeling',
      arxivId: '1808.04444',
      year: 2018,
    });
    expect(parseReferenceText('Quora question pairs', 2)).toMatchObject({ title: null, authors: [], year: null });
  });

  it('finds numeric and author-year citation markers that point to existing references', () => {
    const refs = [
      parseReferenceText('[1] Jacob Devlin and Ming-Wei Chang. BERT. In NAACL, 2019.', 1),
      parseReferenceText('[2] Ashish Vaswani. Attention is all you need. 2017.', 2),
    ];
    const text = 'As in [1, 2] and [9], see Devlin et al., 2019 and Vaswani (2017), not Smith et al., 2019.';
    const mentions = findCitationMentions([{ index: 0, kind: 'text', text, pageNumber: 1, sectionPath: [] }], refs);
    expect(mentions.map((m) => [text.slice(m.start, m.end), m.referenceIndexes])).toEqual([
      ['[1, 2]', [1, 2]],
      ['Devlin et al., 2019', [1]],
      ['Vaswani (2017)', [2]],
    ]);
  });
});

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const L = 72; // left column x
const R = 320; // right column x
const PITCH = 12;

/** Lay out lines top-down in one column starting at y. */
function column(x: number, y: number, lines: string[], size = 10): PositionedText[] {
  return lines.map((text, i) => ({ x, y: y - i * PITCH, text, size }));
}

function twoColumnPaper(): Buffer {
  const page1: PositionedText[] = [
    { x: 150, y: 740, text: 'A Two Column Paper About Reading Order', size: 16 },
    { x: 250, y: 715, text: 'Ada Lovelace  Alan Turing', size: 11 },
    { x: 32, y: 300, text: 'arXiv:2401.00002v1 [cs.CL] 1 Jan 2024', size: 20 },
    { x: L, y: 680, text: 'Abstract', size: 12 },
    ...column(L, 664, [
      'Left one: we study the order of reading in a',
      'two column layout and check that the left',
      'column comes first.',
    ]),
    { x: L, y: 610, text: '1 Introduction', size: 12 },
    ...column(L, 594, [
      'Left two: prior work [1] reflows columns by',
      'the gap between text blocks. We extend it to',
      'papers with figures and keep sentences that',
      'run from the bottom of the left column con-',
    ]),
    ...column(R, 680, [
      'tinued at the top of the right column without',
      'breaking the paragraph apart at the gutter.',
    ]),
    ...column(R + 10, 650, ['Right two: a second paragraph starts with an']),
    ...column(R, 650 - PITCH, ['indent and cites two papers [1, 2] here.']),
    { x: R, y: 610, text: '2 Method', size: 12 },
    ...column(R, 594, [
      'Right three: the method section explains the',
      'reflow and its numbered equation below it.',
    ]),
    { x: R + 40, y: 560, text: 'y = f(x) + g(x)', size: 10 },
    { x: 520, y: 560, text: '(1)', size: 10 },
    { x: R, y: 540, text: 'Figure 1: Reading order of the two columns.', size: 9 },
  ];
  const page2: PositionedText[] = [
    ...column(L, 740, [
      'Left four: the second page continues the text',
      'in the left column before the reference list.',
    ]),
    { x: L, y: 700, text: 'References', size: 12 },
    ...column(L, 684, [
      '[1] A. Smith and B. Doe. Reflowing columns in',
      'old papers. In ACL, 2019.',
      '[2] C. Roe. Reading order matters. arXiv preprint',
      'arXiv:1234.56789, 2020.',
    ], 9),
    ...column(R, 740, [
      '[3] D. Poe and E. Moe. A third paper on layout.',
      'In ICML, 2021.',
    ], 9),
    { x: R, y: 700, text: 'A Proofs of the Reflow', size: 12 },
    ...column(R, 684, [
      'Right four: the appendix starts after the list',
      'of references and is body text again here.',
    ]),
  ];
  return makePositionedPdf([page1, page2], { title: 'paper.dvi' });
}

describe('parsePdfBuffer', () => {
  it('reflows a two-column paper: left column before right, paragraphs continued across the gutter', async () => {
    const paper = await parsePdfBuffer(new Uint8Array(twoColumnPaper()));
    expect(paper.origin).toBe('pdf');
    expect(paper.pageCount).toBe(2);
    expect(paper.meta).toMatchObject({ title: 'A Two Column Paper About Reading Order', arxivId: '2401.00002', year: 2024 });
    const body = paper.paragraphs.map((p) => `${p.kind}:${p.text.slice(0, 12)}`);
    expect(body).toEqual([
      'heading:Abstract',
      'text:Left one: we',
      'heading:1 Introducti',
      'text:Left two: pr',
      'text:Right two: a',
      'heading:2 Method',
      'text:Right three:',
      'equation:y = f(x) + g',
      'caption:Figure 1: Re',
      'text:Left four: t',
      'heading:A Proofs of ',
      'text:Right four: ',
    ]);
    const cont = paper.paragraphs.find((p) => p.text.startsWith('Left two'))!;
    expect(cont.text).toContain('the left column continued at the top of the right column');
    expect(cont.pageNumber).toBe(1);
    expect(cont.sectionPath).toEqual(['1 Introduction']);
    expect(paper.paragraphs.find((p) => p.text.startsWith('Left four'))!.pageNumber).toBe(2);
    expect(paper.meta.abstract).toMatch(/^Left one: we study the order/);
    expect(paper.figures).toMatchObject([{ id: 'fig-1', kind: 'figure', label: 'Figure 1', caption: 'Reading order of the two columns.', pageNumber: 1 }]);
  });

  it('extracts the reference list and numeric citation mentions', async () => {
    const paper = await parsePdfBuffer(new Uint8Array(twoColumnPaper()));
    expect(paper.references).toHaveLength(3);
    expect(paper.references.slice(0, 2)).toMatchObject([
      { index: 1, title: 'Reflowing columns in old papers', authors: ['A. Smith', 'B. Doe'], year: 2019 },
      { index: 2, title: 'Reading order matters', arxivId: '1234.56789', year: 2020 },
    ]);
    const texts = paper.citationMentions.map((m) => paper.paragraphs[m.paragraphIndex].text.slice(m.start, m.end));
    expect(texts).toEqual(['[1]', '[1, 2]']);
  });

  it('keeps a single-column PDF in line order', async () => {
    const pdf = makePdf([
      [
        '1 Introduction',
        '',
        'This single column paper has a first paragraph that is long enough to count as body text.',
        'It keeps going on a second line so the reflow sees a proper paragraph of running text.',
        '',
        'A second paragraph follows after a blank line.',
      ],
      ['The second page carries more text so the document has a usable text layer on every page.'],
    ]);
    const paper = await parsePdfBuffer(new Uint8Array(pdf));
    expect(paper.paragraphs.map((p) => p.text.slice(0, 20))).toEqual([
      '1 Introduction',
      'This single column p',
      'A second paragraph f',
      'The second page carr',
    ]);
  });

  it('joins words split at line ends, keeping the hyphen of compounds', async () => {
    const pdf = makePdf([
      [
        'This paragraph uses a left-to-',
        'right language model and a trans-',
        'former encoder so the reflow has to join words that were split across lines.',
        'It keeps going on another line so the page has a usable text layer for parsing.',
        'One more line of ordinary running text makes sure the document passes the text check.',
      ],
    ]);
    const paper = await parsePdfBuffer(new Uint8Array(pdf));
    expect(paper.paragraphs[0].text).toContain('a left-to-right language model and a transformer encoder');
  });

  it('does not take a sentence that begins a line with "Table 2." for the caption of Table 2', async () => {
    const page: PositionedText[] = [
      { x: 72, y: 740, text: '1 Results', size: 12 },
      ...column(72, 720, [
        'The first paragraph of this single column page is long enough to be running text.',
        'It ends here, and the next paragraph mentions the table at the start of a line.',
      ]),
      // the longest line of the page: it runs to the right margin and stops in the middle of its sentence
      ...column(84, 684, ['Results on the selected tasks for every one of the model sizes we trained are all shown in']),
      ...column(72, 672, [
        'Table 2. In this table, we report the average accuracy from five random restarts.',
        'Larger models lead to a strict improvement across all four datasets, even here.',
      ]),
      ...column(110, 560, ['Model   Layers   Accuracy'], 9),
      ...column(110, 548, ['Small   3   77.9'], 9),
      ...column(110, 536, ['Large   24   86.6'], 9),
      ...column(72, 510, ['Table 2: Ablation over model size. Accuracy is the average of five runs.'], 9),
      ...column(72, 480, [
        'A closing paragraph follows the table so the page has more running text below it.',
        'It also keeps going for a second line, which makes it look like ordinary body text.',
      ]),
    ];
    const paper = await parsePdfBuffer(new Uint8Array(makePositionedPdf([page])));
    expect(paper.figures).toMatchObject([{ id: 'tab-2', kind: 'table', caption: 'Ablation over model size. Accuracy is the average of five runs.' }]);
    const mention = paper.paragraphs.find((p) => p.text.includes('Table 2. In this table'))!;
    expect(mention.kind).toBe('text');
    expect(mention.text).toMatch(/^Results on the selected tasks .* are all shown in Table 2\. In this table, we report/);
  });

  it('ends a caption where the table under it begins, even when the rows follow at the same line spacing', async () => {
    const page: PositionedText[] = [
      ...column(72, 740, [
        'A paragraph of running text comes before the table so that the page has a body font.',
        'It has a second line, and a third one follows it to make the usual line spacing clear.',
        'The third line ends the paragraph right here.',
      ]),
      ...column(72, 690, [
        'Table 4: The model generalizes well to English constituency parsing (Results are on Section 23',
        'of WSJ)',
      ]),
      // the table: set in the same size and at the same spacing as the caption
      { x: 207, y: 666, text: 'Parser', size: 10 },
      { x: 334, y: 666, text: 'Training', size: 10 },
      { x: 414, y: 666, text: 'WSJ 23 F1', size: 10 },
      { x: 151, y: 654, text: 'Vinyals & Kaiser el al. (2014) [37] WSJ only, discriminative 88.3', size: 10 },
      { x: 173, y: 642, text: 'Petrov et al. (2006) [29]', size: 10 },
      { x: 303, y: 642, text: 'WSJ only, discriminative 90.4', size: 10 },
      { x: 177, y: 630, text: 'Zhu et al. (2013) [40]', size: 10 },
      { x: 303, y: 630, text: 'WSJ only, discriminative 90.4', size: 10 },
      ...column(72, 590, [
        'Another paragraph follows the table and talks about the results that are listed in it.',
        'It also has a second line so that it reads as ordinary body text of the paper.',
      ]),
    ];
    const paper = await parsePdfBuffer(new Uint8Array(makePositionedPdf([page])));
    expect(paper.figures).toMatchObject([
      { id: 'tab-4', caption: 'The model generalizes well to English constituency parsing (Results are on Section 23 of WSJ)' },
    ]);
  });

  it('keeps the second sentence of a caption with it when a wide table makes the page look two-column', async () => {
    const text = column(
      72,
      740,
      Array.from({ length: 50 }, (_, i) => `Line ${i + 1} of the running text on the first page, which sets the usual line spacing of the paper.`),
    );
    const rows = ['PyTorch Attention', 'Megatron', 'Reformer', 'Local Attention', 'Linformer', 'Smyrf'];
    const page: PositionedText[] = [
      { x: 72, y: 705, text: 'Table 18: Forward pass runtime (ms) of various attention methods, with dropout and with masking.', size: 9 },
      { x: 72, y: 694, text: 'Best in bold, second best underlined.', size: 9 },
      // a table as wide as the page: every row has a gap right at the middle of the page
      ...rows.flatMap((name, i): PositionedText[] => [
        { x: 100, y: 672 - i * 8, text: `${name} 0.21 0.22 0.43 0.55 0.61 0.74 0.83 0.96`, size: 7 },
        { x: 315, y: 672 - i * 8, text: '1.27 4.32 16.47 67.77 128.50 256.10 512.90 1024.2', size: 7 },
      ]),
    ];
    const paper = await parsePdfBuffer(new Uint8Array(makePositionedPdf([text, page])));
    expect(paper.figures).toMatchObject([
      {
        id: 'tab-18',
        caption: 'Forward pass runtime (ms) of various attention methods, with dropout and with masking. Best in bold, second best underlined.',
      },
    ]);
    expect(paper.paragraphs.filter((p) => p.kind === 'text' && p.text.includes('Best in bold'))).toEqual([]);
  });

  it('reads a section heading that comes right after a caption', async () => {
    const page: PositionedText[] = [
      ...column(72, 740, [
        'A paragraph of running text comes first so that the page has a body font to compare with.',
        'It has a second line, and the figure of this page would be drawn right below this text.',
      ]),
      ...column(72, 560, [
        'Figure 4: Validation perplexity of the small and the medium model with two implementations.',
        'Both implementations give the same validation curves as the baseline does.',
      ]),
      { x: 72, y: 515, text: 'E.3 LRA details', size: 12 },
      ...column(72, 496, [
        'We follow the hyperparameters of the benchmark for all the methods that we compare here.',
        'This paragraph belongs to the section whose heading stands right above it on the page.',
      ]),
    ];
    const paper = await parsePdfBuffer(new Uint8Array(makePositionedPdf([page])));
    expect(paper.paragraphs.map((p) => `${p.kind}:${p.text.slice(0, 16)}`)).toEqual([
      'text:A paragraph of r',
      'caption:Figure 4: Valida',
      'heading:E.3 LRA details',
      'text:We follow the hy',
    ]);
    expect(paper.paragraphs[3].sectionPath).toEqual(['E.3 LRA details']);
  });

  it('does not continue a sentence with a table cell at the top of the next column', async () => {
    const page: PositionedText[] = [
      ...column(L, 740, [
        'Left one: this paragraph fills the left column',
        'of the page and its very last line stops in the',
        'middle of a sentence, which then goes on be-',
      ]),
      // top of the right column: a small table, set one size smaller than the text
      { x: 455, y: 740, text: 'top-5 localization err', size: 9 },
      { x: 366, y: 734, text: 'method', size: 9 },
      { x: 458, y: 728, text: 'val', size: 9 },
      { x: 505, y: 728, text: 'test', size: 9 },
      { x: R, y: 716, text: 'OverFeat (ILSVRC 13)', size: 9 },
      { x: 455, y: 716, text: '30.0', size: 9 },
      { x: 503, y: 716, text: '29.9', size: 9 },
      { x: R, y: 704, text: 'ours (ILSVRC 15)', size: 9 },
      { x: 458, y: 704, text: '8.9', size: 9 },
      { x: 505, y: 704, text: '9.0', size: 9 },
      ...column(R, 684, ['Table 14. Comparisons of localization error', 'with other methods on the same dataset.'], 9),
      ...column(R, 650, [
        'low the table in the right column of the page,',
        'where the rest of the paragraph is printed.',
      ]),
    ];
    const paper = await parsePdfBuffer(new Uint8Array(makePositionedPdf([page])));
    const text = paper.paragraphs.find((p) => p.text.startsWith('Left one'))!.text;
    expect(text).not.toContain('top-5');
    expect(text).toMatch(/then goes on below the table in the right column of the page, where the rest/);
  });

  it('reads each of two captions that stand side by side whole', async () => {
    const page: PositionedText[] = [
      ...column(72, 740, [
        'A paragraph of running text comes first so that the page has a body font to compare with.',
        'It has a second line, and the two figures of this page would be drawn side by side below it.',
      ]),
      { x: 72, y: 560, text: 'Figure 1: Runtime of the forward pass for', size: 9 },
      { x: 322, y: 560, text: 'Figure 2: Memory that the attention uses', size: 9 },
      { x: 72, y: 549, text: 'the standard and the tiled attention at', size: 9 },
      { x: 322, y: 549, text: 'as the sequence grows longer.', size: 9 },
      { x: 72, y: 538, text: 'several sequence lengths.', size: 9 },
      ...column(72, 500, [
        'The text of the paper goes on under the two figures with a paragraph of its own here.',
        'This is the second line of that paragraph, which ends the page of this little test paper.',
      ]),
    ];
    const paper = await parsePdfBuffer(new Uint8Array(makePositionedPdf([page])));
    expect(paper.figures).toMatchObject([
      { id: 'fig-1', caption: 'Runtime of the forward pass for the standard and the tiled attention at several sequence lengths.' },
      { id: 'fig-2', caption: 'Memory that the attention uses as the sequence grows longer.' },
    ]);
    // and no line of either caption is left over as text of the paper
    const body = paper.paragraphs.filter((p) => p.kind === 'text').map((p) => p.text).join(' ');
    expect(body).not.toMatch(/tiled attention|several sequence lengths|sequence grows longer/);
    expect(body).toMatch(/drawn side by side below it\..*The text of the paper goes on under the two figures/);
  });

  it('keeps the last line of a caption that stands beside the rows of the table next to it', async () => {
    const names = ['Transformer', 'Linformer [84]', 'Linear Attention [50]', 'Performer [12]'];
    // a first page of text, so that the paper has its usual line spacing
    const text = column(
      72,
      740,
      Array.from({ length: 50 }, (_, i) => `Line ${i + 1} of the running text on the first page, which sets the usual line spacing of the paper.`),
    );
    const page: PositionedText[] = [
      ...column(72, 740, [
        'A paragraph of running text comes first so that the page has a body font to compare with.',
        'It has a second line, and two small tables stand side by side under it, each with a caption.',
      ]),
      { x: 316, y: 440, text: 'Table 6: We report the first Transformer', size: 9 },
      { x: 316, y: 429, text: 'model that can achieve non-random perfor-', size: 9 },
      { x: 316, y: 418, text: 'mance on Path-X and Path-256.', size: 9 },
      { x: 115, y: 412, text: 'Table 5: Long Document performance (mi-', size: 9 },
      { x: 115, y: 401, text: 'cro F1) at different sequence lengths using', size: 9 },
      { x: 360, y: 399, text: 'Model', size: 6.5 },
      { x: 426, y: 399, text: 'Path-X Path-256', size: 6.5 },
      { x: 115, y: 390, text: 'FlashAttention.', size: 9 },
      ...names.flatMap((name, i): PositionedText[] => [
        { x: 350, y: 391 - i * 8, text: name, size: 6.5 },
        { x: 435, y: 391 - i * 8, text: '7', size: 6.5 },
        { x: 467, y: 391 - i * 8, text: '7', size: 6.5 },
      ]),
      { x: 172, y: 371, text: '512 1024 2048 4096 8192 16384', size: 6.6 },
      { x: 118, y: 363, text: 'MIMIC-III [47] 52.8 50.7 51.7 54.6 56.4 57.1', size: 6.6 },
      { x: 131, y: 355, text: 'ECtHR [6] 72.2 74.3 77.1 78.6 80.7 79.2', size: 6.6 },
      ...column(72, 300, [
        'The text of the paper goes on under the two tables with a paragraph of its own here.',
        'This is the second line of that paragraph, which ends the page of this little test paper.',
      ]),
    ];
    const paper = await parsePdfBuffer(new Uint8Array(makePositionedPdf([text, page])));
    expect(paper.figures).toMatchObject([
      { id: 'tab-6', caption: 'We report the first Transformer model that can achieve non-random performance on Path-X and Path-256.' },
      { id: 'tab-5', caption: 'Long Document performance (micro F1) at different sequence lengths using FlashAttention.' },
    ]);
    expect(paper.paragraphs.filter((p) => p.text.includes('FlashAttention') && p.kind !== 'caption')).toEqual([]);
  });

  it.skipIf(!canDraw)('saves a picture of a figure, cut out of the page it is on', async () => {
    const page: PositionedText[] = [
      ...column(72, 740, [
        'A paragraph of running text comes first so that the page has a body font to compare with, and it',
        'runs on over a second line that is as long as the first one, as the lines of a paragraph are.',
        'A third line follows, and the figure of this page is drawn right below this paragraph of text.',
      ]),
      // the figure: two boxes side by side, with a label under each
      { x: 205, y: 548, text: 'encoder', size: 8 },
      { x: 335, y: 548, text: 'decoder', size: 8 },
      ...column(72, 520, ['Figure 1: The two halves of the model, drawn as two boxes that stand side by side on the page.']),
      ...column(72, 480, [
        'The text of the paper goes on under the figure with a paragraph of its own, which is long enough',
        'to run over two lines of the page, so that it reads as running text and not as a part of the figure.',
      ]),
    ];
    const drawn = [
      { x: 180, y: 560, w: 100, h: 80 },
      { x: 310, y: 560, w: 100, h: 80 },
    ];
    const paper = await parsePdfBuffer(new Uint8Array(makePositionedPdf([page], {}, [drawn])), { destDir: dir });
    const fig = paper.figures[0];
    expect(fig).toMatchObject({ id: 'fig-1', pageNumber: 1, imagePath: join(dir, 'figures', 'fig-1.png') });

    // the drawing and its labels with a small margin, three pixels to the point: not the text around it
    const png = readFileSync(fig.imagePath!);
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
    const width = png.readUInt32BE(16) / 3;
    const height = png.readUInt32BE(20) / 3;
    expect(width).toBeGreaterThanOrEqual(230);
    expect(width).toBeLessThan(245);
    expect(height).toBeGreaterThanOrEqual(640 - 548);
    expect(height).toBeLessThan(640 - 548 + 14);
    // where on the page it was cut out, in fractions of the page from the top left corner
    expect(fig.cropRect!.x).toBeCloseTo(176 / 612, 2);
    expect(fig.cropRect!.w).toBeCloseTo(238 / 612, 2);
    expect(fig.cropRect!.y).toBeCloseTo(1 - 644 / 792, 2);
    expect(fig.cropRect!.y + fig.cropRect!.h).toBeLessThan(1 - 530 / 792);
    // and the words printed in it, for the model that writes about the figure
    expect(fig.printedText).toBe('encoder | decoder');
  });

  it.skipIf(!canDraw)('reads the cells of a table off the page, each in its column', async () => {
    const page: PositionedText[] = [
      ...column(72, 740, [
        'A paragraph of running text comes first so that the page has a body font to compare with, and it',
        'runs on over a second line that is as long as the first one, as the lines of a paragraph are.',
        'A third line follows, and the table of this page is set right below this paragraph of text.',
      ]),
      // the table: a rule over it, one under its head and one under it; the middle cell of "Human" is empty
      ...[
        ['System', 'Dev', 'Test'],
        ['BERT', '84.1', '90.9'],
        ['Human', '', '91.2'],
        ['GPT', '81.2', '88.5'],
      ].flatMap((cells, row) =>
        cells.flatMap((text, i) => (text ? [{ x: [200, 300, 370][i], y: 660 - row * 13 - (row ? 4 : 0), text, size: 9 }] : [])),
      ),
      ...column(72, 585, ['Table 1: The results of the systems on the development set and on the test set of the task.']),
      ...column(72, 545, [
        'The text of the paper goes on under the table with a paragraph of its own, which is long enough',
        'to run over two lines of the page, so that it reads as running text and not as a part of the table.',
      ]),
    ];
    const rules = [672, 654, 611].map((y) => ({ x: 190, y, w: 220, h: 0.8 }));
    const paper = await parsePdfBuffer(new Uint8Array(makePositionedPdf([page], {}, [rules])), { destDir: dir });
    const table = paper.figures[0];
    expect(table).toMatchObject({ id: 'tab-1', kind: 'table', imagePath: join(dir, 'figures', 'tab-1.png') });
    expect(table.printedText).toBe('System | Dev | Test\nBERT | 84.1 | 90.9\nHuman |  | 91.2\nGPT | 81.2 | 88.5');
  });

  it('leaves a figure without a picture when nothing is drawn next to its caption', async () => {
    const page: PositionedText[] = [
      ...column(72, 740, [
        'A paragraph of running text comes first so that the page has a body font to compare with, and it',
        'runs on over a second line that is as long as the first one, as the lines of a paragraph are.',
      ]),
      ...column(72, 700, ['Figure 1: The two halves of the model, drawn as two boxes that stand side by side on the page.']),
      ...column(72, 672, [
        'The text of the paper goes on under the figure with a paragraph of its own, which is long enough',
        'to run over two lines of the page, so that it reads as running text and not as a part of the figure.',
      ]),
    ];
    const paper = await parsePdfBuffer(new Uint8Array(makePositionedPdf([page])), { destDir: dir });
    expect(paper.figures).toMatchObject([{ id: 'fig-1', imagePath: null, cropRect: null }]);
    expect(paper.figures[0].printedText ?? null).toBeNull();
    expect(existsSync(join(dir, 'figures'))).toBe(false);
  });

  it('refuses PDFs without a text layer and non-PDF files', async () => {
    await expect(parsePdfBuffer(new Uint8Array(makePdf([[], []])))).rejects.toMatchObject({ code: 'EMPTY_OR_SCANNED_PDF' });
    await expect(parsePdfBuffer(new Uint8Array(Buffer.from('hello world')))).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
  });
});

// ---------------------------------------------------------------------------
// importByIdentifier with an injected fetch (no network)
// ---------------------------------------------------------------------------

type Route = (url: string) => Response | null;

function fakeFetch(routes: Route[]): FetchLike & { urls: string[] } {
  const urls: string[] = [];
  const fn = (async (url: string) => {
    urls.push(url);
    for (const r of routes) {
      const res = r(url);
      if (res) return res;
    }
    return new Response('not found', { status: 404 });
  }) as FetchLike & { urls: string[] };
  fn.urls = urls;
  return fn;
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const html = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
const pdfRes = (buf: Buffer) => new Response(new Uint8Array(buf), { status: 200, headers: { 'content-type': 'application/pdf' } });

describe('PaperParser.importByIdentifier', () => {
  const pdfForHtml = () =>
    makePdf([
      ['Tiny Attention: A Test Paper', 'Attention is quadratic in sequence length N.', '1 Introduction'],
      ['Transformer models [2] are widely used. Approximate methods trade quality.', '2 Method', 'Standard attention computes'],
    ]);

  it('uses arxiv.org/html, downloads figures and the original PDF, and maps paragraphs to pages', async () => {
    const f = fakeFetch([
      (u) => (u === 'https://arxiv.org/html/2401.00001' ? html(latexmlHtml()) : null),
      (u) => (u === 'https://arxiv.org/pdf/2401.00001' ? pdfRes(pdfForHtml()) : null),
      (u) => (u === 'https://arxiv.org/html/2401.00001v1/x1.png' ? new Response(new Uint8Array(PNG), { headers: { 'content-type': 'image/png' } }) : null),
    ]);
    const parser = new PaperParser({ fetch: f });
    const out = await parser.importByIdentifier('https://arxiv.org/abs/2401.00001', dir);
    expect(out.resolved).toEqual({
      arxivId: '2401.00001',
      doi: null,
      absUrl: 'https://arxiv.org/abs/2401.00001',
      pdfUrl: 'https://arxiv.org/pdf/2401.00001',
    });
    expect(out.parsed.origin).toBe('arxiv_html');
    expect(out.pdfPath).toBe(join(dir, 'paper.pdf'));
    expect(existsSync(out.pdfPath!)).toBe(true);
    expect(out.pageCount).toBe(2);
    expect(out.parsed.pageCount).toBe(2);
    const fig = out.parsed.figures.find((x) => x.id === 'fig-1')!;
    expect(fig.imagePath).toBe(join(dir, 'figures', 'fig-1.png'));
    expect(readFileSync(fig.imagePath!)).toEqual(PNG);
    const page = (start: string) => out.parsed.paragraphs.find((p) => p.text.startsWith(start))!.pageNumber;
    expect(page('Attention is quadratic')).toBe(1);
    expect(page('Transformer models')).toBe(2);
    expect(page('2.1 Tiling')).toBe(2); // not found: inherits the previous located page
    expect(f.urls).not.toContain('https://ar5iv.labs.arxiv.org/html/2401.00001');
  });

  it('falls back to ar5iv when arxiv.org/html has no rendering', async () => {
    const f = fakeFetch([
      (u) => (u === 'https://arxiv.org/html/2401.00001' ? html('<html><body>No HTML for this paper</body></html>') : null),
      (u) => (u === 'https://ar5iv.labs.arxiv.org/html/2401.00001' ? html(latexmlHtml()) : null),
    ]);
    const out = await new PaperParser({ fetch: f }).importByIdentifier('2401.00001', dir);
    expect(out.parsed.origin).toBe('arxiv_html');
    expect(out.pdfPath).toBeNull();
    expect(out.parsed.references).toHaveLength(3);
  });

  it('falls back to parsing the downloaded PDF when no HTML exists', async () => {
    const f = fakeFetch([(u) => (u === 'https://arxiv.org/pdf/2401.00002v1' ? pdfRes(twoColumnPaper()) : null)]);
    const out = await new PaperParser({ fetch: f }).importByIdentifier('arXiv:2401.00002v1', dir);
    expect(out.parsed.origin).toBe('pdf');
    expect(out.parsed.meta.arxivId).toBe('2401.00002');
    expect(out.parsed.references).toHaveLength(3);
  });

  it('throws FETCH_FAILED when nothing can be downloaded', async () => {
    const f: FetchLike = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(new PaperParser({ fetch: f }).importByIdentifier('2401.00001', dir)).rejects.toMatchObject({ code: 'FETCH_FAILED' });
  });

  it('resolves a DOI to its arXiv version through Semantic Scholar', async () => {
    const f = fakeFetch([
      (u) =>
        u.startsWith('https://api.semanticscholar.org/graph/v1/paper/DOI:10.1145%2F3530811')
          ? Response.json({ externalIds: { ArXiv: '2401.00001', DOI: '10.1145/3530811' } })
          : null,
      (u) => (u === 'https://arxiv.org/html/2401.00001' ? html(latexmlHtml()) : null),
    ]);
    const out = await new PaperParser({ fetch: f }).importByIdentifier('https://doi.org/10.1145/3530811', dir);
    expect(out.resolved).toMatchObject({ arxivId: '2401.00001', doi: '10.1145/3530811' });
    expect(out.parsed.meta.doi).toBe('10.1145/3530811');
  });

  it('resolves a DOI through the arXiv API when Semantic Scholar has no arXiv id', async () => {
    const atom = '<feed><entry><id>http://arxiv.org/abs/2401.00001v2</id></entry></feed>';
    const f = fakeFetch([
      (u) => (u.startsWith('https://api.semanticscholar.org/') ? Response.json({ externalIds: {} }) : null),
      (u) => (u.startsWith('https://export.arxiv.org/api/query') ? new Response(atom) : null),
      (u) => (u === 'https://arxiv.org/html/2401.00001' ? html(latexmlHtml()) : null),
    ]);
    const out = await new PaperParser({ fetch: f }).importByIdentifier('10.1145/3530811', dir);
    expect(out.resolved.arxivId).toBe('2401.00001');
  });

  it('throws NOT_ON_ARXIV for a DOI without an arXiv version', async () => {
    const f = fakeFetch([
      (u) => (u.startsWith('https://api.semanticscholar.org/') ? Response.json({ externalIds: { DOI: 'x' } }) : null),
      (u) => (u.startsWith('https://export.arxiv.org/api/query') ? new Response('<feed></feed>') : null),
    ]);
    await expect(new PaperParser({ fetch: f }).importByIdentifier('10.1145/3530811', dir)).rejects.toMatchObject({ code: 'NOT_ON_ARXIV' });
  });

  it('finds the pages of a paper read before they were looked for as they are now, and only of those', async () => {
    const f = fakeFetch([
      (u) => (u === 'https://arxiv.org/html/2401.00001' ? html(latexmlHtml()) : null),
      (u) => (u === 'https://arxiv.org/pdf/2401.00001' ? pdfRes(pdfForHtml()) : null),
    ]);
    const parser = new PaperParser({ fetch: f });
    const { parsed, pdfPath } = await parser.importByIdentifier('2401.00001', dir);
    expect(await parser.findPages(pdfPath!, parsed)).toBeNull();

    const { pagesFoundBy: _gone, ...old } = structuredClone(parsed);
    for (const p of old.paragraphs) p.pageNumber = 1;
    expect(await parser.findPages(pdfPath!, old)).toEqual(parsed);
    expect(old.paragraphs.every((p) => p.pageNumber === 1)).toBe(true);
    expect(await parser.findPages(pdfPath!, { ...old, origin: 'pdf' })).toBeNull();
  });

  it('parsePdf writes nothing outside destDir and refuses scanned PDFs', async () => {
    const file = join(dir, 'scan.pdf');
    writeFileSync(file, makePdf([[], []]));
    await expect(new PaperParser({ fetch: fakeFetch([]) }).parsePdf(file, dir)).rejects.toMatchObject({ code: 'EMPTY_OR_SCANNED_PDF' });
  });
});
