import { describe, expect, it } from 'vitest';
import { printedText, symbolMarks, type TextRun } from '../../src/server/parser/figureText';

/** A run of text 5 points wide per letter (9 point type unless said otherwise). */
function run(x0: number, y: number, text: string, fontSize = 9): TextRun {
  return { text, x0, x1: x0 + text.length * 5, y, fontSize };
}

/** One line of the page: runs on the same baseline. */
function line(y: number, ...cells: Array<[number, string]>): TextRun[] {
  return cells.map(([x, text]) => run(x, y, text));
}

const whole = { x0: 0, x1: 612, y0: 0, y1: 792 };

describe('printedText', () => {
  it('reads a table line by line, the cells of a line set apart', () => {
    const lines = [
      line(700, [100, 'System'], [200, 'Dev'], [260, 'Test']),
      line(688, [100, 'BERT'], [200, '84.1'], [260, '90.9']),
      line(676, [100, 'GPT'], [200, '81.2'], [260, '88.5']),
    ];
    expect(printedText(lines, whole, 'table')).toBe('System | Dev | Test\nBERT | 84.1 | 90.9\nGPT | 81.2 | 88.5');
  });

  it('goes from the top of the page down, whatever order the lines come in', () => {
    const lines = [
      line(676, [200, '81.2'], [100, 'GPT']),
      line(700, [200, 'Dev'], [100, 'System']),
      line(688, [100, 'BERT'], [200, '84.1']),
    ];
    expect(printedText(lines, whole, 'table')).toBe('System | Dev\nBERT | 84.1\nGPT | 81.2');
  });

  it('keeps an empty cell empty, so that a number stays under its head', () => {
    const lines = [
      line(700, [100, 'System'], [200, 'EM'], [260, 'F1']),
      line(688, [200, '392k'], [260, '67k']), // nothing in the first column
      line(676, [100, 'Human'], [260, '91.2']), // nothing in the middle
      line(664, [100, 'BERT'], [200, '84.1'], [260, '90.9']),
    ];
    expect(printedText(lines, whole, 'table')).toBe('System | EM | F1\n | 392k | 67k\nHuman |  | 91.2\nBERT | 84.1 | 90.9');
  });

  it('keeps two columns apart under a head that spans both, and puts the head over the first of them', () => {
    const body = (y: number, name: string, a: string, b: string, c: string, d: string) =>
      line(y, [83, name], [197, a], [223, b], [249, c], [275, d]);
    const lines = [
      // "Dev" 212-227 and "Test" 264-284 each lie over the gap between their two columns
      line(768, [83, 'System'], [212, 'Dev'], [264, 'Test']),
      line(758, [202, 'EM'], [228, 'F1'], [254, 'EM'], [280, 'F1']),
      body(733, 'Human', '-', '-', '82.3', '91.2'),
      body(723, 'nlnet', '-', '-', '86.0', '91.7'),
      body(713, 'QANet', '-', '-', '84.5', '90.5'),
      body(703, 'BiDAF', '-', '85.6', '-', '85.8'),
      body(693, 'Reader', '81.2', '87.9', '82.3', '88.5'),
    ];
    expect(printedText(lines, whole, 'table')!.split('\n')).toEqual([
      'System | Dev |  | Test',
      ' | EM | F1 | EM | F1',
      'Human | - | - | 82.3 | 91.2',
      'nlnet | - | - | 86.0 | 91.7',
      'QANet | - | - | 84.5 | 90.5',
      'BiDAF | - | 85.6 | - | 85.8',
      'Reader | 81.2 | 87.9 | 82.3 | 88.5',
    ]);
  });

  it('takes the columns from the rows of numbers, not from where two wide heads happen to overlap', () => {
    const lines = [
      // "NER" 238-253 stands over the gap between its two columns, "Feature-based" 248-313 reaches under it
      line(724, [100, 'Task'], [238, 'NER']),
      line(712, [188, 'Fine-tune'], [248, 'Feature-based']),
      line(700, [100, '80%'], [200, '84.2'], [270, '94.9']),
      line(688, [100, '100%'], [200, '84.3'], [270, '94.0']),
      line(676, [100, '60%'], [200, '84.1'], [270, '94.6']),
      line(664, [100, '40%'], [200, '84.4'], [270, '94.7']),
    ];
    expect(printedText(lines, whole, 'table')!.split('\n')).toEqual([
      'Task |  | NER',
      ' | Fine-tune | Feature-based',
      '80% | 84.2 | 94.9',
      '100% | 84.3 | 94.0',
      '60% | 84.1 | 94.6',
      '40% | 84.4 | 94.7',
    ]);
  });

  it('prints a line that is one piece as it is, and does not let it close the gaps between the columns', () => {
    const lines = [
      line(700, [100, 'System'], [200, 'Dev'], [260, 'Test']),
      line(688, [110, 'Top Leaderboard Systems (Dec 10th, 2018)']), // 110-310, over all three columns
      line(676, [100, 'BERT'], [200, '84.1'], [260, '90.9']),
      line(664, [100, 'Human'], [260, '91.2']),
    ];
    expect(printedText(lines, whole, 'table')).toBe(
      'System | Dev | Test\nTop Leaderboard Systems (Dec 10th, 2018)\nBERT | 84.1 | 90.9\nHuman |  | 91.2',
    );
  });

  it('reads the pieces of one cell as one cell', () => {
    const lines = [
      line(700, [83, 'System'], [200, 'Dev'], [260, 'Test']),
      // "BERT", its subscript set right against it, and "(Single)" a word space further on
      [run(83, 688, 'BERT'), run(103, 686.5, 'BASE', 6), run(126, 688, '(Single)'), run(200, 688, '80.8'), run(260, 688, '88.5')],
      line(676, [83, 'GPT'], [200, '81.2'], [260, '88.5']),
    ];
    expect(printedText(lines, whole, 'table')).toBe('System | Dev | Test\nBERT_BASE (Single) | 80.8 | 88.5\nGPT | 81.2 | 88.5');
  });

  it('keeps a long cell in its own column when it runs on over the next one', () => {
    const lines = [
      line(700, [100, 'Method'], [200, 'Top-1'], [260, 'Top-5']),
      line(688, [100, 'plain'], [200, '27.94'], [260, '9.52']),
      line(676, [100, 'ResNet'], [200, '25.03'], [260, '7.76']),
      // 100-215, and the number of this row set 5 points after it
      line(664, [100, 'a very long method name'], [220, '22.85'], [260, '6.71']),
    ];
    expect(printedText(lines, whole, 'table')!.split('\n').at(-1)).toBe('a very long method name | 22.85 | 6.71');
  });

  it('keeps a column apart that few rows have a cell in, under a remark that runs across them all', () => {
    const lines = [
      line(760, [100, 'N'], [150, 'h'], [200, 'dk'], [250, 'PPL']),
      line(748, [100, '6'], [150, '8'], [200, '64'], [250, '4.92']),
      line(736, [150, '1'], [200, '512'], [250, '5.29']),
      line(724, [200, '16'], [250, '5.16']),
      line(712, [100, '2'], [250, '6.11']),
      line(700, [100, 'positional embedding instead'], [250, '4.92']), // 100-240
    ];
    expect(printedText(lines, whole, 'table')!.split('\n')).toEqual([
      'N | h | dk | PPL',
      '6 | 8 | 64 | 4.92',
      ' | 1 | 512 | 5.29',
      ' |  | 16 | 5.16',
      '2 |  |  | 6.11',
      'positional embedding instead |  |  | 4.92',
    ]);
  });

  it('keeps the whole of a cell that spans two columns together', () => {
    const lines = [
      line(700, [100, 'Model'], [200, 'EN-DE'], [260, 'EN-FR']),
      line(688, [100, 'ConvS2S'], [200, '9.6'], [260, '1.5']),
      line(676, [100, 'MoE'], [200, '2.0'], [260, '1.2']),
      // one number for both columns, set across them (208-276) in two runs a word space apart
      [run(100, 664, 'Transformer'), run(208, 664, '3.3 ·'), run(236, 664, '10 FLOPs')],
    ];
    expect(printedText(lines, whole, 'table')!.split('\n').at(-1)).toBe('Transformer | 3.3 · 10 FLOPs');
  });

  it('marks an exponent and an index, so that ten to the twentieth is not read as 1020', () => {
    const lines = [
      line(700, [100, 'Model'], [200, 'Cost']),
      [run(100, 688, 'ConvS2S'), run(200, 688, '1.5 · 10'), run(240, 691.5, '20', 6)],
      [run(100, 676, 'd'), run(105, 674.5, 'model', 6), run(200, 676, '512')],
      // smaller type on the same baseline is neither
      [run(100, 664, 'BERT'), run(120, 664, 'LARGE', 6), run(200, 664, '340M')],
    ];
    expect(printedText(lines, whole, 'table')).toBe('Model | Cost\nConvS2S | 1.5 · 10^20\nd_model | 512\nBERTLARGE | 340M');
  });

  it('gives a cell that stands in no column a column of its own', () => {
    const lines = [
      // three heads, and under the last two the numbers of each row come off the page as one piece
      line(700, [100, 'sys'], [200, 'sofa'], [250, 'train'], [285, 'tv']),
      line(688, [100, 'base'], [200, '73.9'], [250, '83.0 72.6']),
      line(676, [100, 'more'], [200, '79.8'], [250, '85.3 72.0']),
    ];
    expect(printedText(lines, whole, 'table')).toBe('sys | sofa | train | tv\nbase | 73.9 | 83.0 72.6\nmore | 79.8 | 85.3 72.0');
  });

  it('reads the cross and the check mark of a dingbats font as marks, not as the digits that have their codes', () => {
    const set = (font: string, x0: number, y: number, text: string, fontSize = 9): TextRun => ({ ...run(x0, y, text, fontSize), font });
    const lines = [
      [set('text', 100, 700, 'Model'), set('text', 200, 700, 'Path-X'), set('text', 260, 700, 'Layers')],
      // on the baseline of this row the other column of the page has a line of its text, in larger type
      [set('text', 100, 688, 'Transformer'), set('marks', 200, 688, '7'), set('text', 260, 688, '7'), set('text', 340, 688, 'the text of the paper', 12)],
      [set('text', 100, 676, 'FlashAttention'), set('marks', 200, 676, '3'), set('text', 260, 676, '3')],
    ];
    const table = { ...whole, x1: 330 };
    expect(printedText(lines, table, 'table')).toBe('Model | Path-X | Layers\nTransformer | ✗ | 7\nFlashAttention | ✓ | 3');
  });

  it('leaves a digit a digit in a font that prints other things too, or prints it small, or only once', () => {
    const set = (font: string, x0: number, y: number, text: string, fontSize = 9): TextRun => ({ ...run(x0, y, text, fontSize), font });
    const lines = [
      [set('text', 100, 700, 'Model'), set('text', 200, 700, 'Layers'), set('text', 260, 700, 'Params')],
      // the best values in bold: one of them is not a single digit
      [set('text', 100, 688, 'small'), set('bold', 200, 688, '6'), set('bold', 260, 688, '84.1')],
      [set('text', 100, 676, 'large'), set('bold', 200, 676, '8'), set('text', 260, 676, '10'), { ...set('script', 270, 679.5, '6', 6), x1: 274 }],
      [set('text', 100, 664, 'huge'), set('text', 200, 664, '12'), set('text', 260, 664, '10'), { ...set('script', 270, 667.5, '8', 6), x1: 274 }],
      [set('text', 100, 652, 'note'), set('once', 200, 652, '4')],
    ];
    expect(printedText(lines, whole, 'table')).toBe('Model | Layers | Params\nsmall | 6 | 84.1\nlarge | 8 | 10^6\nhuge | 12 | 10^8\nnote | 4');
  });

  it('keeps a mark for a symbol the font does not name, in the cell it stands in', () => {
    expect(symbolMarks('\u0006')).toBe('\uFFFD'); // a plus-minus that comes off the page as its bare code
    expect(symbolMarks(' \u0000\u000C')).toBe(' \uFFFD\uFFFD');
    expect(symbolMarks('Nvidia\u0003MLPerf')).toBe('Nvidia\u0003MLPerf'); // inside a word it is what some fonts mean a space by
    expect(symbolMarks('20.0')).toBe('20.0');
    const lines = [
      line(700, [100, 'Model'], [200, 'Minutes']),
      [run(100, 688, 'MLPerf'), run(200, 688, '20.0'), run(222, 688, symbolMarks('\u0006')), run(229, 688, '1.5')],
    ];
    expect(printedText(lines, whole, 'table')).toBe('Model | Minutes\nMLPerf | 20.0 \uFFFD 1.5');
  });

  it('leaves out the pieces a font builds a tall bracket from', () => {
    const lines = [
      line(700, [100, 'layer'], [200, '18-layer']),
      line(688, [190, '\uF8EE'], [250, '\uF8F9']),
      line(676, [100, 'conv2'], [190, '\uF8F0'], [200, '3×3, 64']),
    ];
    expect(printedText(lines, whole, 'table')).toBe('layer | 18-layer\nconv2 | 3×3, 64');
  });

  it('leaves out what is printed outside the rectangle', () => {
    const lines = [
      line(720, [100, 'A line of the text above the table.']),
      line(700, [100, 'System'], [200, 'Dev'], [400, 'beside']),
      line(688, [100, 'BERT'], [200, '84.1'], [400, 'it']),
      line(660, [100, 'Table 1: The caption under it.']),
    ];
    expect(printedText(lines, { x0: 90, x1: 300, y0: 680, y1: 712 }, 'table')).toBe('System | Dev\nBERT | 84.1');
  });

  it('reads the labels of a drawing line by line', () => {
    const lines = [
      line(700, [120, '84']),
      line(660, [120, '80']),
      line(640, [150, '200'], [250, '400'], [350, '600']),
      line(625, [200, 'Pre-training Steps (Thousands)']),
    ];
    expect(printedText(lines, whole, 'figure')).toBe('84\n80\n200 | 400 | 600\nPre-training Steps (Thousands)');
  });

  it('sets the labels of a drawing apart and looks for no columns in it', () => {
    const lines = [
      line(700, [100, 'encoder'], [200, 'decoder'], [300, 'softmax']),
      line(688, [100, 'weight'], [300, 'layer']),
      line(676, [130, 'attention'], [230, 'output']),
    ];
    expect(printedText(lines, whole, 'figure')).toBe('encoder | decoder | softmax\nweight | layer\nattention | output');
    // read as a table, the second line would keep the place of its empty cell
    expect(printedText(lines, whole, 'table')!.split('\n')[1]).toBe('weight |  | layer');
  });

  it('takes a bare code in a drawing for the space of its font, not for a symbol', () => {
    const at = (x0: number, x1: number, text: string): TextRun => ({ text, x0, x1, y: 700, fontSize: 9 });
    const lines = [[at(100, 120, 'F(x)'), at(120.5, 123, symbolMarks('\u0003')), at(123.5, 128.5, '+'), at(129, 131.5, symbolMarks('\u0003')), at(132, 137, 'x')]];
    expect(printedText(lines, whole, 'figure')).toBe('F(x) + x');
    expect(printedText(lines, whole, 'table')).toBe('F(x)\uFFFD+\uFFFDx');
  });

  it('stops at the limit, on a whole line', () => {
    const lines = Array.from({ length: 50 }, (_, i) => line(700 - i * 12, [100, `row${i}`], [200, '1.0']));
    const text = printedText(lines, whole, 'table', 100)!;
    expect(text.length).toBeLessThanOrEqual(100);
    expect(text.startsWith('row0 | 1.0\nrow1 | 1.0\n')).toBe(true);
    expect(text.endsWith('\n…')).toBe(true);
    expect(text.split('\n').slice(0, -1).every((l) => /^row\d+ \| 1\.0$/.test(l))).toBe(true);
  });

  it('is null when nothing is printed there', () => {
    expect(printedText([line(700, [100, 'System'])], { x0: 0, x1: 612, y0: 0, y1: 600 }, 'table')).toBeNull();
    expect(printedText([], whole, 'figure')).toBeNull();
  });
});
