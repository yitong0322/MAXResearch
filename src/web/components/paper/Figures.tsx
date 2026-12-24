// The figures a card speaks of where they are not on the canvas themselves: the first three, beside each other, filling
// the card from edge to edge, and under them the names of those there is no picture of. Each
// opens large.
import { Image, Table2 } from 'lucide-react';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { byPlace } from '../../../shared/figureHome';
import type { FigureTableBox, Size } from '../../../shared/types';
import { ratioOf, usePageShapes } from '../../store/pageShapes';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { FIGURE_GAP, figureRow } from '../../utils/figureRow';
import { nameOfBlock } from './words';

const FEW = 3;
/** Until the picture has loaded, one cut without a known place on its page is drawn in this shape. */
const GUESS: Size = { w: 4, h: 3 };

interface FiguresProps {
  figures: FigureTableBox[];
  /** Room across, in CSS pixels. */
  width: number;
  /** The most they may be high; a taller one is drawn smaller, in the middle of its frame. */
  row: number;
  /** The window is near enough to load them. */
  near: boolean;
}

export function Figures({ figures, width, row, near }: FiguresProps) {
  const [broken, setBroken] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<Record<string, Size>>({});
  const shapes = usePageShapes();
  const inOrder = [...figures].sort((a, b) => byPlace(a.payload, b.payload));
  const has = ({ payload: { imageUrl } }: FigureTableBox) => imageUrl !== null && !broken.includes(imageUrl);
  const pictures = inOrder.filter(has);
  const names = inOrder.filter((f) => !has(f));
  const few = pictures.slice(0, FEW);
  const rest = pictures.length - few.length;
  return (
    <>
      {few.length ? (
        <div className="mx-figures" style={{ gap: FIGURE_GAP }}>
          {figureRow(few.map((figure) => ({ figure, size: shapeOf(figure, loaded, shapes) })), width, row).map(({ w, h, pw, ph, figure: { figure } }) => (
            <Opens key={figure.id} figure={figure} className="mx-figure" size={{ width: w, height: h }}>
              {near ? (
                <img
                  src={figure.payload.imageUrl!}
                  alt=""
                  draggable={false}
                  style={{ width: pw, height: ph, borderRadius: pw === w ? 'inherit' : 0 }}
                  onLoad={(e) => {
                    const { naturalWidth: nw, naturalHeight: nh } = e.currentTarget;
                    if (nw && nh && !figure.payload.cropRect) setLoaded((known) => ({ ...known, [figure.id]: { w: nw, h: nh } }));
                  }}
                  onError={() => setBroken((urls) => [...urls, figure.payload.imageUrl!])}
                />
              ) : null}
            </Opens>
          ))}
          {rest ? <span className="mx-figures-rest">+{rest}</span> : null}
        </div>
      ) : null}
      {names.length ? (
        <div className="mx-figure-names">
          {names.map((figure) => {
            const Sign = figure.payload.kind === 'table' ? Table2 : Image;
            return <Opens key={figure.id} figure={figure}><Sign size={12} aria-hidden />{nameOfBlock(figure)}</Opens>;
          })}
        </div>
      ) : null}
    </>
  );
}

/** Its shape: from where it was cut on its page, else from the picture once loaded. */
function shapeOf(figure: FigureTableBox, loaded: Record<string, Size>, shapes: ReturnType<typeof usePageShapes.getState>): Size {
  const { cropRect, sourceId, pageNumber } = figure.payload;
  if (cropRect && cropRect.w > 0 && cropRect.h > 0 && sourceId) {
    // the page is `ratio` times as high as it is wide
    return { w: cropRect.w, h: cropRect.h * ratioOf(shapes, sourceId, pageNumber ?? 1) };
  }
  return loaded[figure.id] ?? GUESS;
}

function Opens({ figure, className = '', size, children }: { figure: FigureTableBox; className?: string; size?: { width: number; height: number }; children: ReactNode }) {
  const name = nameOfBlock(figure);
  return (
    <button
      type="button"
      className={`${className} nodrag sk-pressable`.trim()}
      aria-label={`打开 ${name}`}
      title={name}
      style={size}
      onClick={(e: MouseEvent) => {
        e.stopPropagation();
        useWorkspaceStore.getState().openBox(figure.id);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {children}
    </button>
  );
}
