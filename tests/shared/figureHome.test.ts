import { describe, expect, it } from 'vitest';
import { createBox } from '../../src/shared/factories';
import { byPlace, homeOfFigure } from '../../src/shared/figureHome';
import type { FoldBox } from '../../src/shared/types';
import { cardId, makePaper, type Section } from '../helpers/paper';

const cards = (tree: Section[]) => makePaper({ tree }).boxes.filter((b): b is FoldBox => b.type === 'fold');
const home = (tree: Section[], label: string, page: number | null = null, linked: string[] = []) => homeOfFigure({ label, pageNumber: page, sourceId: 'src' }, cards(tree), linked.map(cardId));

describe('the card a figure stands with', () => {
  it('is the one whose words speak of it most', () => {
    const tree = [{ title: 'A', text: ['As Fig. 3 shows.'] }, { title: 'B', text: ['Figure 3 is clear.', 'See Fig. 3(a) again.'] }, { title: 'C', text: ['Fig. 30 and Fig. 13.'] }];
    expect(home(tree, 'Figure 3')).toBe(cardId('B'));
  });

  it.each([
    ['TABLE II', 'We list them in Table II.'],
    ['Table 2', 'We list them in Tab. 2.'],
    ['Fig. 4', 'as in Figs. 3 and 4'],
    ['Fig. 4', 'as in Figures 3, 4 and 7'],
    ['Fig. 4', 'as in Figs. 3–5'],
    ['Figure S2', 'see Fig. S2'],
    ['Table 2', 'in Table II'],
  ])('knows %s by "%s"', (label, words) => {
    expect(home([{ title: 'A', text: ['Nothing here.'] }, { title: 'B', text: [words] }], label)).toBe(cardId('B'));
  });

  it('is not fooled by a table with the number of a figure', () => {
    expect(home([{ title: 'A', text: ['In Table 1 we see.'] }, { title: 'B', text: ['In Fig. 1 we see.'] }], 'Fig. 1')).toBe(cardId('B'));
  });

  it('of those that speak of it as often, is the one it has a line to, then the nearest to its page', () => {
    const tree = [{ title: 'A', pages: [2, 2] as [number, number] }, { title: 'B', pages: [5, 5] as [number, number] }].map((s) => ({
      ...s, card: { paragraphs: [{ sourceParagraphIndex: 0, kind: 'text' as const, text: 'See Fig. 1.', pageNumber: s.pages[0], sentences: [] }] },
    }));
    expect(home(tree, 'Fig. 1', 5)).toBe(cardId('B'));
    expect(home(tree, 'Fig. 1', 5, ['A'])).toBe(cardId('A'));
  });

  it('when none speaks of it, is the nearest to its page of those it has a line to', () => {
    const tree: Section[] = [{ title: 'A', pages: [2, 2] }, { title: 'B', pages: [8, 9] }, { title: 'C', pages: [9, 9] }];
    expect(home(tree, 'Table I', 9, ['A', 'B'])).toBe(cardId('B'));
  });

  it('else the card of its page, and none when nothing tells', () => {
    const tree: Section[] = [{ title: 'A', pages: [2, 2] }, { title: 'B', pages: [8, 9] }];
    expect(home(tree, 'Table I', 4)).toBe(cardId('A'));
    expect(home(tree, 'Table I', null)).toBeNull();
    expect(home([], 'Table I', 4)).toBeNull();
  });
});

it('figures in the order of the paper: by page, on one page by number; one without a page comes last', () => {
  const figure = (label: string, pageNumber: number | null) => createBox({ type: 'figure_table', workspaceId: 'ws', payload: { label, pageNumber } }).payload;
  const some = [figure('Fig. 12', 7), figure('TABLE II', 3), figure('Fig. 1', null), figure('Fig. 9', 7), figure('Fig. 2(a)', 3)];
  expect(some.sort(byPlace).map((f) => f.label)).toEqual(['TABLE II', 'Fig. 2(a)', 'Fig. 9', 'Fig. 12', 'Fig. 1']);
});
