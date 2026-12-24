// A figure or table of the paper on the canvas: its number, what it shows, what it is evidence for. Beside its page its
// picture is there already; elsewhere it has it, small. It opens large.
import { Maximize2 } from 'lucide-react';
import type { OutlineCard } from '../../../shared/outline';
import type { FigureTableBox } from '../../../shared/types';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { Tag } from '../../views/links';
import { LinkTags, Writing } from '../paper/CardPiece';
import { markedWith, MarkLines } from '../paper/Marks';
import { nameOfBlock } from '../paper/words';
import { PageBadge } from '../reading/PageBadge';
import { MathText } from '../reading/WikiMarkdown';
import { familyVar } from '../shared/colors';
import { DataTable } from './DataTable';
import { usePicture } from './usePicture';
import './blocks.css';

export function FigureSign({ kind }: { kind: FigureTableBox['payload']['kind'] }) {
  const color = kind === 'table' ? 'teal' : 'green';
  return <span className="mx-block-tag" style={{ background: familyVar(color, 'surface'), color: familyVar(color, 'text') }}>{kind === 'table' ? '表' : '图'}</span>;
}

interface FigureBlockProps {
  box: FigureTableBox;
  /** The card it stands with. */
  card: OutlineCard | null;
  selected: boolean;
  /** The page it is on is on the canvas, beside it. */
  onPage: boolean;
  tags: Tag[];
}

export function FigureBlock({ box, card, selected, onPage, tags }: FigureBlockProps) {
  const { payload: p } = box;
  const { src, onError, missing } = usePicture(p);
  const name = nameOfBlock(box);
  const opens = { type: 'button', 'aria-label': `打开 ${name}`, title: '打开大图', onClick: () => useWorkspaceStore.getState().openBox(box.id) } as const;
  return (
    <div className="mx-block" data-box-type="figure_table" data-box-id={box.id} data-selected={selected}>
      <div className="mx-block-head">
        <FigureSign kind={p.kind} />
        <span>{name}</span>
        {onPage ? <button {...opens} className="mx-block-action nodrag"><Maximize2 size={13} aria-hidden /></button> : null}
        {!onPage && p.sourceId && p.pageNumber !== null ? <PageBadge sourceId={p.sourceId} page={p.pageNumber} /> : null}
      </div>
      <Writing box={box} />
      {onPage ? null : (
        <button {...opens} className="mx-picture nodrag" data-empty={!src && !p.structuredData && p.status !== 'pending'}>
          {src ? <img src={src} alt="" draggable={false} onError={onError} /> : p.structuredData ? <DataTable data={p.structuredData} /> : <span>{missing}</span>}
        </button>
      )}
      {p.keyTakeawayZh ? <div className="mx-block-text"><MathText text={p.keyTakeawayZh} /></div> : null}
      {onPage || !card ? null : <MarkLines of={markedWith(card, box.id)} />}
      <LinkTags tags={tags} on={box.id} />
    </div>
  );
}
