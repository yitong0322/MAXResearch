// What is opened large, over the canvas: the original words of a card to read closely, a figure, a cited paper, an
// interactive demo to use.
import type { CanvasBox } from '../../../shared/types';
import { findBox, getEffectiveBilingual, useWorkspaceStore } from '../../store/workspaceStore';
import { CitationView } from '../boxes/CitationBlock';
import { FigureView } from '../boxes/FigureView';
import { InteractiveView } from '../boxes/InteractiveBlock';
import { OriginalView } from '../boxes/OriginalView';
import { Modal } from '../panels/controls';
import { MathText } from '../reading/WikiMarkdown';
import { nameOfBlock } from './words';

/** As wide as each is best read: the words of the paper have lines of some 90 letters. */
const WIDTHS = { fold: 780, compare: 1120, figure_table: 960, citation: 680, interactive: 960, note: 0, qa: 0, highlight: 0 } as const;

function close() {
  const { closeInfoTip, openBox } = useWorkspaceStore.getState();
  closeInfoTip();
  openBox(null);
}

function viewOf(box: CanvasBox) {
  switch (box.type) {
    case 'fold':
      return <OriginalView box={box} />;
    case 'figure_table':
      return <FigureView box={box} />;
    case 'citation':
      return <CitationView box={box} />;
    case 'interactive':
      return <InteractiveView box={box} />;
    default:
      return null;
  }
}

export function OpenBlock() {
  const box = useWorkspaceStore((s) => (s.ui.openBoxId ? findBox(s, s.ui.openBoxId) : undefined));
  const compare = useWorkspaceStore((s) => !!box && getEffectiveBilingual(box, s.snapshot?.workspace.bilingualGlobal ?? false));
  const view = box && viewOf(box);
  if (!view) return null;
  const name = box.type === 'fold' ? box.payload.title || '未命名卡片' : nameOfBlock(box);
  return <Modal key={box.id} label={name} title={<MathText text={name} />} width={WIDTHS[compare ? 'compare' : box.type]} onClose={close}>{view}</Modal>;
}
