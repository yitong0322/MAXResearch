// The argument tree of the open document, as what the sidebar on the right of the canvas holds under its title
// (argumentTreeSidebar.test.tsx has the sidebar itself).
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createWorkspace, emptySnapshot } from '../../src/shared/factories';
import { STAGE_COLORS } from '../../src/shared/text';
import { ArgumentTreeSection } from '../../src/web/components/panels/ArgumentTreeSection';
import { setSight } from '../../src/web/store/sight';
import { useSidebarUi } from '../../src/web/store/sidebarUi';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { cardId, makePaper, nodeId, type Section } from '../helpers/paper';

const store = () => useWorkspaceStore.getState();
const node = (name: string) => screen.getByRole('treeitem', { name: new RegExp(`^${name}`) });
const queryNode = (name: string) => screen.queryByRole('treeitem', { name: new RegExp(`^${name}`) });
const nodes = () => screen.getAllByRole('treeitem');
const lit = () => nodes().filter((n) => n.getAttribute('aria-selected') === 'true').map((n) => n.querySelector('.mx-tree-name')!.textContent);

/** 方法 › Tiling › 重计算, 方法 › 分块; 证据. There is nothing in the other three stages. */
const TREE: Section[] = [
  { title: '方法', stage: 'method', kids: [{ title: 'Tiling', pages: [1, 2], kids: [{ title: '重计算', pages: [2, 2] }] }, { title: '分块', pages: [3, 4] }] },
  { title: '证据', stage: 'evidence', pages: [5, 8] },
];
const load = (tree = TREE) => store().loadSnapshot(makePaper({ tree }));

beforeEach(() => {
  useSidebarUi.setState({ renamingId: null, closedTreeNodeIds: [], selectedTreeNodeId: null });
  setSight({ page: null, sectionId: null });
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  load();
});

describe('the section', () => {
  it('is a landmark of its own, with the argument of the paper in its order, as deep as it goes', () => {
    render(<ArgumentTreeSection />);
    expect(screen.getByRole('navigation', { name: '论证脉络树' })).toBeInTheDocument();
    expect(screen.getByRole('tree', { name: '论证脉络' })).toBeInTheDocument();
    expect(nodes().map((n) => `${n.getAttribute('aria-level')}:${n.textContent}`)).toEqual(
      ['1:研究问题与动机', '1:核心主张与贡献', '1:方法', '2:Tiling', '3:重计算', '2:分块', '1:证据', '1:局限性与边界'],
    );
  });

  it('a stage the paper says nothing about has its row as well, a quieter one', () => {
    render(<ArgumentTreeSection />);
    const strong = nodes().filter((n) => n.getAttribute('data-strong') === 'true').map((n) => n.textContent);
    expect(strong).toEqual(['方法', '证据']);
  });

  it('the stages go in the order an argument goes, whatever their numbers; a stage with no title is called by its stage', () => {
    const paper = makePaper({ tree: [{ title: '只在 A100 上测过', stage: 'limitations', pages: [9, 9] }, ...TREE, { title: '动机', stage: 'problem', pages: [1, 1] }] });
    const untitled = { ...paper, treeNodes: paper.treeNodes.map((n) => (n.title === '动机' ? { ...n, title: '' } : n)) };
    store().loadSnapshot(untitled);
    render(<ArgumentTreeSection />);
    const stages = nodes().filter((n) => n.getAttribute('aria-level') === '1');
    expect(stages.map((n) => n.textContent)).toEqual(['研究问题与动机', '核心主张与贡献', '方法', '证据', '只在 A100 上测过']);
    expect(stages.map((n) => [n.getAttribute('aria-posinset'), n.getAttribute('aria-setsize')])).toEqual([['1', '5'], ['2', '5'], ['3', '5'], ['4', '5'], ['5', '5']]);
  });

  it('a stage has its colour; what is in it goes without', () => {
    render(<ArgumentTreeSection />);
    const dot = (name: string) => node(name).querySelector<HTMLElement>('[data-dot]')?.style.background ?? null;
    expect(dot('方法')).toBe(`var(--sk-${STAGE_COLORS.method}-solid)`);
    expect(dot('证据')).toBe(`var(--sk-${STAGE_COLORS.evidence}-solid)`);
    expect(dot('Tiling')).toBeNull();
  });

  it('fills the sidebar it is in, and the tree scrolls inside it', () => {
    render(<ArgumentTreeSection />);
    const { flexGrow, minHeight } = screen.getByRole('navigation', { name: '论证脉络树' }).style;
    expect([flexGrow, minHeight]).toEqual(['1', '0px']);
    expect(screen.getByRole('tree', { name: '论证脉络' }).parentElement!.style.overflowY).toBe('auto');
  });

  it('a document with nothing in it yet says where the argument comes from', () => {
    store().loadSnapshot(emptySnapshot(createWorkspace('空白')));
    render(<ArgumentTreeSection />);
    expect(screen.queryByRole('tree')).not.toBeInTheDocument();
    expect(screen.getByText('导入论文后，这里是它的论证脉络：研究问题、核心主张、方法、实验证据、局限。')).toBeInTheDocument();
  });
});

describe('the rows', () => {
  it('look and behave like the document rows of the other sidebar, and go in a level as those do', () => {
    render(<ArgumentTreeSection />);
    for (const row of nodes()) expect(row).toHaveClass('lib-row');
    expect(['方法', 'Tiling', '重计算', '分块', '证据'].map((name) => node(name).style.paddingLeft)).toEqual(['6px', '22px', '38px', '22px', '6px']);
  });

  it('a name too long for the row can be read in full on hover', () => {
    const long = '不把 N × N 的注意力矩阵写回 HBM，而是分块计算、反向传播时重算，从而把注意力的显存占用从二次降到线性';
    load([...TREE, { title: long, stage: 'limitations', pages: [9, 9] }]);
    render(<ArgumentTreeSection />);
    expect(screen.getByText(long)).toHaveAttribute('title', long);
  });

  it('the arrow of a section folds it without picking it', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSection />);
    await user.click(node('Tiling').querySelector('[data-part="fold"]')!);
    expect(node('Tiling')).toHaveAttribute('aria-expanded', 'false');
    expect(queryNode('重计算')).not.toBeInTheDocument();
    expect(lit()).toEqual([]);
    expect(store().ui.goTo).toBeNull();
  });

  it('folded sections and the picked one outlive the sidebar leaving the screen', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ArgumentTreeSection />);
    await user.click(node('分块'));
    act(() => node('Tiling').focus());
    await user.keyboard('{ArrowLeft}');
    unmount();
    render(<ArgumentTreeSection />);
    expect(node('Tiling')).toHaveAttribute('aria-expanded', 'false');
    expect(lit()).toEqual(['分块']);
  });
});

describe('picking a section', () => {
  it('leads to it, in the view that is open', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSection />);
    act(() => store().setView('nested'));
    await user.click(node('分块'));
    expect(lit()).toEqual(['分块']);
    expect(store().ui.goTo).toMatchObject({ kind: 'section', id: nodeId('分块') });
    expect(store().snapshot!.workspace.view).toBe('nested');
  });

  it('among the boxes and in the tree it is picked there as well, with the card it is', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSection />);
    await user.click(node('分块'));
    expect(store().ui.selectedBoxIds).toEqual([]); // beside its pages one reads about it
    act(() => store().setView('tree'));
    await user.click(node('重计算'));
    expect(store().ui.selectedBoxIds).toEqual([cardId('重计算')]);
    await user.click(node('证据')); // a stage is more than the card in it
    expect(store().ui.selectedBoxIds).toEqual([]);
    expect(lit()).toEqual(['证据']);
  });

  it('it can then be looked at alone, and everything again', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSection />);
    expect(screen.queryByRole('button', { name: '只看' })).not.toBeInTheDocument();
    await user.click(node('Tiling'));
    await user.click(screen.getByRole('button', { name: '只看' }));
    expect(store().ui.branchId).toBe(nodeId('Tiling'));
    expect(screen.getByText('只看 Tiling')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '只看' })).not.toBeInTheDocument(); // it is already
    expect(nodes()).toHaveLength(8); // the argument stays whole: to go elsewhere from here
    await user.click(screen.getByRole('button', { name: '看全部' }));
    expect(store().ui.branchId).toBeNull();
  });

  it('while one is looked at alone, picking another looks at that; what is inside it stays in it', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSection />);
    act(() => store().setBranch(nodeId('Tiling')));
    await user.click(node('重计算'));
    expect(store().ui.branchId).toBe(nodeId('Tiling'));
    await user.click(node('证据'));
    expect(store().ui.branchId).toBe(nodeId('证据'));
  });

  it('the one picked in another document is none of this one, also when its sections have the same ids', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSection />);
    await user.click(node('分块'));
    const other = makePaper({ tree: TREE });
    act(() => store().loadSnapshot({ ...other, workspace: { ...other.workspace, id: 'ws_other' } }));
    expect(lit()).toEqual([]);
    act(() => setSight({ page: null, sectionId: nodeId('证据') }));
    expect(lit()).toEqual(['证据']);
  });
});

describe('the section the window is on', () => {
  const read = (title: string) => act(() => setSight({ page: null, sectionId: nodeId(title) }));

  it('is lit as one reads, and the one picked in here before it', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSection />);
    read('重计算');
    expect(lit()).toEqual(['重计算']);
    read('证据');
    expect(lit()).toEqual(['证据']);
    await user.click(node('分块'));
    expect(lit()).toEqual(['分块']);
  });

  it('is lit as well when what was picked is none of the rows', () => {
    useSidebarUi.setState({ selectedTreeNodeId: 'gone' });
    render(<ArgumentTreeSection />);
    read('证据');
    expect(lit()).toEqual(['证据']);
  });

  it('its row is kept in sight, also when the line above the tree moves it down', () => {
    const shown: string[] = [];
    Element.prototype.scrollIntoView = function () { shown.push(this.querySelector('.mx-tree-name')!.textContent!); };
    onTestFinished(() => void delete (Element.prototype as Partial<Element>).scrollIntoView);
    render(<ArgumentTreeSection />);
    read('证据');
    expect(shown).toEqual(['证据']);
    act(() => store().setBranch(nodeId('证据')));
    expect(shown).toEqual(['证据', '证据']);
  });

  it('when it is folded away, the row it is in is lit', () => {
    useSidebarUi.setState({ closedTreeNodeIds: [nodeId('方法')] });
    render(<ArgumentTreeSection />);
    read('重计算');
    expect(lit()).toEqual(['方法']);
  });
});

describe('the keyboard in the tree', () => {
  const tabStops = () => nodes().filter((n) => n.tabIndex === 0).map((n) => n.querySelector('.mx-tree-name')!.textContent);

  it('one tab stop; the arrow keys walk the rows that are showing', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSection />);
    expect(tabStops()).toEqual(['研究问题与动机']);
    act(() => node('方法').focus());
    await user.keyboard('{ArrowDown}');
    expect(node('Tiling')).toHaveFocus();
    expect(tabStops()).toEqual(['Tiling']);
    await user.keyboard('{End}');
    expect(node('局限性与边界')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(node('局限性与边界')).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(node('分块')).toHaveFocus();
    await user.keyboard('{Home}{ArrowUp}');
    expect(node('研究问题与动机')).toHaveFocus();
  });

  it('right opens a section and then goes in, left folds it and then goes out; what is folded is passed over', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSection />);
    act(() => node('Tiling').focus());
    await user.keyboard('{ArrowLeft}');
    expect(queryNode('重计算')).not.toBeInTheDocument();
    await user.keyboard('{ArrowDown}');
    expect(node('分块')).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowRight}{ArrowRight}');
    expect(node('重计算')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(node('Tiling')).toHaveFocus();
  });

  it('Enter picks the row; so does Space', async () => {
    const user = userEvent.setup();
    render(<ArgumentTreeSection />);
    act(() => node('证据').focus());
    await user.keyboard('{Enter}');
    expect(store().ui.goTo).toMatchObject({ kind: 'section', id: nodeId('证据') });
    act(() => node('Tiling').focus());
    await user.keyboard(' ');
    expect(store().ui.goTo).toMatchObject({ kind: 'section', id: nodeId('Tiling') });
  });

  it('the keys it uses go no further, so the canvas skips them; the digits of the views still reach it', () => {
    render(<ArgumentTreeSection />);
    expect(fireEvent.keyDown(node('方法'), { key: 'ArrowDown' })).toBe(false); // its default was stopped
    expect(fireEvent.keyDown(node('方法'), { key: 'Home' })).toBe(false);
    expect(fireEvent.keyDown(node('方法'), { key: '3' })).toBe(true);
  });

  it('the lit row is the tab stop, else the first one', () => {
    useSidebarUi.setState({ selectedTreeNodeId: nodeId('分块') });
    const { unmount } = render(<ArgumentTreeSection />);
    expect(tabStops()).toEqual(['分块']);
    unmount();
    useSidebarUi.setState({ selectedTreeNodeId: 'gone' });
    render(<ArgumentTreeSection />);
    expect(tabStops()).toEqual(['研究问题与动机']);
    expect(lit()).toEqual([]);
  });
});
