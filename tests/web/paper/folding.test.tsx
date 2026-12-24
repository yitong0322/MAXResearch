// Full / Takeaway / Topic: the file folded, not another text instead of it. A row opens where it stands, to the pages and
// cards it is made of; what one has marked and written can be seen on it as long as it is folded.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox } from '../../../src/shared/factories';
import { useSidebarUi } from '../../../src/web/store/sidebarUi';
import { useSight } from '../../../src/web/store/sight';
import { ROOM } from '../../../src/web/views/stage';
import { onScreen, openPaper, piece, pieceIds, settled, store, viewport } from '../../helpers/canvas';
import { cardId, highlight, makePaper, nodeId, onPage } from '../../helpers/paper';

const paper = () =>
  makePaper({
    title: 'Point Features',
    tree: [
      {
        title: 'Harris',
        kids: [
          { title: '窗口平移', pages: [1, 2] },
          { title: '结构张量', pages: [3, 5] },
        ],
      },
      { title: 'SIFT', kids: [{ title: '尺度空间', pages: [6, 8] }, { title: '描述子', pages: [9, 12] }] },
    ],
    extras: (ws) => [
      createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('结构张量'), payload: { markdownContent: '## 记住 $R$\n后面还有' } }),
      createBox({
        type: 'qa', workspaceId: ws, id: 'qa', homeId: cardId('结构张量'),
        payload: { messages: [{ id: 'q', role: 'user', content: 'k 为什么取 0.04？', createdAt: '' }, { id: 'r', role: 'assistant', content: '经验值。\n太大漏边。', createdAt: '' }] },
      }),
      createBox({ type: 'note', workspaceId: ws, id: 'on words', page: { sourceId: 'src', page: 4, y: 0.2 }, payload: { markdownContent: '期中考过', quote: onPage(4, '两个特征值') } }),
      highlight(ws, 'marked', onPage(5, 'R 大于阈值'), 'green'),
      createBox({ type: 'interactive', workspaceId: ws, id: 'demo', homeId: cardId('尺度空间'), payload: { title: '拖动尺度' } }),
    ],
  });
const row = (title: string) => piece(`gist:${nodeId(title)}`)!;
const line = (title: string) => piece(`label:${nodeId(title)}`)!;
const fold = (title: string) => screen.getByRole('button', { name: new RegExp(`^(展开|收起) ${title}$`) });
const press = async (el: Element) => {
  fireEvent.click(el);
  await settled();
};
const pages = () => pieceIds().filter((id) => id.startsWith('page:')).map((id) => Number(id.split(':')[2]));

describe('Takeaway: a row for each section', () => {
  it('in its order under the name of its chapter, in a sentence, with its pages; no page and no card', async () => {
    await openPaper(paper(), 'read', 'takeaway');
    expect(pieceIds()).toEqual(['Harris', '窗口平移', '结构张量', 'SIFT', '尺度空间', '描述子'].map((t) => `${t === 'Harris' || t === 'SIFT' ? 'heading' : 'gist'}:${nodeId(t)}`));
    expect(row('描述子')).toHaveTextContent(/^描述子 的一句话。 ?P\.9–12$/);
  });

  it('what one has marked and written there is on the row, a line for each', async () => {
    await openPaper(paper(), 'read', 'takeaway');
    const lines = within(within(row('结构张量')).getByRole('list', { name: '我的标记' })).getAllByRole('listitem');
    expect(lines.map((l) => l.textContent)).toEqual(['R 大于阈值P.5', expect.stringMatching(/^记住 .*R/), 'k 为什么取 0.04？经验值。', '两个特征值P.4', '期中考过']);
    expect(row('尺度空间')).toHaveTextContent('拖动尺度');
    expect(within(row('描述子')).queryByRole('list')).toBeNull();
  });

  it('pressed, it opens where it stands to its pages and its card with all that belongs to it; the others stay folded', async () => {
    await openPaper(paper(), 'read', 'takeaway');
    expect(fold('结构张量')).toHaveAttribute('aria-expanded', 'false');
    await press(row('结构张量').querySelector('.mx-gist')!);
    expect(fold('结构张量')).toHaveAttribute('aria-expanded', 'true');
    expect(pages()).toEqual([3, 4, 5]);
    expect(piece(cardId('结构张量'))).not.toBeNull();
    expect(piece('note')).not.toBeNull();
    expect(piece('qa')).not.toBeNull();
    expect(within(row('结构张量')).queryByRole('list')).toBeNull(); // the marks are with the card now
    const [above, first, last, below] = [row('结构张量').dataset.id!, 'page:src:3', 'page:src:5', row('尺度空间').dataset.id!].map(onScreen);
    expect(first.top).toBeGreaterThanOrEqual(above.bottom);
    expect(below.top).toBeGreaterThan(last.bottom);
    expect(piece(cardId('尺度空间'))).toBeNull();
  });

  it('a press on marked words opens it, and leads to them on their page', async () => {
    await openPaper(paper(), 'read', 'takeaway');
    fireEvent.click(within(row('结构张量')).getByRole('button', { name: /两个特征值/ }));
    await settled();
    expect(pages()).toEqual([3, 4, 5]);
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: onPage(4, '两个特征值') });
    const [four, win] = [onScreen('page:src:4'), 920];
    expect([four.top >= ROOM.top - 1, four.top < win / 2]).toEqual([true, true]);
  });

  it('open, it is called by its name: its sentence is on the card now. A sentence of its own stays', async () => {
    const { treeNodes, ...rest } = paper();
    await openPaper({ ...rest, treeNodes: treeNodes.map((n) => (n.title === '描述子' ? { ...n, takeaway: '为什么要描述子。' } : n)) }, 'read', 'takeaway');
    await press(fold('结构张量'));
    expect(row('结构张量')).toHaveTextContent(/^结构张量 ?P\.3–5$/);
    expect(piece(cardId('结构张量'))).toHaveTextContent('结构张量 的一句话。');
    await press(fold('描述子'));
    expect(row('描述子')).toHaveTextContent(/^描述子 ?为什么要描述子。 ?P\.9–12$/);
    await press(fold('结构张量'));
    expect(row('结构张量')).toHaveTextContent('结构张量 的一句话。');
  });

  it('a chapter without sections has its name above the row already', async () => {
    await openPaper(makePaper({ tree: [{ title: '小结', pages: [1, 2] }] }), 'read', 'takeaway');
    await press(fold('小结'));
    expect(row('小结')).toHaveTextContent(/^P\.1–2$/);
  });

  it('it stays under the pointer while it opens and while it folds again, however much comes and goes', async () => {
    await openPaper(paper(), 'read', 'takeaway');
    const at = onScreen(row('描述子').dataset.id!).top;
    await press(fold('描述子'));
    expect(onScreen(row('描述子').dataset.id!).top).toBeCloseTo(at, 0);
    await press(fold('尺度空间'));
    const open = onScreen(row('尺度空间').dataset.id!).top;
    await press(fold('尺度空间'));
    expect(onScreen(row('尺度空间').dataset.id!).top).toBeCloseTo(open, 0);
    expect(pages()).toEqual([9, 10, 11, 12]);
  });
});

describe('Topic: the contents, a line for each section', () => {
  it('signs on a line say what one has there', async () => {
    await openPaper(paper(), 'read', 'topic');
    const signs = (title: string) => within(line(title)).queryAllByRole('img').map((s) => s.getAttribute('aria-label'));
    expect(signs('结构张量')).toEqual(['核心主张', '实验证据', '批注', '笔记', '追问']);
    expect(signs('尺度空间')).toEqual(['互动演示']);
    expect(signs('描述子')).toEqual([]);
  });

  it('a line opens to its pages, the name of a chapter to all that is in it', async () => {
    await openPaper(paper(), 'read', 'topic');
    await press(line('尺度空间').querySelector('button')!);
    expect(pages()).toEqual([6, 7, 8]);
    await press(line('尺度空间').querySelector('button')!);
    expect(pages()).toEqual([]);
    await press(within(piece(`heading:${nodeId('Harris')}`)!).getByRole('button', { name: /Harris/ }));
    expect(pages()).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('from one amount of text to another', () => {
  const level = async (to: 'full' | 'takeaway' | 'topic') => {
    act(() => store().setLevel(to));
    await settled();
  };

  it('the section one was reading stays before one’s eyes', async () => {
    const parts = (name: string, from: number) => Array.from({ length: 9 }, (_, i) => ({ title: `${name} ${i + 1}`, pages: [from + i, from + i] as [number, number] }));
    await openPaper(makePaper({ tree: [{ title: 'A', kids: parts('a', 1) }, { title: 'B', kids: parts('b', 10) }] }));
    act(() => store().goTo({ kind: 'page', sourceId: 'src', page: 11 }));
    await settled();
    for (const less of ['takeaway', 'topic'] as const) {
      await level(less);
      const at = onScreen(`${less === 'topic' ? 'label' : 'gist'}:${nodeId('b 2')}`);
      expect(at.top).toBeGreaterThanOrEqual(ROOM.top - 1);
      expect(at.bottom).toBeLessThan(920 - ROOM.bottom);
    }
    await level('full');
    expect(useSight.getState().page?.page).toBe(11);
  });

  it('a section one has opened stays where it is while the rest of the file unfolds round it', async () => {
    await openPaper(paper(), 'read', 'topic');
    await press(line('描述子').querySelector('button')!);
    const at = onScreen('page:src:9').top;
    expect(at).toBeGreaterThan(ROOM.top + 50);
    await level('full');
    expect(onScreen('page:src:9').top).toBeCloseTo(at, 0);
  });

  it('it folds what one had opened, and so does the same amount chosen again', async () => {
    await openPaper(paper(), 'read', 'takeaway');
    await press(fold('尺度空间'));
    await level('topic');
    expect(pages()).toEqual([]);
    await press(line('尺度空间').querySelector('button')!);
    await level('topic');
    expect(pages()).toEqual([]);
  });

  it('what is opened is still open after a look at another view, and one is at the same place', async () => {
    await openPaper(paper(), 'read', 'takeaway');
    await press(fold('描述子'));
    act(() => store().goTo({ kind: 'page', sourceId: 'src', page: 11 }));
    await settled();
    const was = viewport();
    act(() => store().setView('nested'));
    await settled();
    act(() => store().setView('read'));
    await settled();
    expect(pages()).toEqual([9, 10, 11, 12]);
    expect(viewport()).toEqual(was);
  });
});

describe('among the boxes and in the tree', () => {
  it('the arrow on a name opens just that one: its sentence and its points under the name', async () => {
    await openPaper(paper(), 'tree', 'topic');
    expect(line('尺度空间')).not.toHaveTextContent('一句话');
    const arrow = () => within(line('尺度空间')).getByRole('button');
    expect(arrow()).toHaveAccessibleName('展开');
    await press(arrow());
    expect(arrow()).toHaveAccessibleName('收起');
    expect(line('尺度空间')).toHaveTextContent('尺度空间 的一句话。');
    expect(line('尺度空间')).toHaveTextContent('尺度空间 要点二');
    expect(line('描述子')).not.toHaveTextContent('一句话');
    expect(store().ui.selectedBoxIds).toEqual([]); // the arrow does not pick
  });

  it('a click on a name picks its section and its card, and from there it is one step to its pages', async () => {
    await openPaper(paper(), 'tree');
    await press(line('描述子').querySelector('.mx-label')!);
    expect(useSidebarUi.getState().selectedTreeNodeId).toBe(nodeId('描述子'));
    expect(store().ui.selectedBoxIds).toEqual([cardId('描述子')]);
    await press(screen.getByRole('button', { name: '到通读' }));
    expect(store().snapshot!.workspace.view).toBe('read');
    expect(useSight.getState().sectionId).toBe(nodeId('描述子'));
  });
});
