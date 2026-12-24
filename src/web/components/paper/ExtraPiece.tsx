// What stands with a card, beside a page or on its own: the figures of the paper, the papers it cites, and what the user
// made.
import type { PageSpot } from '../../../shared/types';
import { asPointed } from '../../store/selected';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { CitationTile } from '../boxes/CitationBlock';
import { FigureBlock } from '../boxes/FigureBlock';
import { InteractiveTile } from '../boxes/InteractiveBlock';
import { NoteBlock } from '../boxes/NoteBlock';
import { QaBlock } from '../boxes/QaBlock';
import type { PieceData, PieceProps } from './piece';
import { useMeasured } from './sizes';

function Block({ data: { box, card, seen, tags }, selected }: { data: PieceData<'extra'>; selected: boolean }) {
  switch (box.type) {
    case 'note':
      return <NoteBlock box={box} selected={selected} says={seen ? undefined : box.payload.quote} />;
    case 'qa':
      return <QaBlock box={box} selected={selected} says={seen ? undefined : box.payload.quote} />;
    case 'interactive':
      return <InteractiveTile box={box} selected={selected} />;
    case 'citation':
      return <CitationTile box={box} selected={selected} />;
    case 'figure_table':
      return <FigureBlock box={box} card={card} selected={selected} onPage={seen} tags={tags} />;
  }
}

/** The page it was made for, where that page is not beside it: it leads there. */
function MadeFor({ sourceId, page }: PageSpot) {
  return (
    <button
      type="button"
      className="mx-range mx-range-link mx-made-for nodrag"
      aria-label={`回到第 ${page} 页`}
      title={`到通读的第 ${page} 页`}
      onClick={(e) => {
        e.stopPropagation();
        const store = useWorkspaceStore.getState();
        store.setView('read');
        store.goTo({ kind: 'page', sourceId, page });
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      P.{page}
    </button>
  );
}

export function ExtraPiece({ data, selected }: PieceProps<'extra'>) {
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const page = data.view === 'read' ? null : data.box.page;
  return (
    <div className="mx-piece">
      <div ref={ref} data-made-for={page?.page} {...('quote' in data.box.payload && data.box.payload.quote ? asPointed(data.box.id) : {})}>
        <Block data={data} selected={selected} />
        {page ? <MadeFor {...page} /> : null}
      </div>
    </div>
  );
}
