// The trash at the foot of the document sidebar: what was
// deleted, from where, how long it stays; one click puts an item back where it was, and emptying the trash asks first.
// A panel that opens above its button; Escape and a press outside close it.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { FileText, Folder, Trash2, Undo2 } from 'lucide-react';
import { TRASH_DAYS, type TrashItem } from '../../../shared/safety';
import { useLibraryStore } from '../../store/libraryStore';
import { useSidebarPrefs } from '../../store/sidebarPrefs';
import { ancestorIds } from '../../utils/libraryTree';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { GlassSurface } from '../ui/GlassSurface';
import { Notice } from './controls';

const PANEL_WIDTH = 300;
const GAP = 6;
const MARGIN = 8;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days until it goes, counting the day it goes on. */
export const daysLeft = (purgeAt: string, now = Date.now()): number =>
  Math.min(TRASH_DAYS, Math.max(1, Math.ceil((Date.parse(purgeAt) - now) / DAY_MS)));

const detailOf = (item: TrashItem): string =>
  [item.from.join(' / '), item.kind === 'folder' ? `${item.documents} 份文档` : '', `还剩 ${daysLeft(item.purgeAt)} 天`]
    .filter(Boolean)
    .join(' · ');

const causeOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Above its button, its left edge on the sidebar's, inside the window. */
function placeAbove(anchor: HTMLElement | null): { left: number; bottom: number } {
  const r = anchor?.getBoundingClientRect();
  if (!r) return { left: MARGIN, bottom: MARGIN };
  const side = anchor?.closest('aside')?.getBoundingClientRect().left ?? r.left - MARGIN;
  return { left: Math.max(MARGIN, Math.min(side + MARGIN, window.innerWidth - PANEL_WIDTH - MARGIN)), bottom: window.innerHeight - r.top + GAP };
}
const oneLine = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;

/** The button at the foot of the sidebar, and its panel. */
export function TrashButton() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="lib-icon-button"
        aria-label="回收站"
        title={`回收站（删掉的文档在这里放 ${TRASH_DAYS} 天）`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Trash2 size={16} aria-hidden />
      </button>
      {open ? (
        <TrashPanel
          anchor={button}
          onClose={(refocus) => {
            setOpen(false);
            if (refocus) button.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}

function TrashPanel({ anchor, onClose }: { anchor: RefObject<HTMLButtonElement | null>; onClose(refocus: boolean): void }) {
  const items = useLibraryStore((s) => s.trash);
  const [failed, setFailed] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [asking, setAsking] = useState(false);
  // placed in the first frame, so that it can take the keyboard at once (a hidden element cannot)
  const [at, setAt] = useState(() => placeAbove(anchor.current));
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    useLibraryStore
      .getState()
      .loadTrash()
      .then(() => setFailed(null), (e: unknown) => setFailed(causeOf(e)));
  }, []);

  useEffect(() => {
    const onResize = () => setAt(placeAbove(anchor.current));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [anchor]);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  useEffect(() => {
    if (asking) return; // the question is answered first
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || anchor.current?.contains(target)) return;
      close.current(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close.current(true);
    };
    window.addEventListener('pointerdown', onDown, true);
    // before the other listeners of the window: an Escape used here closes nothing else (the 问 AI drawer)
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [asking, anchor]);

  const act = async (work: () => Promise<void>) => {
    setPending(true);
    try {
      await work();
    } catch {
      // the sidebar says what went wrong (libraryStore.error)
    } finally {
      setPending(false);
    }
  };

  const restore = (item: TrashItem) =>
    act(async () => {
      await useLibraryStore.getState().restoreFromTrash(item.id);
      // open the folders it is in, so that it shows
      const prefs = useSidebarPrefs.getState();
      for (const id of ancestorIds(useLibraryStore.getState().nodes, item.nodeId)) prefs.setFolderCollapsed(id, false);
    });

  const documents = (items ?? []).reduce((n, item) => n + item.documents, 0);

  return createPortal(
    <>
      <div
        ref={ref}
        role="dialog"
        aria-label="回收站"
        tabIndex={-1}
        className="nokey"
        style={{
          position: 'fixed',
          left: at.left,
          bottom: at.bottom,
          zIndex: 40,
          width: PANEL_WIDTH,
          outline: 'none',
        }}
      >
        <GlassSurface
          solid
          radius="info"
          className="mx-pop-in"
          style={{
            maxHeight: 'min(440px, 70vh)',
            boxSizing: 'border-box',
            padding: '14px 12px 12px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingRight: 4 }}>
            <span className="sk-text-caption" style={{ color: 'var(--sk-ink)', fontWeight: 'var(--sk-weight-tag)' }}>
              回收站
            </span>
            {items?.length ? (
              <button
                type="button"
                className="mx-text-button sk-text-caption"
                aria-label="清空回收站"
                title="清空回收站：里面的一切永久删除"
                disabled={pending}
                onClick={() => setAsking(true)}
              >
                清空
              </button>
            ) : null}
          </div>

          {failed && !items ? <Notice tone="error">{`读不到回收站（${failed}）`}</Notice> : null}

          {items && items.length === 0 ? (
            <div style={{ padding: '12px 4px 8px', display: 'flex', flexDirection: 'column', gap: 4, textAlign: 'center' }}>
              <span className="sk-text-caption" style={{ color: 'var(--sk-ink2)' }}>
                回收站是空的
              </span>
              <span className="sk-text-mini" style={{ color: 'var(--sk-ink3)' }}>
                {`删掉的文档和文件夹会在这里放 ${TRASH_DAYS} 天`}
              </span>
            </div>
          ) : null}

          {items?.length ? (
            <ul role="list" style={{ listStyle: 'none', margin: 0, padding: 0, overflowY: 'auto', minHeight: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
              {items.map((item) => (
                <li key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0' }}>
                  <span style={{ flex: 'none', display: 'inline-grid', color: 'var(--sk-ink3)' }}>
                    {item.kind === 'folder' ? <Folder size={15} aria-hidden /> : <FileText size={15} aria-hidden />}
                  </span>
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <span className="sk-text-caption" title={item.name} style={{ color: 'var(--sk-ink)', ...oneLine }}>
                      {item.name}
                    </span>
                    <span className="sk-text-mini" style={{ color: 'var(--sk-ink3)', ...oneLine }}>
                      {detailOf(item)}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="lib-icon-button"
                    aria-label={`恢复「${item.name}」`}
                    title="恢复到原来的位置"
                    disabled={pending}
                    onClick={() => void restore(item)}
                  >
                    <Undo2 size={16} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </GlassSurface>
      </div>

      {asking ? (
        <ConfirmDialog
          title="清空回收站？"
          message={
            documents > 0
              ? `里面的 ${documents} 份文档会永久删除，连同它们的卡片、高亮批注、原文 PDF 和从它们加进待读清单的条目，无法恢复。全局词典里已经收的词条会保留。`
              : '里面的文件夹会永久删除，无法恢复。'
          }
          confirmLabel="清空"
          danger
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            void act(() => useLibraryStore.getState().emptyTrash());
          }}
        />
      ) : null}
    </>,
    document.body,
  );
}
