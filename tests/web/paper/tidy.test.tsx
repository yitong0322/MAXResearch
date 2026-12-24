// 整理, at the end of the view bar: in the boxes and in the tree it puts cards with a line between them near each other
// and arranges all of it anew, as one step that can be undone. How the boxes stand is kept with the document.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { moveSection } from '../../../src/shared/framework';
import { ViewBar } from '../../../src/web/components/paper/ViewBar';
import { openPaper, piece, settled, showCanvas, store } from '../../helpers/canvas';
import { cardId, makePaper, nodeId, type Section } from '../../helpers/paper';

const leaves = (...titles: string[]): Section[] => titles.map((title, i) => ({ title, pages: [i + 1, i + 1] }));
const seven = () => makePaper({ pageCount: 12, tree: [{ title: 'A', kids: leaves('s1', 's2', 's3', 's4', 's5', 's6', 's7') }], links: [['s1', 's7', 'supports_claim']] });
const five = () => makePaper({ pageCount: 12, tree: [{ title: 'A', kids: leaves('s1', 's2', 's3', 's4', 's5') }] });
const order = () => store().snapshot!.treeNodes.filter((n) => n.parentId === nodeId('A')).sort((a, b) => a.order - b.order).map((n) => n.title);
const tidyButton = () => screen.queryByRole('button', { name: '整理' });
/** Where each card stands. */
const places = () => Object.fromEntries(['s1', 's2', 's3', 's4', 's5'].map((t) => [t, piece(cardId(t))!.style.transform]));
const top = (transform: string) => Number(/, (-?[\d.]+)px/.exec(transform)?.[1] ?? 0);
/** The last of the five carried to the front: the four others keep their row, it gets one of its own (all five arranged
 * anew would be four and one again). */
const lastFirst = () => act(() => store().change((s) => moveSection(s, nodeId('s5'), { parentId: nodeId('A'), beforeId: nodeId('s1') })));

describe('整理', () => {
  it('is at the end of the view bar beside the boxes and the tree, not beside the whole file', async () => {
    await openPaper(seven(), 'read');
    render(<ViewBar />);
    expect(tidyButton()).toBeNull();
    for (const view of ['nested', 'tree'] as const) {
      act(() => store().setView(view));
      expect(tidyButton()).toBeInTheDocument();
    }
  });

  it('puts the cards with a line between them near each other, as one step to undo', async () => {
    await openPaper(seven(), 'nested');
    render(<ViewBar />);
    fireEvent.click(tidyButton()!);
    await settled();
    expect(order()).toEqual(['s1', 's2', 's3', 's4', 's7', 's5', 's6']);
    act(() => store().undo());
    expect(order()).toEqual(['s1', 's2', 's3', 's4', 's5', 's6', 's7']);
  });

  it('arranges the boxes anew; one step back brings back how they stood', async () => {
    await openPaper(five(), 'nested');
    render(<ViewBar />);
    lastFirst();
    await settled();
    const left = places();
    expect(top(left.s5)).toBeLessThan(top(left.s1));
    fireEvent.click(tidyButton()!);
    await settled();
    const tidied = places();
    expect(top(tidied.s5)).toBe(top(tidied.s1));
    act(() => store().undo());
    await settled();
    expect(places()).toEqual(left);
    act(() => store().redo());
    await settled();
    expect(places()).toEqual(tidied);
  });
});

describe('how the boxes stand', () => {
  it('is kept with the document: opened again, it stands as it was left', async () => {
    const shown = await openPaper(five(), 'nested');
    lastFirst();
    await settled();
    const left = places();
    expect(top(left.s5)).toBeLessThan(top(left.s1));
    shown.unmount();
    const saved = store().snapshot!;
    store().reset();
    store().loadSnapshot(saved);
    await showCanvas();
    expect(places()).toEqual(left);
  });
});
