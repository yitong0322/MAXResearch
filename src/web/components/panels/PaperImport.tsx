// Paper import: paste an arXiv link / ID or a DOI, or drop a local PDF (also anywhere on the window).
// The AI two-stage pipeline then streams into the canvas; IngestProgress shows it as ProcessingSteps.
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Check, CircleAlert, FileUp, Loader2, Plus } from 'lucide-react';
import { GlassSurface } from '../ui/GlassSurface';
import { GlassPillButton, Notice, PrimaryButton, TextInput } from './controls';
import { useIngestRunning } from '../../store/ingestActivity';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { NOTICE_WIDTH, POPOVER_TOP } from '../../utils/chromeLayout';
import { usePanelShift } from '../../utils/usePanelShift';
import { NoticeCard } from './NoticeCard';
import { importByIdentifier, importPdf, ingestOpenedPaper, INGEST_STEP_LABELS, INGEST_STEPS, useIngestStore, type StepState } from './workbench';

const IMPORT_PANEL_WIDTH = 400;

export function PaperImportButton({ disabled }: { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelShift = usePanelShift(rootRef, open, IMPORT_PANEL_WIDTH);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  /** `start` gets a function to call when the paper is in its document. */
  const run = async (start: (onIn: () => void) => Promise<void>) => {
    if (busy) return; // one paper at a time is fetched from here
    setBusy(true);
    setError(null);
    // Once the paper is in, taking it apart goes on in the progress panel, also while another document is read. So
    // get out of the way then, and be free for the next paper: two can be taken apart at the same time.
    let handedOver = false;
    const handOver = () => {
      if (handedOver) return; // the popover may be open for the next paper by the time this one is finished
      handedOver = true;
      setInput('');
      setOpen(false);
      setBusy(false);
    };
    try {
      await start(handOver);
      handOver();
    } catch (e) {
      // only an import fails this way, before the paper is in; what goes wrong later is shown in the progress panel
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = input.trim();
    if (!v) return;
    void run((onIn) => importByIdentifier(v, onIn));
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void run((onIn) => importPdf(file, onIn));
  };

  return (
    <div ref={rootRef} style={{ position: 'relative' }}>
      <GlassPillButton aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <Plus size={16} />
        导入论文
      </GlassPillButton>
      {open ? (
        <GlassSurface
          solid
          role="dialog"
          aria-label="导入论文"
          radius="info"
          style={{
            position: 'absolute',
            right: -panelShift, // right-aligned to the button, moved only to stay inside the top row
            top: POPOVER_TOP,
            width: IMPORT_PANEL_WIDTH,
            padding: 16,
            zIndex: 30,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <form onSubmit={submit} style={{ display: 'flex', gap: 8 }}>
            <TextInput aria-label="arXiv 链接、编号或 DOI" placeholder="粘贴 arXiv 链接、编号或 DOI" value={input} onChange={setInput} autoFocus disabled={busy} />
            <PrimaryButton type="submit" disabled={busy || !input.trim()}>
              {busy ? '导入中…' : '导入'}
            </PrimaryButton>
          </form>
          <div
            role="button"
            tabIndex={0}
            aria-label="选择或拖入 PDF"
            aria-disabled={busy}
            onClick={() => {
              if (!busy) fileRef.current?.click();
            }}
            onKeyDown={(e) => {
              if (!busy && (e.key === 'Enter' || e.key === ' ')) fileRef.current?.click();
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
            className="sk-pressable"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 6,
              padding: 20,
              borderRadius: 'var(--sk-radius-input)',
              border: `1px dashed ${over ? 'var(--sk-blue-solid)' : 'var(--sk-border)'}`,
              background: over ? 'var(--sk-blue-surface)' : 'var(--sk-page)',
              color: 'var(--sk-ink2)',
              cursor: busy ? 'default' : 'pointer',
            }}
          >
            <FileUp size={20} />
            <span className="sk-text-caption">把本地 PDF 拖到这里，或点击选择</span>
            <span className="sk-text-mini" style={{ color: 'var(--sk-ink3)' }}>
              双栏论文会自动按阅读顺序重排；扫描件（无文字层）暂不支持
            </span>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,.pdf"
            aria-label="上传 PDF"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void run((onIn) => importPdf(file, onIn));
            }}
          />
          <p className="sk-text-mini" style={{ margin: 0, color: 'var(--sk-ink3)' }}>
            当前文档还是空的就导入到这里，否则为这篇论文新建一份文档。
          </p>
          {error ? <Notice tone="error">{error}</Notice> : null}
        </GlassSurface>
      ) : null}
    </div>
  );
}

/** Drop a PDF anywhere on the workbench. */
export function useWindowPdfDrop(enabled: boolean, onError: (message: string) => void) {
  useEffect(() => {
    if (!enabled) return;
    const onOver = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    const onDrop = (e: globalThis.DragEvent) => {
      const file = e.dataTransfer?.files?.[0];
      if (!file || e.defaultPrevented) return;
      e.preventDefault();
      importPdf(file).catch((err) => onError(err instanceof Error ? err.message : String(err)));
    };
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [enabled, onError]);
}

/**
 * A paper that is in the workspace but was never fully 拆解 (the tab was closed or the server restarted mid-run, or
 * no model was connected when it was imported): offer to finish it. The server reuses the cards that exist.
 */
export function ResumeIngestNotice() {
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  // also when the progress panel shows another paper by now: this one is still running in this tab
  const running = useIngestRunning(snapshot?.workspace.id ?? '');
  if (!snapshot || running) return null;
  const wsId = snapshot.workspace.id;
  const source = snapshot.sources[0];
  if (!source) return null;
  const folds = snapshot.boxes.filter((b) => b.type === 'fold' && b.payload.sourceId === source.id);
  const waiting = folds.filter((b) => b.type === 'fold' && b.payload.status === 'pending').length;
  if (folds.length > 0 && waiting === 0) return null;
  return (
    <GlassSurface
      solid
      role="status"
      aria-label="论文还没有拆解完"
      radius="info"
      className="mx-pop-in"
      style={{ width: NOTICE_WIDTH, maxWidth: '100%', boxSizing: 'border-box', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8, pointerEvents: 'auto' }}
    >
      <span className="sk-text-caption" style={{ color: 'var(--sk-ink)' }}>
        {folds.length ? `这篇论文上次没有拆解完，还有 ${waiting} 张卡片等待生成。` : '这篇论文已经导入，但还没有拆解成卡片。'}
      </span>
      <PrimaryButton onClick={() => void ingestOpenedPaper(wsId, source.id, snapshot.workspace.title)}>{folds.length ? '继续拆解' : '开始拆解'}</PrimaryButton>
    </GlassSurface>
  );
}

const COLORS: Record<StepState, string> = { waiting: 'var(--sk-ink3)', running: 'var(--sk-primary)', done: 'var(--sk-success)', warning: 'var(--sk-warning)', error: 'var(--sk-danger)' };

/** The name of a button, in one piece. */
const named = (text: string) => <span style={{ whiteSpace: 'nowrap' }}>「{text}」</span>;

/** ProcessingSteps for the running / last import. */
export function IngestProgress() {
  const s = useIngestStore();
  if (!s.active) return null;
  const fillLabel = s.total ? `${INGEST_STEP_LABELS.fill}（${s.filled}/${s.total}${s.failed ? `，${s.failed} 张失败` : ''}）` : INGEST_STEP_LABELS.fill;
  const isPartly = s.failed > 0 || INGEST_STEPS.some((id) => s.steps[id] === 'warning');
  const state = s.error ? '导入没有完成' : !s.finished ? '正在拆解论文' : isPartly ? '部分完成' : '拆解完成';
  return (
    <NoticeCard name="论文拆解进度" title={`${state} · ${s.label}`} hint={s.label} close={s.finished || s.error ? { label: '关闭进度', act: s.dismiss } : null}>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {INGEST_STEPS.map((id) => {
          const st = s.steps[id];
          return (
            <li key={id} data-step={id} data-state={st} className="sk-text-caption" style={{ display: 'flex', alignItems: 'center', gap: 8, color: COLORS[st] }}>
              <span aria-hidden style={{ width: 16, display: 'inline-grid', placeItems: 'center' }}>
                {st === 'done' ? <Check size={14} /> : st === 'error' || st === 'warning' ? <CircleAlert size={14} /> : st === 'running' ? <Loader2 size={14} className="mx-spin" /> : '·'}
              </span>
              {id === 'fill' ? fillLabel : INGEST_STEP_LABELS[id]}
            </li>
          );
        })}
      </ol>
      {s.error ? <Notice tone="error">{s.error}</Notice> : null}
      {s.finished && !s.error && s.failed ? (
        // the cards that were not written say so themselves, with a button that writes them again
        <Notice tone="warning">
          失败的 {s.failed} 张卡片，可以在卡片上点{named('一键重试')}。
        </Notice>
      ) : null}
      {s.finished && !s.error && s.steps.links === 'warning' ? (
        <Notice tone="warning">
          卡片之间还没有连上，可以点{named('连线')}，再点{named('让 AI 找联系')}。
        </Notice>
      ) : null}
    </NoticeCard>
  );
}
