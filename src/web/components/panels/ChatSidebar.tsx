// The chat on the right of the canvas (问 AI): a sidebar shown or hidden on its own, its width changed from its left edge, both remembered on this computer.
// In it one conversation of the open paper at a time: its turns, oldest first, each question a soft bubble on the
// right, each reply full width under it: an answer sentence by sentence with the pages it comes from, what the paper does
// not say apart; or what was changed on the canvas, a small card of changes each leading to what it changed, with 撤销
// while it is the last thing done. Under a reply a row of small icon buttons (钉到画布, 总结成卡片, 复制) and the
// model that wrote it. A message on its way shows its steps as they go and its answer as it is written. In the
// header the conversation open, a menu of the others (switch, rename, delete) and 新对话. At the bottom one composer for
// questions and changes alike: the files to send, the text, and under it the paperclip, the model that answers
// (ChatModelPicker) and a round send button; what is picked on the canvas goes along with it.
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowUp, Check, ChevronDown, Combine, Copy, FileText, FolderPlus, Link, Loader2, MoveRight, PanelRightClose, Paperclip, PenLine, Pin, Plus, SquarePen, StickyNote, TextCursorInput, Trash2, Unlink, X, type LucideIcon } from 'lucide-react';
import { answerContent, ATTACH_LIMITS, readAnswer, type AskRecord, type AskSource, type ChatAttachment } from '../../../shared/ask';
import { EDIT_LIMIT, type EditChange, type Refusal } from '../../../shared/edits';
import type { WorkspaceSnapshot } from '../../../shared/types';
import { api } from '../../api/client';
import { askAgain, askAi, canUndoEdit, closeAsk, forget, partOf, pinnedCard, pinRecord, summarizeRecord, summaryOf, undoEdit, useAskAi, type AskPending } from '../../store/askAi';
import { useChatModelNow } from '../../store/chatModel';
import { chooseThread, deleteThread, openThread, recordsIn, renameThread, threadsOf, useChatThreads } from '../../store/chatThreads';
import { routeText } from '../../utils/modelChoices';
import { ChatModelPicker } from './ChatModelPicker';
import { pickBoxes, pickSection } from '../../store/picked';
import { useSelected } from '../../store/selected';
import { CHAT_WIDTH, useSidebarPrefs } from '../../store/sidebarPrefs';
import { uncover } from '../../store/uncover';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { readCanvasChrome, readSidebarLimits, useCanvasChrome, useSidebarLimits } from '../../utils/useCanvasChrome';
import { LINK_STYLES } from '../../views/links';
import { GrowingText } from '../boxes/GrowingText';
import '../boxes/blocks.css';
import { AskAnswerView } from '../shared/AskAnswerView';
import '../shared/ask.css';
import '../shared/motion.css';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';
import { Notice, PlainButton } from './controls';
import { StepList, type Step } from './StepList';
import { SidebarEdge } from './SidebarEdge';
import './panels.css';
import { withKeys } from '../../utils/platform';

const NO_RECORDS: AskRecord[] = [];

const IMAGE_ENDINGS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
const DOCUMENT_ENDINGS = ['.pdf', '.docx', '.md', '.markdown', '.txt'];
const ending = (name: string) => (/\.[^.]+$/.exec(name)?.[0] ?? '').toLowerCase();

/** A file to send with the next message: on its way up, there, or not taken. */
interface DraftFile {
  key: string;
  name: string;
  image: boolean;
  /** Of a picture: shown from this computer while it goes up. */
  preview: string | null;
  attachment: ChatAttachment | null;
  failed: boolean;
}
let draftKey = 0;
/** Above the first turn. */
const THREAD_TOP = 4;

/** Where the canvas is not beside the original but under it, the original steps aside to show what was asked for there. */
const showCanvas = () => {
  if (useWorkspaceStore.getState().ui.pdfPreview && !readCanvasChrome().fitCover) useWorkspaceStore.getState().closePdfPreview();
};

/** Words of a file without pages are shown in their card, on the canvas. */
const shown = (source: AskSource) => {
  if (source.excerpts[0].page === null) showCanvas();
};

/** A card or a block, or a section, on the canvas: picked and gone to. */
function goTo(target: EditChange['target'], id: string) {
  const store = useWorkspaceStore.getState();
  uncover(id);
  if (target === 'section') {
    pickSection(id);
    store.goTo({ kind: 'section', id });
  } else {
    pickBoxes([id]);
    store.focusBox(id);
  }
  showCanvas();
}

export function ChatSidebar() {
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const branchId = useWorkspaceStore((s) => s.ui.branchId);
  const picked = useWorkspaceStore((s) => s.ui.selectedBoxIds.length);
  const words = useSelected((s) => s.now?.quote.text ?? null);
  const allPending = useAskAi((s) => s.pending);
  const focus = useAskAi((s) => s.focus);
  const opened = useChatThreads((s) => s.open);
  const width = useCanvasChrome().chatWidth;
  const maxWidth = useSidebarLimits().chat;
  const setWidth = useSidebarPrefs((s) => s.setChatWidth);
  const workspaceId = snapshot?.workspace.id ?? null;
  const thread = snapshot ? openThread(snapshot, opened) : null;
  const records = recordsIn(snapshot?.asked ?? NO_RECORDS, thread);
  const pending = allPending.filter((p) => p.workspaceId === workspaceId && p.thread === thread && thread !== null);
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLElement>(null);
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<DraftFile[]>([]);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const model = useChatModelNow();
  const fileInput = useRef<HTMLInputElement>(null);
  const filesOf = useRef<string | null>(null);

  // files not sent stay with the paper they were added in
  if (filesOf.current !== workspaceId) {
    filesOf.current = workspaceId;
    if (files.length) setFiles([]);
  }

  const toLine = () => composer.current?.querySelector('textarea')?.focus();
  // asked to be written in (opened from search): the keyboard goes to its line
  useEffect(() => {
    if (focus) toLine();
  }, [focus]);

  // opened, switched, or asked in: the last turn at the top, read from there down as it comes
  const asked = records.length + pending.length;
  const seen = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    const now = `${workspaceId} ${thread} ${asked}`;
    if (!el || seen.current === now) return;
    seen.current = now;
    const last = [...el.querySelectorAll<HTMLElement>('.mx-ask-turn')].at(-1);
    if (last) el.scrollTop += last.getBoundingClientRect().top - el.getBoundingClientRect().top - THREAD_TOP;
  }, [asked, workspaceId, thread]);

  if (!snapshot) return null;

  const uploading = files.some((f) => !f.attachment && !f.failed);
  const ready = files.flatMap((f) => (f.attachment ? [f.attachment] : []));
  const blind = !!model && files.some((f) => f.image) && !model.images;
  const canSend = !!draft.trim() && !uploading && !blind;

  const send = () => {
    if (!canSend) return;
    askAi(draft, { chat: true, attachments: ready });
    setDraft('');
    for (const f of files) if (f.preview) URL.revokeObjectURL(f.preview);
    setFiles([]);
    setFileNotice(null);
  };

  /** Files added with the paperclip, pasted or dropped: checked here, then uploaded one by one at once. */
  const addFiles = (list: File[]) => {
    if (!list.length) return;
    const room = ATTACH_LIMITS.files - files.length;
    const notices: string[] = [];
    if (list.length > room) notices.push(`一次最多发 ${ATTACH_LIMITS.files} 个文件`);
    const taken: Array<{ draft: DraftFile; file: File }> = [];
    for (const file of list.slice(0, Math.max(0, room))) {
      const image = IMAGE_ENDINGS.includes(ending(file.name)) || (file.type.startsWith('image/') && !ending(file.name));
      if (!image && !DOCUMENT_ENDINGS.includes(ending(file.name))) {
        notices.push(`不能发送这种文件：${file.name}。可以发图片、PDF、Word、Markdown 或文本文件。`);
        continue;
      }
      if (file.size > ATTACH_LIMITS.bytes) {
        notices.push(`${file.name} 超过 10 MB，不能发送。`);
        continue;
      }
      const preview = image && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
      taken.push({ draft: { key: `f${++draftKey}`, name: file.name, image, preview, attachment: null, failed: false }, file });
    }
    setFileNotice(notices.length ? notices.join('\n') : null);
    if (!taken.length || !workspaceId) return;
    setFiles((now) => [...now, ...taken.map((x) => x.draft)]);
    for (const { draft: d, file } of taken) {
      const named = file.name ? file : new File([file], `image${ending(file.type.replace('image/', '.')) || '.png'}`, { type: file.type });
      api.uploadChatFile(workspaceId, named).then(
        ({ attachment }) => setFiles((now) => now.map((f) => (f.key === d.key ? { ...f, attachment } : f))),
        (e: unknown) => {
          setFiles((now) => now.map((f) => (f.key === d.key ? { ...f, failed: true } : f)));
          setFileNotice(e instanceof Error ? e.message : String(e));
        },
      );
    }
  };
  const removeFile = (key: string) => {
    const f = files.find((x) => x.key === key);
    if (!f) return;
    if (f.preview) URL.revokeObjectURL(f.preview);
    if (f.attachment && workspaceId) void api.deleteChatFile(workspaceId, f.attachment.id).catch(() => undefined);
    setFiles((now) => now.filter((x) => x.key !== key));
  };
  const onPaste = (e: ClipboardEvent) => {
    const pasted = [...e.clipboardData.files];
    if (!pasted.length) return;
    e.preventDefault();
    addFiles(pasted);
  };
  // a file dropped on the chat is sent with the message, not imported: the window's drop (useWindowPdfDrop) leaves a
  // drop that was already taken
  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
  };
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    addFiles([...e.dataTransfer.files]);
  };
  // Enter sends, ⇧Enter is a new line; while an input method is at work, Enter is for that
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };
  const example = (text: string) => {
    setDraft(text);
    requestAnimationFrame(toLine);
  };

  return (
    <aside
      aria-label="问 AI"
      className="nokey"
      onDragOver={onDragOver}
      onDrop={onDrop}
      style={{
        position: 'relative',
        zIndex: 1,
        flex: 'none',
        width,
        height: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--sk-card)',
        borderLeft: '0.5px solid var(--sk-border)',
        color: 'var(--sk-ink)',
      }}
    >
      {/* the same row as the titles of the sidebars on the left: its button centres on the line the controls over the canvas do */}
      <div className="mx-chat-head" style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '24px 8px 9px 14px', flex: 'none' }}>
        <ThreadMenu snapshot={snapshot} thread={thread} />
        <span style={{ flex: '0 1 auto', marginLeft: 'auto', minWidth: 0, display: 'flex', justifyContent: 'flex-end', alignItems: 'center' }}>
          {branchId ? (
            <span className="mx-ask-scope" style={{ maxWidth: '100%' }} title={`${partOf(snapshot, branchId)}\n只问现在只看的这一部分`}>
              {partOf(snapshot, branchId)}
            </span>
          ) : null}
        </span>
        <button
          type="button"
          className="lib-icon-button"
          aria-label={'新对话'}
          title={'新对话'}
          disabled={thread === null}
          onClick={() => {
            chooseThread(snapshot.workspace.id, null);
            requestAnimationFrame(toLine);
          }}
        >
          <SquarePen size={16} aria-hidden />
        </button>
        <button type="button" className="lib-icon-button" aria-label={'收起问 AI'} title={'收起问 AI'} onClick={closeAsk}>
          <PanelRightClose size={16} aria-hidden />
        </button>
      </div>

      <div ref={scroller} className="mx-ask-scroll nowheel" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: `${THREAD_TOP}px 14px 16px` }}>
        {asked ? (
          <div className="mx-ask-thread" aria-live="polite">
            {records.map((r) => (r.edit ? <Edited key={r.id} record={r} snapshot={snapshot} /> : <Answered key={r.id} record={r} snapshot={snapshot} />))}
            {pending.map((p) => (
              <Coming key={p.id} pending={p} snapshot={snapshot} />
            ))}
          </div>
        ) : (
          <div className="mx-chat-empty">
            {EXAMPLES.map((text) => (
              <button key={text} type="button" className="mx-chat-example" onClick={() => example(text)}>
                {text}
              </button>
            ))}
          </div>
        )}
      </div>

      <footer ref={composer} style={{ flex: 'none', padding: '8px 12px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {picked || words ? (
          <div className="mx-chat-picked" title={words ?? undefined}>
            {words ? '已选文字' : `已选 ${picked} 项`}
          </div>
        ) : null}
        {fileNotice ? (
          <Notice tone="error" action={<PlainButton onClick={() => setFileNotice(null)}>关闭</PlainButton>}>
            {fileNotice}
          </Notice>
        ) : null}
        {blind && model?.route ? (
          <Notice tone="error" action={<PlainButton onClick={() => setPickerOpen(true)}>换一个模型</PlainButton>}>
            {`${routeText(model.providers, model.route).split(' · ')[0]} 看不了图片，换一个服务商再发`}
          </Notice>
        ) : null}
        {/* a press anywhere on the field that is not a control puts the keyboard in its text */}
        <div
          className="mx-chat-composer"
          onPaste={onPaste}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              e.preventDefault();
              toLine();
            }
          }}
        >
          {files.length ? (
            <ul className="mx-chat-files" aria-label={'要发送的文件'}>
              {files.map((f) => (
                <li key={f.key} className="mx-chat-file" data-state={f.failed ? 'failed' : f.attachment ? 'ready' : 'uploading'} title={f.name}>
                  {f.image && (f.preview || f.attachment) ? (
                    <img src={f.preview ?? api.chatFileUrl(workspaceId!, f.attachment!.id)} alt={f.name} />
                  ) : (
                    <FileText size={14} aria-hidden style={{ flex: 'none' }} />
                  )}
                  {f.image ? null : <span className="mx-chat-file-name">{f.name}</span>}
                  {!f.attachment && !f.failed ? <Loader2 size={12} className="mx-spin" aria-label={'正在上传'} /> : null}
                  <button type="button" className="mx-chat-file-remove" aria-label={`移除 ${f.name}`} title={`移除 ${f.name}`} onClick={() => removeFile(f.key)}>
                    <X size={12} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <GrowingText value={draft} placeholder={records.length ? '继续问，或让 AI 改画布…' : '问问题，或让 AI 改画布…'} aria-label={'问 AI'} onChange={setDraft} onCancel={() => (document.activeElement as HTMLElement | null)?.blur()} onKeyDown={onKeyDown} />
          <div className="mx-chat-tools">
            <button
              type="button"
              className="lib-icon-button"
              aria-label={'添加图片或文件'}
              title={`添加图片或文件（也可以粘贴、拖进来），最多 ${ATTACH_LIMITS.files} 个，每个 10 MB 以内`}
              disabled={files.length >= ATTACH_LIMITS.files}
              onClick={() => fileInput.current?.click()}
            >
              <Paperclip size={16} aria-hidden />
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              aria-label={'添加文件'}
              accept={[...IMAGE_ENDINGS, ...DOCUMENT_ENDINGS].join(',')}
              onChange={(e) => {
                addFiles([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
            <ChatModelPicker open={pickerOpen} onOpenChange={setPickerOpen} />
            <button type="button" className="mx-chat-send sk-pressable" aria-label={'发送'} title={'发送（⏎），换行（⇧⏎）'} disabled={!canSend} onClick={send}>
              <ArrowUp size={16} aria-hidden />
            </button>
          </div>
        </div>
      </footer>

      <SidebarEdge
        side="left"
        label="调整问 AI 宽度"
        width={width}
        maxWidth={maxWidth}
        readDrawn={() => readCanvasChrome().chatWidth}
        readLimit={() => readSidebarLimits().chat}
        setWidth={setWidth}
        sizes={CHAT_WIDTH}
      />
    </aside>
  );
}

/** What an empty conversation offers to start with: each fills the line, to be sent or changed. */
const EXAMPLES: readonly string[] = ['总结这篇论文', '这篇论文有哪些局限', '把相关的卡片连起来'];

/** The conversation open, as the header's title; a menu of the others, newest first, and to rename or delete this one. */
function ThreadMenu({ snapshot, thread }: { snapshot: WorkspaceSnapshot; thread: string | null }) {
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const threads = threadsOf(snapshot.asked ?? NO_RECORDS);
  const now = threads.find((x) => x.id === thread);
  const title = now?.title ?? '新对话';
  if (!threads.length) {
    return (
      <span className="sk-text-tag" style={{ flex: 'none', color: 'var(--sk-ink2)' }}>
        {'问 AI'}
      </span>
    );
  }
  if (naming !== null && now) {
    const done = (keep: boolean) => {
      if (keep) renameThread(now.id, naming);
      setNaming(null);
    };
    return (
      <input
        className="mx-chat-thread-name"
        aria-label={'对话名'}
        autoFocus
        value={naming}
        onChange={(e) => setNaming(e.target.value)}
        onBlur={() => done(true)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            done(e.key === 'Enter');
          }
        }}
      />
    );
  }
  const items: ContextMenuItem[] = [
    ...threads.map((x) => ({ label: x.title, checked: x.id === thread, group: '对话', onSelect: () => chooseThread(snapshot.workspace.id, x.id) })),
    ...(now
      ? [
          { label: '重命名对话', onSelect: () => setNaming(now.title) },
          { label: '删除对话', danger: true, onSelect: () => setDeleting(true) },
        ]
      : []),
  ];
  const at = button.current?.getBoundingClientRect();
  return (
    <>
      <button
        ref={button}
        type="button"
        className="mx-chat-thread"
        aria-label={`对话：${title}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title}
        onClick={() => setOpen(!open)}
      >
        <span className="mx-chat-thread-text">{title}</span>
        <ChevronDown size={14} aria-hidden style={{ flex: 'none', color: 'var(--sk-ink3)' }} />
      </button>
      {open && at ? <ContextMenu x={at.left} y={at.bottom + 4} items={items} onClose={() => setOpen(false)} /> : null}
      {deleting && now ? (
        <ConfirmDialog
          danger
          title={'删除这个对话？'}
          message={`它的 ${now.turns} 问会一起删除，不能恢复。画布上的卡片不受影响。`}
          confirmLabel={'删除'}
          onConfirm={() => {
            setDeleting(false);
            deleteThread(now.id);
          }}
          onCancel={() => setDeleting(false)}
        />
      ) : null}
    </>
  );
}

function Question({ text, sectionId, snapshot, attachments }: { text: string; sectionId: string | null; snapshot: WorkspaceSnapshot; attachments?: ChatAttachment[] }) {
  return (
    <div className="mx-ask-asked">
      {attachments?.length ? <SentFiles attachments={attachments} workspaceId={snapshot.workspace.id} /> : null}
      <p className="mx-ask-question">{text}</p>
      {sectionId ? (
        <span className="mx-ask-scope" title={partOf(snapshot, sectionId)}>
          {partOf(snapshot, sectionId)}
        </span>
      ) : null}
    </div>
  );
}

/** The files sent with a message: pictures small, documents by name; each opens in the browser. */
function SentFiles({ attachments, workspaceId }: { attachments: ChatAttachment[]; workspaceId: string }) {
  return (
    <ul className="mx-chat-files" aria-label={'发送的文件'}>
      {attachments.map((a) => {
        const url = api.chatFileUrl(workspaceId, a.id);
        return (
          <li key={a.id} className="mx-chat-file" title={a.name}>
            <a href={url} target="_blank" rel="noreferrer" className="mx-chat-file-link">
              {a.kind === 'image' ? (
                <img src={url} alt={a.name} />
              ) : (
                <>
                  <FileText size={14} aria-hidden style={{ flex: 'none' }} />
                  <span className="mx-chat-file-name">{a.name}</span>
                </>
              )}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** A small icon button under a reply; its name on hover and for screen readers. `on`: in the primary colour, for one
 * that leads to what it made (到卡片, 已钉到画布). */
function Act({ label, title, icon: Icon, on, disabled, onClick }: { label: string; title?: string; icon: LucideIcon; on?: boolean; disabled?: boolean; onClick(): void }) {
  return (
    <button type="button" className="mx-ask-act sk-pressable" aria-label={label} title={title ?? label} data-on={on || undefined} disabled={disabled} onClick={onClick}>
      <Icon size={16} aria-hidden />
    </button>
  );
}

/** The words of a reply, to copy: its sentences and what the paper does not say; of a change, what the AI said and did. */
const wordsOf = (record: AskRecord): string => (record.edit ? [record.edit.reply, ...record.edit.changes.map(changeLabel)].filter(Boolean).join('\n') : answerContent({ ...record.answer, said: record.answer.said.map((s) => ({ ...s, from: [] })) }, record.scope));

/** Copies a reply; says so for a moment. */
function CopyAct({ record }: { record: AskRecord }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Act
      label={copied ? '已复制' : '复制'}
      icon={copied ? Check : Copy}
      on={copied}
      onClick={() => void navigator.clipboard?.writeText(wordsOf(record)).then(() => setCopied(true), () => undefined)}
    />
  );
}

/** Under a reply: its buttons, then 总结成卡片 (to 到卡片 once it is one) and 复制; the model that wrote it at the end. */
function ReplyFooter({ record, snapshot, children }: { record: AskRecord; snapshot: WorkspaceSnapshot; children?: ReactNode }) {
  const pending = useAskAi((s) => s.pending);
  const model = useChatModelNow();
  const card = summaryOf(snapshot, record.id, pending);
  const by = record.by ? routeText(model?.providers ?? [], record.by) : null;
  return (
    <div className="mx-ask-actions">
      {children}
      {card === 'coming' ? (
        <Act label={'正在总结…'} icon={Loader2} disabled onClick={() => undefined} />
      ) : card ? (
        <Act label={'到卡片'} title={'到画布上用这段回复做成的卡片'} icon={StickyNote} on onClick={() => goTo('box', card)} />
      ) : (
        <Act label={'总结成卡片'} title={'把这段回复总结成一张卡片，放在画布上现在看的这一节里，可以拖到别处'} icon={StickyNote} onClick={() => summarizeRecord(record.id)} />
      )}
      <CopyAct record={record} />
      {by ? <span className="mx-chat-by">{by}</span> : null}
    </div>
  );
}

function Answered({ record, snapshot }: { record: AskRecord; snapshot: WorkspaceSnapshot }) {
  const pinned = pinnedCard(snapshot, record);
  const pin = () => {
    pinRecord(record.id);
    showCanvas();
  };
  return (
    <article className="mx-ask-turn">
      <Question text={record.question} sectionId={record.scope.sectionId} snapshot={snapshot} attachments={record.attachments} />
      <AskAnswerView answer={record.answer} scope={record.scope} onShown={shown} />
      <ReplyFooter record={record} snapshot={snapshot}>
        {pinned ? (
          <Act label={'已钉到画布'} title={'到画布上的这张追问卡片'} icon={Pin} on onClick={() => goTo('box', pinned)} />
        ) : (
          <Act label={'钉到画布'} title={'变成一张追问卡片，放在它讲得最多的那一页旁边'} icon={Pin} onClick={pin} />
        )}
      </ReplyFooter>
    </article>
  );
}

/** What one change did, in a line. */
export function changeLabel(c: EditChange): string {
  switch (c.op) {
    case 'add_section':
      return `新建小节「${c.title}」`;
    case 'add_card':
      return `新建卡片「${c.title}」`;
    case 'add_note':
      return `新建笔记「${c.title}」`;
    case 'write_card':
      return `改写卡片「${c.title}」`;
    case 'write_note':
      return `改写笔记「${c.title}」`;
    case 'rename':
      return `「${c.was ?? ''}」改名为「${c.title}」`;
    case 'move':
      return `「${c.title}」移到「${c.to ?? ''}」里`;
    case 'delete':
      return `删除「${c.title}」`;
    case 'link':
      return `连线：「${c.title}」→「${c.to ?? ''}」（${c.kind ? LINK_STYLES[c.kind].label : ''}）`;
    case 'unlink':
      return `去掉「${c.title}」和「${c.to ?? ''}」之间的线`;
    case 'merge':
      return `${c.count ?? 2} 张卡片合并为「${c.title}」`;
  }
}

const WHY: Record<Refusal['why'], string> = {
  format: 'AI 写的格式不对',
  unknown: '画布上没有它要改的那一项',
  fixed: '论证的五个阶段不能移动或删除，旁边也不能放别的',
  limit: `一次最多改 ${EDIT_LIMIT} 处`,
  nothing: '改了也没有变化',
};

/** Why something asked for was not done. */
const refusalLabel = (r: Refusal): string => `第 ${r.index + 1} 项没有做：${WHY[r.why]}`;

/** The mark of a kind of change. */
const CHANGE_ICONS: Record<EditChange['op'], LucideIcon> = {
  add_section: FolderPlus,
  add_card: Plus,
  add_note: Plus,
  write_card: PenLine,
  write_note: PenLine,
  rename: TextCursorInput,
  move: MoveRight,
  delete: Trash2,
  link: Link,
  unlink: Unlink,
  merge: Combine,
};

function Edited({ record, snapshot }: { record: AskRecord; snapshot: WorkspaceSnapshot }) {
  const edit = record.edit!;
  const undoable = canUndoEdit(snapshot, record);
  const isThere = (c: EditChange) =>
    c.target === 'section' ? snapshot.treeNodes.some((n) => n.id === c.id) : c.target !== 'none' && snapshot.boxes.some((b) => b.id === c.id);
  return (
    <article className="mx-ask-turn">
      <Question text={record.question} sectionId={null} snapshot={snapshot} attachments={record.attachments} />
      {edit.reply ? <p className="mx-chat-reply">{edit.reply}</p> : null}
      {edit.changes.length ? (
        <div className="mx-chat-edit">
          <div className="mx-chat-edit-head">
            <span>{`改了 ${edit.changes.length} 处`}</span>
            {edit.undone ? (
              <span className="mx-chat-done">{'已撤销'}</span>
            ) : undoable ? (
              <button type="button" className="mx-text-button" title={withKeys('把这些改动一起撤回（⌘Z 也可以）')} onClick={() => undoEdit(record.id)}>
                {'撤销'}
              </button>
            ) : null}
          </div>
          <ul className="mx-chat-changes" aria-label={'改了什么'} data-undone={edit.undone || undefined}>
            {edit.changes.map((c, i) => {
              const Icon = CHANGE_ICONS[c.op];
              const label = changeLabel(c);
              const inner = (
                <>
                  <Icon size={14} aria-hidden />
                  <span className="mx-chat-change-text">{label}</span>
                </>
              );
              return (
                <li key={i}>
                  {isThere(c) && !edit.undone ? (
                    <button type="button" className="mx-chat-change" aria-label={label} title={`${label}\n${'在画布上选中它'}`} onClick={() => goTo(c.target, c.id)}>
                      {inner}
                    </button>
                  ) : (
                    <span className="mx-chat-change" title={label}>
                      {inner}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {edit.refused.length ? (
        <ul className="mx-chat-refused">
          {edit.refused.map((r) => (
            <li key={r.index}>{refusalLabel(r)}</li>
          ))}
        </ul>
      ) : null}
      <ReplyFooter record={record} snapshot={snapshot} />
    </article>
  );
}

/** The steps of a message on its way: where it is a question, telling it apart, finding its pages, writing the
 * answer; where it is a change, telling it apart, planning it, doing it; where it makes cards of replies, summing them up
 * and putting the cards on the canvas. The step under way when it stopped is marked as where it stopped. */
function stepsOf(p: AskPending): Step[] {
  const decided = p.phase !== 'starting';
  const editing = p.phase === 'editing';
  const named = (id: string, label: string, done: boolean, running: boolean): Step => ({ id, label, state: done ? 'done' : running ? 'running' : 'waiting' });
  const steps: Step[] = p.summary
    ? [named('sum', '总结回复', false, true), named('place', '放到画布上', false, false)]
    : editing
      ? [named('kind', '判断要做什么', true, false), named('plan', '想怎么改画布', false, true), named('apply', '改画布', false, false)]
      : [
          ...(p.chat ? [named('kind', '判断要做什么', decided, !decided)] : []),
          named('pages', '找相关的页', p.phase === 'answering', p.phase === 'asking' || p.phase === 'picking' || (!p.chat && !decided)),
          named('answer', '写回答', false, p.phase === 'answering'),
        ];
  // until it is told apart, what comes after is not known: only the first step
  if (p.chat && !p.summary && !decided) steps.splice(1);
  if (!p.error) return steps;
  const at = steps.findIndex((s) => s.state === 'running');
  return steps.map((s, i) => (i === Math.max(0, at) ? { ...s, state: 'error' } : s));
}

function Coming({ pending: p, snapshot }: { pending: AskPending; snapshot: WorkspaceSnapshot }) {
  const { said, outside } = readAnswer(p.text, p.excerpts.length, !p.error);
  return (
    <article className="mx-ask-turn" aria-busy={!p.error}>
      <Question text={p.question} sectionId={p.chat ? null : p.scope.sectionId} snapshot={snapshot} attachments={p.attachments} />
      <StepList label="进度" steps={stepsOf(p)} />
      {said.length || outside.length ? <AskAnswerView answer={{ excerpts: p.excerpts, said, outside }} scope={p.scope} onShown={shown} /> : null}
      {p.error ? (
        <Notice
          tone="error"
          action={
            <span style={{ display: 'inline-flex', gap: 4 }}>
              <PlainButton onClick={() => askAgain(p.id)}>重试</PlainButton>
              <PlainButton onClick={() => forget(p.id)}>关闭</PlainButton>
            </span>
          }
        >
          {p.error}
        </Notice>
      ) : null}
    </article>
  );
}
