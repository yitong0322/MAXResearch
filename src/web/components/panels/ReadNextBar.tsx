// Read-next list at the left of the bottom row: a pill 「待读引用论文 N | 待深挖概念 M」 that opens the
// list above it, as wide as the canvas area leaves it beside an open drawer. Each item can be checked off, put on the
// canvas (a paper as the card of a cited paper, filled by the server; an idea as a question to ask about it), or, for
// papers, opened as a new close-reading document (switch + ingest).
import { useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, CircleHelp, ExternalLink, LayoutDashboard, Trash2 } from 'lucide-react';
import type { ReadNextItem } from '../../../shared/types';
import { readNextCounts, useKnowledgeStore } from '../../store/knowledgeStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { useCanvasChrome } from '../../utils/useCanvasChrome';
import { placeFromList } from '../shared/boxActions';
import { fillCitationCard } from '../shared/citations';
import { GlassSurface } from '../ui/GlassSurface';
import { IconButton, Notice, PlainButton, Tag } from './controls';
import { describeError, openPaperAsWorkspace } from './workbench';

/** Identifier for opening a queued paper; null when it has neither arXiv ID, DOI nor link. */
export function readNextInput(item: ReadNextItem): string | null {
  const m = item.paper?.meta;
  if (!m) return null;
  return m.arxivId ?? m.doi ?? m.url ?? null;
}

/** Put a queued item on the canvas: a paper as the card of a cited paper, which the server is asked about (throws when
 * that fails; the card says so too), an idea as a question to ask about it. */
export async function pullOntoCanvas(item: ReadNextItem): Promise<void> {
  const box = placeFromList(item);
  if (box?.type === 'citation') await fillCitationCard(box.id, { readNextItemId: item.id });
}

/** The room the words of the pill need, with numbers of two digits: all of them, or only the first of each. */
const ALL_WORDS = 296;
const FEW_WORDS = 208;

/** `room`: how wide the pill can be, in pixels. */
export function ReadNextBar({ room = Infinity }: { room?: number }) {
  const open = useWorkspaceStore((s) => s.ui.readNextOpen);
  const { readNextWidth } = useCanvasChrome();
  const items = useKnowledgeStore((s) => s.readNext);
  const counts = readNextCounts({ readNext: items });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);

  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusyId(id);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusyId(null);
    }
  };

  const setOpen = (v: boolean) => useWorkspaceStore.getState().setReadNextOpen(v);
  const visible = items.filter((i) => showDone || i.status === 'pending');
  const papers = visible.filter((i) => i.kind === 'paper');
  const concepts = visible.filter((i) => i.kind === 'concept');

  const name = `待读引用论文 ${counts.papers} | 待深挖概念 ${counts.concepts}`;
  const says = (few: string, more: string, count: number) => (
    <span style={{ whiteSpace: 'nowrap' }}>
      {few}{room >= ALL_WORDS ? more : ''} <strong style={{ color: 'var(--sk-ink)' }}>{count}</strong>
    </span>
  );

  const row = (item: ReadNextItem) => {
    const done = item.status === 'done';
    const input = readNextInput(item);
    const busy = busyId === item.id;
    const unverified = item.kind === 'paper' && item.paper?.verificationStatus !== 'verified';
    return (
      <li key={item.id} data-item-id={item.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 4px', borderBottom: '0.5px solid var(--sk-border)' }}>
        <input
          type="checkbox"
          aria-label={`标记「${item.label}」${done ? '为未完成' : '为已完成'}`}
          checked={done}
          disabled={busy}
          onChange={() => void run(item.id, () => useKnowledgeStore.getState().updateReadNext(item.id, { status: done ? 'pending' : 'done' }))}
          style={{ marginTop: 3, accentColor: 'var(--sk-primary-solid)' }}
        />
        {/* the title and the buttons share a line while there is room; a narrow list puts the buttons under the title */}
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: '6px 10px' }}>
          <div style={{ flex: '1 1 240px', minWidth: 0 }}>
            <div className="sk-text-caption" style={{ color: done ? 'var(--sk-ink3)' : 'var(--sk-ink)', textDecoration: done ? 'line-through' : 'none', fontWeight: 'var(--sk-weight-tag)' }}>
              {item.label}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 2 }}>
              {item.paper?.meta.year ? <Tag>{item.paper.meta.year}</Tag> : null}
              {unverified ? (
                <Tag family="orange" title="外部检索没能核验这篇论文的元数据，以下信息只来自原文参考文献">
                  外部元数据待联网核验
                </Tag>
              ) : null}
              {item.reason ? (
                <span className="sk-text-mini" style={{ color: 'var(--sk-ink3)' }}>
                  {item.reason}
                </span>
              ) : null}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 4, flex: 'none' }}>
            <PlainButton disabled={busy} onClick={() => void run(item.id, () => pullOntoCanvas(item))} title={item.kind === 'paper' ? '在画布上放一张引用对比卡' : '在画布上放一个追问卡'}>
              {item.kind === 'paper' ? <LayoutDashboard size={14} /> : <CircleHelp size={14} />}
              拉到画布
            </PlainButton>
            {item.kind === 'paper' ? (
              <PlainButton
                disabled={busy || !input}
                title={input ? '为这篇论文新建一个精读画布并开始拆解' : '没有 arXiv 编号、DOI 或链接，无法自动打开'}
                onClick={() => input && void run(item.id, () => openPaperAsWorkspace(input, { fromReadNextItemId: item.id, label: item.label }))}
              >
                <ExternalLink size={14} />
                开新精读画布
              </PlainButton>
            ) : null}
            <IconButton label={`移出清单：${item.label}`} disabled={busy} onClick={() => void run(item.id, () => useKnowledgeStore.getState().removeReadNext(item.id))}>
              <Trash2 size={14} />
            </IconButton>
          </div>
        </div>
      </li>
    );
  };

  return (
    <section aria-label="读后拓展清单" style={{ position: 'relative', maxWidth: '100%', pointerEvents: 'auto' }}>
      <GlassSurface solid radius="pill" shadow="pill" style={{ display: 'inline-flex', maxWidth: '100%' }}>
        <button
          type="button"
          aria-expanded={open}
          aria-label={name}
          title={room >= ALL_WORDS ? undefined : name}
          onClick={() => setOpen(!open)}
          className="sk-pressable sk-text-caption"
          style={{ display: 'flex', alignItems: 'center', gap: 10, border: 'none', background: 'transparent', fontFamily: 'inherit', cursor: 'pointer', height: 'var(--sk-pills-height)', padding: '0 16px', color: 'var(--sk-ink2)' }}
        >
          <BookOpen size={16} />
          {room >= FEW_WORDS ? (
            <>
              {says('待读', '引用论文', counts.papers)}
              <span aria-hidden style={{ color: 'var(--sk-ink3)' }}>|</span>
              {says('待深挖', '概念', counts.concepts)}
            </>
          ) : null}
          <span style={{ marginLeft: 'auto', display: 'inline-flex' }}>{open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}</span>
        </button>
      </GlassSurface>
      {open ? (
        // above the pill, from its left end: as wide as the canvas area leaves it beside an open drawer
        <GlassSurface
          solid
          data-panel="read-next"
          radius="info"
          style={{ position: 'absolute', left: 0, bottom: 'calc(100% + 8px)', width: readNextWidth, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        >
          <div style={{ maxHeight: '42vh', overflowY: 'auto', padding: '12px 16px' }}>
            <label className="sk-text-mini" style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--sk-ink3)', marginBottom: 4 }}>
              <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} style={{ accentColor: 'var(--sk-primary-solid)' }} />
              显示已完成
            </label>
            {error ? <Notice tone="error">{error}</Notice> : null}
            <h3 className="sk-text-tag" style={{ margin: '8px 0 0', color: 'var(--sk-ink2)' }}>
              待读引用论文
            </h3>
            <ul aria-label="待读引用论文" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {papers.length ? papers.map(row) : <li className="sk-text-caption" style={{ color: 'var(--sk-ink3)', padding: '6px 4px' }}>还没有。在引用标号或引用卡上点「+ 读后拓展」加入。</li>}
            </ul>
            <h3 className="sk-text-tag" style={{ margin: '12px 0 0', color: 'var(--sk-ink2)' }}>
              待深挖概念
            </h3>
            <ul aria-label="待深挖概念" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {concepts.length ? concepts.map(row) : <li className="sk-text-caption" style={{ color: 'var(--sk-ink3)', padding: '6px 4px' }}>还没有。选中一段文字或术语，点「+ 读后拓展」加入。</li>}
            </ul>
          </div>
        </GlassSurface>
      ) : null}
    </section>
  );
}
