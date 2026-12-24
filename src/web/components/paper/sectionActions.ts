// What can be done with a section of the argument: from the plus of its box, from the row of buttons beside its box or
// its name, with a key.
import { BookOpen, ListPlus, ListTree, PanelTop, Pencil, SquareDashed } from 'lucide-react';
import { useNaming } from '../../store/writing';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { isStage, type Item } from '../../views/layout';
import { addCardAt, addSectionAt } from '../shared/frameworkActions';
import type { Action } from './Action';

const store = () => useWorkspaceStore.getState();

/** Something new in a box. */
export const makingsIn = (id: string, title: string): Action[] => [
  { name: '卡片', title: `在「${title}」里新建一张卡片`, icon: PanelTop, act: () => addCardAt({ side: 'in', id }) },
  { name: '框', title: `在「${title}」里新建一个框`, icon: SquareDashed, act: () => addSectionAt({ side: 'in', id }) },
];

/** Something new beside a name or under it. There are five stages and no more, and a card outside the argument has nothing
 * beside it or in it until it is in one of them. */
export function namesAt(item: Item): Action[] {
  if (item.kind !== 'label' || item.node.chapter < 0) return [];
  const { id } = item.node;
  const beside: Action = { name: '同级', title: '在后面加一个同级（Enter）', icon: ListPlus, keys: ['Enter'], act: () => addSectionAt({ side: 'after', id }) };
  const under: Action = { name: '下一级', title: '加一个下一级（Tab）', icon: ListTree, keys: ['Tab'], act: () => addSectionAt({ side: 'in', id }) };
  return isStage(item.node) ? [under] : [beside, under];
}

export const toThePages = (id: string): Action => ({
  name: '到通读',
  title: '到通读里讲它的那几页',
  icon: BookOpen,
  act: () => {
    const isCard = findBox(store(), id) !== undefined; // one outside the argument
    store().setView('read');
    store().goTo(isCard ? { kind: 'box', id } : { kind: 'section', id });
  },
});

export const anotherName = (id: string): Action => ({ name: '改名', title: '改名（F2）', icon: Pencil, keys: ['F2'], bare: true, act: () => useNaming.setState({ id }) });
