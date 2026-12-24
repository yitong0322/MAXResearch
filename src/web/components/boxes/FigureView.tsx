// A figure or table of the paper, opened over the canvas: as large as it goes, its caption to read and mark, and what it
// is evidence for.
import { Link2, MessageCircleQuestion, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { markedIn, paragraphsOf } from '../../../shared/cardText';
import { createEdge } from '../../../shared/factories';
import { EVIDENCE_RELATIONS, type FigureTableBox, type FoldBox, type RelationType } from '../../../shared/types';
import { pickBoxes } from '../../store/picked';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { LINK_STYLES } from '../../views/links';
import { Writing } from '../paper/CardPiece';
import { nameOfBlock } from '../paper/words';
import { PlainButton } from '../panels/controls';
import { PageBadge } from '../reading/PageBadge';
import { MathText } from '../reading/WikiMarkdown';
import { spawnQaBranch } from '../shared/boxActions';
import { AnnotationRow } from './AnnotationRow';
import { DataTable } from './DataTable';
import { FigureSign } from './FigureBlock';
import { MarkedBlock, PickMark } from './MarkedWords';
import { useAnnotations, useMarking } from './useMarking';
import { usePicture } from './usePicture';
import './blocks.css';

export function FigureView({ box }: { box: FigureTableBox }) {
  const { payload: p } = box;
  const { src, onError, missing } = usePicture(p);
  const boxes = useWorkspaceStore((s) => s.snapshot?.boxes);
  const [caption] = useMemo(() => paragraphsOf(box, markedIn(boxes ?? [])), [box, boxes]);
  const annotations = useAnnotations(box);
  const { root, onMouseUp, onMark, tools } = useMarking(box);
  return (
    <div className="mx-open">
      <div className="mx-open-head">
        <FigureSign kind={p.kind} />
        {p.sourceId && p.pageNumber !== null ? <PageBadge sourceId={p.sourceId} page={p.pageNumber} /> : null}
      </div>
      <Writing box={box} />
      {src ? <img className="mx-open-picture" src={src} alt={nameOfBlock(box)} onError={onError} /> : null}
      {p.structuredData ? <div className="mx-open-table"><DataTable data={p.structuredData} /></div> : null}
      {src || p.structuredData ? null : <p className="mx-open-missing">{missing}</p>}
      {p.keyTakeawayZh ? (
        <div className="mx-open-takeaway">
          <p><MathText text={p.keyTakeawayZh} /></p>
          <PlainButton onClick={() => void spawnQaBranch(box, p.keyTakeawayZh)}><MessageCircleQuestion size={14} aria-hidden />追问这条结论</PlainButton>
        </div>
      ) : null}
      {p.caption ? (
        <PickMark.Provider value={onMark}>
          <div ref={root} className="mx-passage mx-caption" onMouseUp={onMouseUp}>
            <MarkedBlock paragraph={caption} />
            {annotations.get(caption.index)?.map((note) => <AnnotationRow key={note.id} box={note} />)}
            {tools}
          </div>
        </PickMark.Provider>
      ) : null}
      <Evidence box={box} />
    </div>
  );
}

const EVIDENCE: readonly RelationType[] = EVIDENCE_RELATIONS;
const titleOf = (card: FoldBox): string => card.payload.title || '未命名卡片';

/** The cards it is evidence for, each with what kind of evidence it is. */
function Evidence({ box }: { box: FigureTableBox }) {
  const boxes = useWorkspaceStore((s) => s.snapshot?.boxes);
  const edges = useWorkspaceStore((s) => s.snapshot?.edges);
  const [linking, setLinking] = useState(false);
  const store = useWorkspaceStore.getState();
  const cards = (boxes ?? []).filter((b) => b.type === 'fold');
  const links = (edges ?? []).flatMap((edge) => {
    const other = edge.sourceBoxId === box.id ? edge.targetBoxId : edge.targetBoxId === box.id ? edge.sourceBoxId : null;
    const card = EVIDENCE.includes(edge.relationType) && cards.find((c) => c.id === other);
    return card ? [{ edge, card }] : [];
  });
  const free = cards.filter((c) => !links.some((l) => l.card === c));
  return (
    <div className="mx-evidence">
      {links.map(({ edge, card }) => (
        <div key={edge.id} style={{ color: LINK_STYLES[edge.relationType].text }}>
          <select
            aria-label={`证据类型：${titleOf(card)}`}
            value={edge.relationType}
            onChange={(e) => store.updateEdge(edge.id, { relationType: e.target.value as RelationType, label: LINK_STYLES[e.target.value as RelationType].label })}
          >
            {EVIDENCE.map((kind) => <option key={kind} value={kind}>{LINK_STYLES[kind].label}</option>)}
          </select>
          →
          <button
            type="button"
            title="去这张卡片"
            onClick={() => {
              pickBoxes([card.id]);
              store.focusBox(card.id);
            }}
          >
            {titleOf(card)}
          </button>
          <button type="button" aria-label={`去掉到「${titleOf(card)}」的连线`} title="去掉这条连线" onClick={() => store.removeEdges([edge.id])}>
            <X size={13} aria-hidden />
          </button>
        </div>
      ))}
      {linking ? (
        <select
          aria-label="连到论点卡片"
          autoFocus
          defaultValue=""
          onBlur={() => setLinking(false)}
          onChange={(e) => {
            setLinking(false);
            store.addEdge(createEdge({ workspaceId: box.workspaceId, sourceBoxId: box.id, targetBoxId: e.target.value, relationType: 'supports_claim', label: LINK_STYLES.supports_claim.label }));
          }}
        >
          <option value="" disabled>选择它支撑的卡片…</option>
          {free.map((c) => <option key={c.id} value={c.id}>{titleOf(c)}</option>)}
        </select>
      ) : free.length ? (
        <PlainButton onClick={() => setLinking(true)}><Link2 size={14} aria-hidden />证据连线</PlainButton>
      ) : null}
    </div>
  );
}
