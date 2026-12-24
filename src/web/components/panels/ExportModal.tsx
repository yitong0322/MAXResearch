// Export: a web page that works without a network (.html), or a PDF, in one of the three views with as much text as one
// wants; everything, or only what a filter or a branch leaves on the canvas. Saves pending edits first, so that the
// server exports the latest. The PDF comes from the server's headless browser; without one, the print view opens in a new
// window and the system print dialog ("存储为 PDF") takes over.
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import type { ExportRequest } from '../../../shared/api';
import { cardsOf } from '../../../shared/outline';
import { PAPER_VIEWS, TEXT_LEVELS, type ExportFormat, type PaperView, type TextLevel } from '../../../shared/types';
import { api } from '../../api/client';
import { isNarrowed, shownOutlineIn } from '../../store/paper';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { LEVEL_LABELS, VIEW_LABELS } from '../paper/words';
import { SegmentedPills, type PillOption } from '../ui/SegmentedPills';
import { errorText, Modal, Notice, PlainButton, PrimaryButton, saveBlob, Section } from './controls';

type Scope = 'all' | 'shown';

const FORMATS: PillOption<ExportFormat>[] = [
  { value: 'html', label: '离线网页' },
  { value: 'pdf', label: 'PDF' },
];
const VIEWS: PillOption<PaperView>[] = PAPER_VIEWS.map((value) => ({ value, label: VIEW_LABELS[value] }));
const LEVELS: PillOption<TextLevel>[] = TEXT_LEVELS.map((value) => ({ value, label: LEVEL_LABELS[value] }));
const SCOPES: PillOption<Scope>[] = [
  { value: 'all', label: '全部' },
  { value: 'shown', label: '只要现在显示的' },
];

export interface ExportModalProps {
  open: boolean;
  onClose: () => void;
}

/** Open the print HTML in a new window and start printing. Returns false when the popup was blocked. */
function openPrintWindow(html: string): boolean {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const w = window.open(url, '_blank');
  if (!w) {
    URL.revokeObjectURL(url);
    return false;
  }
  const print = () => {
    try {
      w.focus();
      w.print();
    } catch {
      /* the user can still print from the window */
    }
  };
  w.addEventListener('load', () => setTimeout(print, 300), { once: true });
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
  return true;
}

/** Mounted anew each time it opens: it starts from what is on the canvas then. */
export function ExportModal({ open, onClose }: ExportModalProps) {
  return open ? <ExportDialog onClose={onClose} /> : null;
}

function ExportDialog({ onClose }: { onClose: () => void }) {
  const narrowed = useWorkspaceStore(isNarrowed);
  const [format, setFormat] = useState<ExportFormat>('html');
  const [view, setView] = useState<PaperView>(() => useWorkspaceStore.getState().snapshot?.workspace.view ?? 'read');
  const [level, setLevel] = useState<TextLevel>('full');
  const [scope, setScope] = useState<Scope>(narrowed ? 'shown' : 'all');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [pendingPrint, setPendingPrint] = useState<string | null>(null);

  // as much text as that view shows on the canvas
  useEffect(() => {
    const ws = useWorkspaceStore.getState().snapshot?.workspace;
    if (ws) setLevel(ws.views[view].level);
  }, [view]);

  const runExport = async () => {
    const store = useWorkspaceStore.getState();
    const id = store.snapshot?.workspace.id;
    if (!id) return;
    setBusy(true);
    setNotice(null);
    setPendingPrint(null);
    try {
      await store.flushSave();
      const shown = scope === 'shown' && narrowed ? shownOutlineIn(useWorkspaceStore.getState()) : null;
      const { hidden } = useWorkspaceStore.getState().ui;
      const body: ExportRequest = { view, level, ...(shown ? { cardIds: cardsOf(shown).map((c) => c.box.id), ...(hidden.length ? { hidden } : {}) } : {}) };
      if (format === 'html') {
        const file = await api.exportHtml(id, body);
        saveBlob(file.blob, file.fileName);
        setNotice({ tone: 'ok', text: `已下载 ${file.fileName}，断网时双击即可打开。` });
        return;
      }
      const result = await api.exportPdf(id, body);
      if (result.kind === 'pdf') {
        saveBlob(result.blob, result.fileName);
        setNotice({ tone: 'ok', text: `已下载 ${result.fileName}。` });
      } else if (openPrintWindow(result.html)) {
        setNotice({ tone: 'ok', text: '本机没找到可用的 Chrome / Edge，已打开打印视图，在打印对话框里选「存储为 PDF」。' });
      } else {
        setPendingPrint(result.html);
        setNotice({ tone: 'ok', text: '打印视图已准备好，点下面的按钮打开，再选「存储为 PDF」。' });
      }
    } catch (e) {
      setNotice({ tone: 'error', text: `导出没有完成：${errorText(e)}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal label="导出" title="导出" width={480} locked={busy} onClose={onClose}>
      <Section title="格式">
        <SegmentedPills<ExportFormat> ariaLabel="格式" value={format} options={FORMATS} onChange={setFormat} />
      </Section>
      <Section title="视图">
        <SegmentedPills<PaperView> ariaLabel="导出的视图" value={view} options={VIEWS} onChange={setView} />
      </Section>
      <Section title="文字多少">
        <SegmentedPills<TextLevel> ariaLabel="导出的文字多少" value={level} options={LEVELS} onChange={setLevel} />
      </Section>
      {narrowed ? (
        <Section title="范围">
          <SegmentedPills<Scope> ariaLabel="范围" value={scope} options={SCOPES} onChange={setScope} />
        </Section>
      ) : null}
      {notice ? <Notice tone={notice.tone} style={{ marginBottom: 12 }}>{notice.text}</Notice> : null}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        {pendingPrint ? (
          <PlainButton
            onClick={() => {
              if (openPrintWindow(pendingPrint)) setPendingPrint(null);
              else setNotice({ tone: 'error', text: '浏览器拦截了新窗口，请允许本页面打开弹出窗口后再试。' });
            }}
          >
            打开打印视图
          </PlainButton>
        ) : null}
        <PrimaryButton disabled={busy} onClick={() => void runExport()}>
          <Download size={16} aria-hidden />
          {busy ? '正在导出…' : '导出'}
        </PrimaryButton>
      </div>
    </Modal>
  );
}
