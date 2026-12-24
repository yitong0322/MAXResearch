// A card: what it says, what its parts lead to, writing in it by hand, and what it shows when it is not written yet.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox, createWorkspace, emptySnapshot } from '../../../src/shared/factories';
import { renameCard } from '../../../src/shared/framework';
import type { BoxPayloadMap, FoldBox, InteractiveBox, PaperView, TextLevel } from '../../../src/shared/types';
import { api, ApiClientError } from '../../../src/web/api/client';
import { useIngestActivity } from '../../../src/web/store/ingestActivity';
import { findBox } from '../../../src/web/store/workspaceStore';
import { useCardEditing } from '../../../src/web/store/writing';
import { openPaper, settled, store } from '../../helpers/canvas';
import { cardId, figureId, highlight, makePaper, onPage, shape, type Figure, type PaperInput } from '../../helpers/paper';

const regenerate = vi.spyOn(api, 'regenerateBox');
const generate = vi.spyOn(api, 'generateInteractive');

/** Two chapters; the cards of the first are far from those of the second. */
const paper = (tensor: Partial<BoxPayloadMap['fold']> = {}, more: Partial<PaperInput> = {}) =>
  makePaper({
    tree: [
      { title: 'Harris', kids: [{ title: '窗口平移', pages: [1, 2] }, { title: '结构张量', pages: [3, 5], card: tensor }] },
      { title: 'SIFT', kids: [{ title: '尺度空间', pages: [6, 6] }, { title: '全景拼接', pages: [7, 9] }] },
    ],
    links: [['结构张量', '全景拼接', 'custom', '举例']],
    ...more,
  });
const open = (card?: Partial<BoxPayloadMap['fold']>, view?: PaperView, level?: TextLevel) => openPaper(paper(card), view, level);
const ID = cardId('结构张量');
const card = (title = '结构张量') => screen.getByRole('article', { name: title });
const payload = () => (findBox(store(), ID) as FoldBox).payload;
const words = () => card().querySelector('.mx-card-text')!;

beforeEach(() => {
  regenerate.mockReset();
  generate.mockReset().mockReturnValue(new Promise(() => {}));
  useIngestActivity.setState({ running: {} });
  useCardEditing.setState({ id: null });
});

describe('what it says', () => {
  const points = () => [...words().querySelectorAll('li')].map((li) => li.textContent);
  const foldOfPoints = (title?: string) => within(card(title)).queryByRole('button', { name: /^要点/ });

  it('its title, a sentence and the pages it is about', async () => {
    await open({ levels: { takeaway: '把窗口平移的误差写成一个 **2×2 矩阵** $M$。', key: ['由图像梯度累加而来', '特征值说明角点'] } });
    expect(within(card()).getByRole('heading', { name: '结构张量' })).toBeInTheDocument();
    expect(words().querySelector('strong')).toHaveTextContent('2×2 矩阵');
    expect(words().querySelector('.katex')).not.toBeNull();
    expect(within(card()).getByRole('button', { name: '查看原文 P.3–5' })).toHaveTextContent('P.3–5');
  });

  it('beside the pages its key points are folded, so that the pages follow one another; they open in place and stay open', async () => {
    await open();
    expect(points()).toEqual([]);
    expect(foldOfPoints()).toHaveTextContent('要点 2');
    expect(foldOfPoints()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(foldOfPoints()!);
    expect(foldOfPoints()).toHaveAttribute('aria-expanded', 'true');
    expect(points()).toEqual(['结构张量 要点一', '结构张量 要点二']);
    expect(foldOfPoints('尺度空间')).toHaveAttribute('aria-expanded', 'false');
    expect(store().ui.selectedBoxIds).toEqual([]); // the fold does not pick
    act(() => store().setSelectedBoxIds([cardId('尺度空间')]));
    expect(points()).toHaveLength(2);
    fireEvent.click(foldOfPoints()!);
    expect(points()).toEqual([]);
  });

  it('a card that is nothing but points shows them, one without points has nothing to open', async () => {
    const shown = await open({ levels: { takeaway: '', key: ['只有这一点'] } });
    expect(points()).toEqual(['只有这一点']);
    expect(foldOfPoints()).toBeNull();
    shown.unmount();
    await open({ levels: { takeaway: '只有一句话', key: [] } });
    expect(foldOfPoints()).toBeNull();
  });

  it('among the boxes how much text there is goes for all cards at once; only one that was opened folds again by itself', async () => {
    await open({}, 'nested', 'takeaway');
    expect(foldOfPoints()).toBeNull();
    act(() => store().toggleOpened(ID));
    expect(points()).toHaveLength(2);
    fireEvent.click(foldOfPoints()!);
    expect(points()).toEqual([]);
  });

  it.each<[TextLevel, boolean, boolean]>([['full', true, true], ['takeaway', true, false], ['topic', false, false]])('嵌套框 · %s: as much of it as the view shows', async (level, sentence, points) => {
    await open({}, 'nested', level);
    expect(card()).toHaveTextContent('结构张量');
    expect(Boolean(within(card()).queryByText('结构张量 的一句话。'))).toBe(sentence);
    expect(Boolean(within(card()).queryByText('结构张量 要点一'))).toBe(points);
  });

  describe('what is marked on its pages', () => {
    const text = 'The second moment matrix $M$ is summed over a window.';
    const written = { paragraphs: [{ sourceParagraphIndex: 0, kind: 'text' as const, text, pageNumber: 4, sentences: [] }] };
    const extras = (ws: string) => [
      createBox({ type: 'note', workspaceId: ws, id: 'note', page: { sourceId: 'src', page: 3, y: 0.2 }, payload: { markdownContent: '期中考过', quote: onPage(3, 'shifts of a window') } }),
      highlight(ws, 'last', { ...onPage(5, 'axis 0.1 0.2', { x: 0.1, y: 0.6, w: 0.5, h: 0.2 }), region: true }, 'red'),
      highlight(ws, 'second', onPage(5, 'above a threshold')),
      highlight(ws, 'first', onPage(4, 'moment matrix M is summed'), 'blue'),
    ];
    const list = () => within(card()).queryByRole('list', { name: '我的标记' });

    it('stands under it among the boxes, as it comes in the file, with its formulas; a note on words stands there itself', async () => {
      await openPaper(paper(written, { extras }), 'nested');
      const lines = within(list()!).getAllByRole('listitem');
      expect(lines).toHaveLength(3);
      expect(lines[0]).toHaveTextContent(/^moment matrix .*is summedP\.4$/);
      expect(lines[0].querySelector('.katex')).not.toBeNull();
      expect(lines.slice(1).map((l) => l.textContent)).toEqual(['above a thresholdP.5', '框出的一块P.5']);
      // the colour is as light in the dark theme, so what is written on it stays dark
      const { background, color } = lines[0].querySelector<HTMLElement>('.mx-marked')!.style;
      expect([background, color]).toEqual(['var(--sk-blue-mid)', 'var(--sk-blue-on)']);
    });

    it('a line leads to the words on their page', async () => {
      await openPaper(paper(written, { extras }), 'nested');
      fireEvent.click(within(list()!).getByRole('button', { name: /above a threshold/ }));
      expect(store().snapshot!.workspace.view).toBe('read');
      expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: onPage(5, 'above a threshold') });
    });

    it('is not said again beside those pages', async () => {
      await openPaper(paper(written, { extras }));
      expect(list()).toBeNull();
    });

    it('what is marked in the caption of one of its figures is with that, when the figure stands there itself', async () => {
      const figures: Figure[] = [{ label: 'Fig. 3', page: 4, home: '结构张量' }];
      const marked = (ws: string) => [highlight(ws, 'h', onPage(4, 'caption of Fig. 3'), 'green')];
      const shown = await openPaper(paper(written, { figures, extras: marked }), 'nested', 'takeaway');
      expect(list()).toHaveTextContent('caption of Fig. 3');
      shown.unmount();
      await openPaper(paper(written, { figures, extras: marked }), 'nested', 'full');
      expect(list()).toBeNull();
    });
  });

  it('which part of the argument it is, where it does not stand under the name of that', async () => {
    await openPaper(
      makePaper({
        tree: [
          { title: '方法', kids: [{ title: 'a', pages: [1, 1] }, { title: 'c', pages: [3, 3] }] },
          { title: '证据', kids: [{ title: 'b', pages: [2, 2] }] },
        ],
      }),
    );
    expect(card('c').querySelector('.mx-card-chapter')).toHaveTextContent('方法');
    for (const under of ['a', 'b']) expect(card(under).querySelector('.mx-card-chapter')).toBeNull();
  });
});

describe('the figures it speaks of', () => {
  const fig = (n: number, more: Partial<Figure> = {}): Figure => ({ label: `Fig. ${n}`, page: n, home: '结构张量', ...more });
  const small = () => within(card()).queryAllByRole('button', { name: /^打开 / });

  it('嵌套框 · Takeaway: small, the first three of them; each opens large', async () => {
    await openPaper(paper({}, { figures: [fig(5), fig(3), fig(4), fig(6), { label: 'Table I', page: 9, home: '结构张量' }] }), 'nested');
    expect(small().map((b) => b.getAttribute('aria-label'))).toEqual(['打开 Fig. 3', '打开 Fig. 4', '打开 Fig. 5']);
    expect(small()[0].querySelector('img')).toHaveAttribute('src', '/figures/Fig. 3');
    expect(card().querySelector('.mx-figures')).toHaveTextContent('+2');
    fireEvent.click(small()[1]);
    expect(store().ui.openBoxId).toBe(figureId('Fig. 4'));
  });

  it('those without a picture are there by their names, under the pictures and not in their place', async () => {
    const bare = { payload: { imageUrl: null } };
    await openPaper(paper({}, { figures: [fig(3, bare), fig(4), fig(5), fig(6), { label: 'Table I', page: 9, home: '结构张量', ...bare }] }), 'nested');
    expect(small().map((b) => b.getAttribute('aria-label'))).toEqual(['打开 Fig. 4', '打开 Fig. 5', '打开 Fig. 6', '打开 Fig. 3', '打开 Table I']);
    expect([...card().querySelectorAll('.mx-figures img')]).toHaveLength(3);
    expect([...card().querySelectorAll('.mx-figure-names > button')].map((b) => b.textContent)).toEqual(['Fig. 3', 'Table I']);
    fireEvent.click(small()[3]);
    expect(store().ui.openBoxId).toBe(figureId('Fig. 3'));
  });

  it('a picture that does not load becomes a name as well', async () => {
    await openPaper(paper({}, { figures: [fig(3)] }), 'nested');
    fireEvent.error(small()[0].querySelector('img')!);
    expect(card().querySelector('.mx-figures')).toBeNull();
    expect(small()[0]).toHaveTextContent('Fig. 3');
  });

  it.each<[PaperView, TextLevel]>([['nested', 'full'], ['nested', 'topic'], ['read', 'full']])('%s · %s: not on the card', async (view, level) => {
    await openPaper(paper({}, { figures: [fig(3)] }), view, level);
    expect(small()).toEqual([]);
  });
});

describe('what it leads to', () => {
  it('its pages: beside them to the first one, elsewhere to the original in the drawer', async () => {
    const shown = await open();
    fireEvent.click(within(card()).getByRole('button', { name: '查看原文 P.3–5' }));
    expect(store().ui.goTo).toMatchObject({ kind: 'page', sourceId: 'src', page: 3 });
    expect(store().ui.pdfPreview).toBeNull();
    shown.unmount();
    await open({}, 'nested');
    fireEvent.click(within(card()).getByRole('button', { name: '查看原文 P.3–5' }));
    expect(store().ui.pdfPreview).toMatchObject({ sourceId: 'src', page: 3 });
  });

  const tags = (title?: string) => [...card(title).querySelectorAll('.mx-tag')].map((t) => t.textContent);

  it('a card too far away for a line: the kind of the link and its name, pressed it leads there', async () => {
    await open({}, 'nested');
    expect(tags()).toEqual(['举例 → 全景拼接']);
    fireEvent.click(within(card()).getByRole('button', { name: '全景拼接' }));
    expect(store().ui.selectedBoxIds).toEqual([cardId('全景拼接')]);
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: cardId('全景拼接') });
    expect(tags('全景拼接')).toEqual(['举例 ← 结构张量']);
  });

  it('the figures that bear on it: one row for each kind of evidence, each of them leads there', async () => {
    const figures: Figure[] = [
      { label: 'Fig. 1', page: 6, home: '尺度空间', proves: [['结构张量', 'supports_claim']] },
      { label: 'Table II', page: 8, home: '全景拼接', proves: [['结构张量', 'supports_claim']] },
      { label: 'Fig. 3', page: 9, home: '全景拼接', proves: [['结构张量', 'unverified_assumption']] },
    ];
    await openPaper(paper({}, { figures, links: [] }), 'nested', 'full');
    expect(tags()).toEqual(['实验数据支撑 ← Fig. 1、Table II', '仅作者假设 ← Fig. 3']);
    fireEvent.click(within(card()).getByRole('button', { name: 'Table II' }));
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: figureId('Table II') });
    // the names run on like the words of a sentence: a <button> is a box, with the comma after it at the far right of it
    const one = within(card()).getByRole('button', { name: 'Fig. 1' });
    expect([one.tagName, one.tabIndex]).toEqual(['SPAN', 0]);
    fireEvent.keyDown(one, { key: 'Enter' });
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: figureId('Fig. 1') });
  });

  it('a hard spot: an interactive figure with the card, being generated at once', async () => {
    await open({ interactiveSuggestion: { reason: '几何意义难想象', prompt: '拖动两个特征值', sourceFormulaOrText: 'R = \\det M' } });
    fireEvent.click(within(card()).getByRole('button', { name: '难点 · 生成互动演示' }));
    const made = store().snapshot!.boxes.at(-1) as InteractiveBox;
    expect(made).toMatchObject({ type: 'interactive', homeId: ID, payload: { title: '结构张量 · 互动演示', prompt: '拖动两个特征值', sourceFormulaOrText: 'R = \\det M', contextBoxId: ID } });
    await waitFor(() => expect(generate).toHaveBeenCalledWith('ws_paper', { boxId: made.id, topic: '结构张量 · 互动演示', prompt: '拖动两个特征值', sourceFormulaOrText: 'R = \\det M' }));
  });
});

describe('writing in it by hand', () => {
  const sentence = () => screen.getByRole('textbox', { name: '这张卡的一句话' });
  const points = () => screen.getByRole('textbox', { name: '这张卡的要点' });

  it('a double click opens its words, one point to a line; done, they are the card, and one step back has the old ones', async () => {
    await open();
    fireEvent.doubleClick(words());
    expect(sentence()).toHaveFocus();
    expect(points()).toHaveValue('结构张量 要点一\n结构张量 要点二');
    fireEvent.change(sentence(), { target: { value: '两个特征值都大就是角点 $R$' } });
    fireEvent.change(points(), { target: { value: 'det M\n\n  trace M ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(payload()).toMatchObject({ levels: { takeaway: '两个特征值都大就是角点 $R$', key: ['det M', 'trace M'] }, userEdited: true });
    expect(words().querySelector('.katex')).not.toBeNull();
    act(() => store().undo());
    expect(payload()).toMatchObject({ levels: { takeaway: '结构张量 的一句话。' }, userEdited: false });
  });

  it('the cursor goes where one has clicked, and the fields are as high as what is in them', async () => {
    await open();
    fireEvent.click(within(card()).getByRole('button', { name: /^要点/ }));
    fireEvent.doubleClick(words().querySelector('li')!);
    expect(points()).toHaveFocus();
    fireEvent.change(points(), { target: { value: '一\n二\n三' } });
    for (const field of [sentence(), points()] as HTMLTextAreaElement[]) expect(field.parentElement!.dataset.text).toBe(`${field.value}\n`);
  });

  it('⌘Enter is done, Escape leaves it as it was', async () => {
    await open();
    fireEvent.doubleClick(words());
    fireEvent.change(sentence(), { target: { value: '不要了' } });
    fireEvent.keyDown(sentence(), { key: 'Escape' });
    expect(payload().levels.takeaway).toBe('结构张量 的一句话。');
    fireEvent.doubleClick(words());
    fireEvent.change(sentence(), { target: { value: '要的' } });
    fireEvent.keyDown(sentence(), { key: 'Enter', metaKey: true });
    expect(payload().levels.takeaway).toBe('要的');
  });

  it('pressing elsewhere keeps what one has written; going from one field to the other does not end it', async () => {
    await open();
    fireEvent.doubleClick(words());
    fireEvent.change(sentence(), { target: { value: '新的一句' } });
    fireEvent.blur(sentence(), { relatedTarget: points() });
    expect(points()).toBeInTheDocument();
    fireEvent.blur(points(), { relatedTarget: null });
    expect(payload().levels.takeaway).toBe('新的一句');
    expect(screen.queryByRole('textbox', { name: '这张卡的要点' })).toBeNull();
  });

  const heading = () => screen.getByRole('textbox', { name: '这张卡的标题' });

  it('F2 on the picked one is for its title, which is the name of its section as well; all of it is one step', async () => {
    await open();
    act(() => store().setSelectedBoxIds([ID]));
    act(() => store().goTo({ kind: 'box', id: ID }));
    await settled();
    fireEvent.keyDown(document.body, { key: 'F2' });
    expect(heading()).toHaveFocus();
    expect(heading()).toHaveValue('结构张量');
    const { selectionStart, selectionEnd } = heading() as HTMLTextAreaElement;
    expect([selectionStart, selectionEnd]).toEqual([0, 4]); // so that one can write over it
    expect(card().querySelector('h3')).toBeNull();
    fireEvent.change(heading(), { target: { value: '二阶矩\n矩阵 ' } });
    fireEvent.keyDown(heading(), { key: 'Enter' });
    expect(sentence()).toHaveFocus();
    fireEvent.change(sentence(), { target: { value: '两个方向' } });
    fireEvent.keyDown(sentence(), { key: 'Enter', metaKey: true });
    expect(payload()).toMatchObject({ title: '二阶矩 矩阵', levels: { takeaway: '两个方向' }, userEdited: true });
    expect(shape(store().snapshot!)).toContain('Harris(窗口平移 二阶矩 矩阵)');
    act(() => store().undo());
    expect(payload()).toMatchObject({ title: '结构张量', levels: { takeaway: '结构张量 的一句话。' } });
    expect(shape(store().snapshot!)).toContain('Harris(窗口平移 结构张量)');
  });

  it('without a title it keeps the one it had; a new title alone is no reason to keep the AI from writing its words', async () => {
    await open();
    fireEvent.doubleClick(words());
    fireEvent.change(heading(), { target: { value: ' ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(payload().title).toBe('结构张量');
    expect(store().canUndo()).toBe(false);
    fireEvent.doubleClick(words());
    fireEvent.change(heading(), { target: { value: 'M' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect([payload().title, payload().userEdited]).toEqual(['M', false]);
  });

  it('Enter and Escape that end a word of an input method are not for the card', async () => {
    await open();
    fireEvent.doubleClick(words());
    fireEvent.change(heading(), { target: { value: '结构' } });
    fireEvent.keyDown(heading(), { key: 'Escape', isComposing: true });
    expect(heading()).toHaveValue('结构');
    expect(fireEvent.keyDown(heading(), { key: 'Enter', isComposing: true })).toBe(true);
  });

  it('opened and closed without a change it is not a card one has changed', async () => {
    await open();
    fireEvent.doubleClick(words());
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(payload().userEdited).toBe(false);
    expect(store().canUndo()).toBe(false);
  });
});

describe('not written yet', () => {
  const empty = { takeaway: '', key: [] };
  const written = () => ({ writing: { levels: { takeaway: '写好了。', key: [] }, status: 'ready' as const, userEdited: false } });
  const retry = () => within(card()).queryByRole('button', { name: '一键重试' });

  it('while the import of its document runs it is being written; there is nothing to press', async () => {
    const end = useIngestActivity.getState().begin('ws_paper');
    await open({ status: 'pending', levels: empty });
    expect(within(card()).getByRole('status', { name: '生成中' })).toBeInTheDocument();
    expect(retry()).toBeNull();
    act(() => end()); // one left, or the connection dropped
    expect(within(card()).queryByRole('status', { name: '生成中' })).toBeNull();
    expect(retry()).not.toBeNull();
  });

  it('an import that stopped before it, or one in another document: it says so and can be written now', async () => {
    useIngestActivity.getState().begin('ws_other');
    await open({ status: 'pending', levels: empty });
    expect(card()).toHaveTextContent('导入中断，这张卡还没生成');
    regenerate.mockImplementation(async () => written());
    fireEvent.click(retry()!);
    await waitFor(() => expect(payload().status).toBe('ready'));
    expect(regenerate).toHaveBeenCalledWith('ws_paper', ID, {});
    expect(card()).toHaveTextContent('写好了。');
    expect(card()).not.toHaveTextContent('导入中断');
  });

  it('one that failed says why, and can be tried again', async () => {
    await open({ status: 'error', errorMessage: '模型超时', levels: empty });
    expect(within(card()).getByRole('alert')).toHaveTextContent('生成失败：模型超时');
    regenerate.mockRejectedValueOnce(new Error('还是不行'));
    fireEvent.click(retry()!);
    await waitFor(() => expect(within(card()).getByRole('alert')).toHaveTextContent('生成失败：还是不行'));
    regenerate.mockImplementation(async () => written());
    fireEvent.click(retry()!);
    await waitFor(() => expect(within(card()).queryByRole('alert')).toBeNull());
    expect(payload().errorMessage).toBeUndefined();
  });

  it('what one did to it meanwhile stays', async () => {
    await open({ status: 'error', levels: empty });
    let arrive!: () => void;
    regenerate.mockReturnValue(new Promise((resolve) => (arrive = () => resolve(written()))));
    fireEvent.click(retry()!);
    await waitFor(() => expect(regenerate).toHaveBeenCalled());
    act(() => store().change((s) => renameCard(s, ID, '新名字')));
    await act(async () => arrive());
    expect(payload()).toMatchObject({ title: '新名字', levels: { takeaway: '写好了。' } });
  });

  it('what one has changed by hand is written over only when one says so', async () => {
    await open({ status: 'error', userEdited: true });
    regenerate.mockRejectedValueOnce(new ApiClientError(409, 'USER_EDITED_PROTECTED', 'protected'));
    fireEvent.click(retry()!);
    const over = await within(card()).findByRole('button', { name: '覆盖重新生成' });
    expect(card()).toHaveTextContent('这张卡你手动改过，重新生成会覆盖你的修改。');
    regenerate.mockImplementation(async () => written());
    fireEvent.click(over);
    await waitFor(() => expect(payload().status).toBe('ready'));
    expect(regenerate).toHaveBeenLastCalledWith('ws_paper', ID, { forceOverwrite: true });
  });

  it('a card that arrives after another document was opened is not put into that one', async () => {
    await open({ status: 'error', levels: empty });
    const answer = written();
    let arrive!: () => void;
    regenerate.mockReturnValue(new Promise((resolve) => (arrive = () => resolve(answer))));
    fireEvent.click(retry()!);
    await waitFor(() => expect(regenerate).toHaveBeenCalled());
    const other = emptySnapshot(createWorkspace('另一份文档', 'ws_other'));
    other.boxes.push(createBox({ type: 'note', workspaceId: 'ws_other', id: 'other note' }));
    act(() => store().loadSnapshot(other));
    await act(async () => arrive());
    expect(store().snapshot!.boxes.map((b) => b.id)).toEqual(['other note']);
  });

  it('its words cannot be changed meanwhile', async () => {
    await open({ status: 'pending' });
    fireEvent.doubleClick(words());
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('what one can do with the picked one', () => {
  const FIRST = cardId('窗口平移');
  const tools = () => screen.queryByRole('toolbar', { name: '这张卡片' });
  const pick = async (...ids: string[]) => {
    act(() => store().setSelectedBoxIds(ids));
    await settled();
  };

  it('is offered for one card, not for several, and not while one writes in it', async () => {
    await open();
    expect(tools()).toBeNull();
    await pick(FIRST);
    expect(within(tools()!).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['原文', '笔记', '追问', '互动演示', '连线', '编辑', '删除']);
    await pick(FIRST, ID);
    expect(tools()).toBeNull();
    await pick(FIRST);
    fireEvent.click(within(tools()!).getByRole('button', { name: '编辑' }));
    expect(screen.getByRole('textbox', { name: '这张卡的一句话' })).toBeInTheDocument();
    expect(tools()).toBeNull();
  });

  it('原文 opens the English words of the card; one of the user\'s own has none', async () => {
    const shown = await open();
    await pick(FIRST);
    fireEvent.click(within(tools()!).getByRole('button', { name: '原文' }));
    expect(store().ui.openBoxId).toBe(FIRST);
    shown.unmount();
    await openPaper(makePaper({ tree: [{ title: 'A', kids: [{ title: '窗口平移', mine: [1, 2] }] }] }));
    await pick(FIRST);
    expect(within(tools()!).queryByRole('button', { name: '原文' })).toBeNull();
    expect(within(tools()!).getByRole('button', { name: '笔记' })).toBeInTheDocument();
  });

  it('a note and a question stand with the card, and are open for writing', async () => {
    await open();
    await pick(FIRST);
    fireEvent.click(within(tools()!).getByRole('button', { name: '笔记' }));
    await settled();
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ type: 'note', homeId: FIRST });
    expect(screen.getByRole('textbox', { name: '编辑笔记' })).toHaveFocus();
    await pick(FIRST);
    fireEvent.click(within(tools()!).getByRole('button', { name: '追问' }));
    await settled();
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ type: 'qa', homeId: FIRST, payload: { messages: [] } });
    expect(screen.getByRole('textbox', { name: '追问内容' })).toHaveFocus();
  });

  it('a question is about the words selected in the card, if there are some', async () => {
    await open();
    await pick(FIRST);
    const text = document.createTreeWalker(card('窗口平移').querySelector('.mx-card-text')!, NodeFilter.SHOW_TEXT).nextNode() as Text;
    window.getSelection()!.setBaseAndExtent(text, 0, text, 4);
    fireEvent.click(within(tools()!).getByRole('button', { name: '追问' }));
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ payload: { quote: { boxId: FIRST, text: '窗口平移', ranges: [] } } });
    window.getSelection()!.removeAllRanges();
  });
});
