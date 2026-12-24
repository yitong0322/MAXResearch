// Lines between cards in the boxes and in the tree are faint and without their names, but for those of the card that is
// picked, of the line that is picked or pointed at; the cards at the other ends of those are ringed. In the whole file all
// lines stay as they are: there are only lines between neighbours.
import { act, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { pickBoxes, pickLink, pickSection } from '../../../src/web/store/picked';
import { openPaper, settled } from '../../helpers/canvas';
import { cardId, makePaper, nodeId, type Figure } from '../../helpers/paper';

const shape: Parameters<typeof makePaper>[0] = {
  pageCount: 12,
  tree: [
    { title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [3, 4] }, { title: 'c', pages: [5, 6] }] },
    { title: 'B', kids: [{ title: 'd', pages: [7, 8] }, { title: 'e', pages: [9, 12] }] },
  ],
};
const paper = () => makePaper({ ...shape, links: [['a', 'b', 'supports_claim'], ['b', 'c', 'ablation_proof'], ['d', 'e', 'citation_ref']] });
const lit = () => Object.fromEntries([...document.querySelectorAll<SVGGElement>('g.mx-link')].map((g) => [g.dataset.line, g.dataset.lit]));
const names = () => [...document.querySelectorAll('.mx-link-name')].map((n) => n.textContent);
const ends = () => [...document.querySelectorAll<SVGElement>('.mx-end')].map((r) => r.dataset.end);
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

describe('lines in the boxes and the tree', () => {
  it('are faint and say nothing until a card of theirs is picked; then the cards at their other ends are ringed', async () => {
    await openPaper(paper(), 'nested');
    expect(lit()).toEqual({ 'edge 0': 'false', 'edge 1': 'false', 'edge 2': 'false' });
    expect([names(), ends()]).toEqual([[], []]);
    act(() => pickBoxes([cardId('b')]));
    await settled();
    expect(lit()).toEqual({ 'edge 0': 'true', 'edge 1': 'true', 'edge 2': 'false' });
    expect(names()).toEqual(['实验数据支撑', '消融印证']);
    expect(ends()).toEqual([cardId('a'), cardId('c')]);
  });

  it('a line that is picked is clear, and both its cards are ringed', async () => {
    await openPaper(paper(), 'nested');
    act(() => pickLink('edge 1'));
    await settled();
    expect(lit()).toEqual({ 'edge 0': 'false', 'edge 1': 'true', 'edge 2': 'false' });
    expect(ends()).toEqual([cardId('b'), cardId('c')]);
  });

  it('a line pointed at shows itself and its name, a moment longer than the pointer is on it', async () => {
    await openPaper(paper(), 'nested');
    const hit = document.querySelector('g.mx-link[data-line="edge 2"] .mx-link-hit')!;
    fireEvent.pointerEnter(hit);
    expect(lit()['edge 2']).toBe('true');
    expect([names(), ends()]).toEqual([['引用'], [cardId('d'), cardId('e')]]);
    fireEvent.pointerLeave(hit);
    fireEvent.pointerEnter(document.querySelector('.mx-link-name')!); // on the way to its name
    await wait(400);
    expect(names()).toEqual(['引用']);
    fireEvent.pointerLeave(document.querySelector('.mx-link-name')!);
    await wait(400);
    expect([lit()['edge 2'], names()]).toEqual(['false', []]);
  });

  it('in the tree: those of the name that is picked', async () => {
    await openPaper(paper(), 'tree');
    expect([Object.values(lit()), names()]).toEqual([['false', 'false', 'false'], []]);
    act(() => pickSection(nodeId('a')));
    await settled();
    expect(lit()).toEqual({ 'edge 0': 'true', 'edge 1': 'false', 'edge 2': 'false' });
    expect([names(), ends()]).toEqual([['实验数据支撑'], [`label:${nodeId('b')}`]]);
  });

  it('a card that tells of a figure has the lines of that figure: with their names, the card they go to ringed', async () => {
    const figures: Figure[] = [{ label: 'Fig. 1', page: 1, home: 'a', proves: [['e', 'supports_claim']] }];
    await openPaper(makePaper({ ...shape, figures }), 'nested', 'takeaway');
    expect(lit()).toEqual({});
    act(() => pickBoxes([cardId('a')]));
    await settled();
    expect(lit()).toEqual({ 'Fig. 1 → e': 'true' });
    expect([names(), ends()]).toEqual([['实验数据支撑'], [cardId('e')]]);
  });

  it('in the whole file they stay as they are, every one with its name', async () => {
    await openPaper(paper(), 'read');
    expect(lit()).toEqual({ 'edge 0': 'true', 'edge 1': 'true', 'edge 2': 'true' });
    expect(names()).toEqual(['实验数据支撑', '消融印证', '引用']);
  });
});
