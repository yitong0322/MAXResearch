// MaxResearch workbench shell: on the left the
// document sidebar and beside it the argument tree of the open paper, on the right the chat with the AI (问 AI), which
// also changes the canvas; each is shown or hidden on its own, and a window too small for all of them leaves out the least
// important (utils/chromeLayout), the button of every one that is not there on the top row. Between them the canvas area
// — one paper per document, in one of three views — with, floating over it, one row on top (which page one is on, the
// button of the argument tree while it is not there, then the tools for the open document: import / link / filter / ⌘K
// search / dictionary / graph / export, and last the button of the chat) and one at the bottom (the read-next list, the
// three views with how much text they show, and 双语对照), and the dictionary, local graph or PDF drawer on its right edge. Model settings is for the whole app, so it is not among the tools: it is a
// gear at the foot of the documents sidebar (on the top row after 展开侧栏 while the sidebar is hidden), and ⌘, opens it
// from anywhere.
// When the backend is unreachable it shows an unsaved local canvas so the UI still renders.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { BookMarked, BotMessageSquare, Download, ListTree, Network, PanelLeftOpen, Search, Settings } from 'lucide-react';
import { createWorkspace, emptySnapshot } from '../shared/factories';
import { documentIds } from '../shared/library';
import { showArgument } from './store/argumentSidebar';
import { openAsk } from './store/askAi';
import { createAndOpenDocument, startSession } from './store/documents';
import { useLibraryStore } from './store/libraryStore';
import { SIDEBAR_IDS, useSidebarPrefs, type SidebarId } from './store/sidebarPrefs';
import { useSidebarUi } from './store/sidebarUi';
import { useWorkspaceStore } from './store/workspaceStore';
import { PaperCanvas } from './components/paper/PaperCanvas';
import { PAPER_OPENED_EVENT } from './components/shared/citations';
import { useElementHeight } from './utils/canvasAreaLayout';
import { CONTROL_HEIGHT, NOTICE_WIDTH, OVERLAY_GAP as EDGE, PANEL_GAP } from './utils/chromeLayout';
import { useCanvasChrome, useCanvasChromeValue } from './utils/useCanvasChrome';
import { useCanvasShortcuts } from './utils/shortcuts';
import { withKeys } from './utils/platform';
import { ArgumentTreeSidebar } from './components/panels/ArgumentTreeSidebar';
import { LibrarySidebar } from './components/panels/LibrarySidebar';
import { TopNavOverlay } from './components/panels/TopNavOverlay';
import { FilterPopover } from './components/panels/FilterPopover';
import { LinkingButton } from './components/panels/LinkingButton';
import { LinksFound } from './components/panels/LinksFound';
import { ChatSidebar } from './components/panels/ChatSidebar';
import { GlobalSearchModal } from './components/panels/GlobalSearchModal';
import { ModelSettingsModal, completeOpenRouterAuthIfReturning } from './components/panels/ModelSettingsModal';
import { ExportModal } from './components/panels/ExportModal';
import { IngestProgress, PaperImportButton, ResumeIngestNotice, useWindowPdfDrop } from './components/panels/PaperImport';
import { CanvasBottomBar } from './components/panels/CanvasBottomBar';
import { GlassPillButton, Notice, PrimaryButton, errorText } from './components/panels/controls';
import { useSaveLabel } from './components/panels/saveStatus';
import { ingestOpenedPaper } from './components/panels/workbench';
import { InfoTipLayer, PdfDrawer } from './components/panels/slots';
import { saveAll } from './desktopBridge';
import { PaperDictionaryDrawer } from './components/dictionary/PaperDictionaryDrawer';
import { GlobalDictionaryView } from './components/dictionary/GlobalDictionaryView';
import { GraphView } from './components/graph/GraphView';
import './components/panels/panels.css';

export function App() {
  const openId = useWorkspaceStore((s) => s.snapshot?.workspace.id ?? null);
  const view = useWorkspaceStore((s) => s.snapshot?.workspace.view);
  const openTitle = useWorkspaceStore((s) => s.snapshot?.workspace.title ?? null);
  const loaded = openId !== null;
  const hasDocuments = useLibraryStore((s) => documentIds(s.nodes).length > 0);
  // as drawn: one that is open but has no room in a small window is not there, and its button is on the top row
  const sidebarOpen = useCanvasChromeValue((c) => c.sidebarWidth > 0);
  const drawer = useWorkspaceStore((s) => s.ui.dictionaryDrawer);
  const graphView = useWorkspaceStore((s) => s.ui.graphView);
  /** True once the first attempt to read the list and open a document has ended, well or badly. */
  const [started, setStarted] = useState(false);
  /** The local canvas shown when the backend could not be reached at start, and what the attempt said. */
  const [draft, setDraft] = useState<{ id: string; cause: string } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  // While the local draft is what is on the canvas, nothing is saved. (重试 in the sidebar replaces it.)
  const offline = draft !== null && openId === draft.id ? draft.cause : null;

  // What floats over the canvas: one row at the top, one at the bottom, and between them the drawers on the right and
  // the notices beside them. Both rows wrap in a window narrower than supported; what is between follows their real
  // heights.
  const [topRef, topHeight] = useElementHeight<HTMLDivElement>();
  const [bottomRef, bottomHeight] = useElementHeight<HTMLDivElement>();
  // as measured: a row may be lower than a glass button (44 for the view bar alone); CONTROL_HEIGHT until then
  const drawerTop = EDGE + (topHeight || CONTROL_HEIGHT) + PANEL_GAP;
  const drawerBottom = EDGE + (bottomHeight || CONTROL_HEIGHT) + PANEL_GAP;
  // Nothing here follows the window's width or the sidebars': those change with every pixel of a resize or a drag,
  // and all of the canvas is drawn again with this. What follows them is in the pieces that use it (the sidebars,
  // Notices, ExpandSidebarButton, the bottom row).

  useEffect(() => {
    const onOpened = (e: Event) => {
      const detail = (e as CustomEvent<{ workspaceId: string; sourceId: string }>).detail;
      if (detail?.workspaceId && detail.sourceId) void ingestOpenedPaper(detail.workspaceId, detail.sourceId);
    };
    window.addEventListener(PAPER_OPENED_EVENT, onOpened);
    return () => window.removeEventListener(PAPER_OPENED_EVENT, onOpened);
  }, []);

  useEffect(() => {
    let cancelled = false;
    startSession()
      .catch((e) => {
        if (cancelled) return;
        // The sidebar says what went wrong. Only when not even the list could be read is the backend out of reach:
        // show an unsaved local canvas then, so the UI still works.
        if (useLibraryStore.getState().status !== 'error' || useWorkspaceStore.getState().snapshot) return;
        const local = emptySnapshot(createWorkspace('本地草稿（未保存）'));
        setDraft({ id: local.workspace.id, cause: errorText(e) });
        useWorkspaceStore.getState().loadSnapshot(local);
      })
      .finally(() => {
        if (!cancelled) setStarted(true);
      });
    // Returning from OpenRouter sign-in (?code=…): finish the key exchange and show the result.
    completeOpenRouterAuthIfReturning()
      .then((done) => {
        if (!done || cancelled) return;
        setSettingsNotice({ tone: 'ok', text: 'OpenRouter 已连接。' });
        setSettingsOpen(true);
      })
      .catch((e) => {
        if (cancelled) return;
        setSettingsNotice({ tone: 'error', text: `OpenRouter 连接失败：${errorText(e)}` });
        setSettingsOpen(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // the same element while the same document is open: a sidebar that comes or goes with the window's width does not draw
  // every card again
  const canvas = useMemo(() => <PaperCanvas key={openId} />, [openId]);

  // which sidebar was asked for last, and whether each is asked for: see useHandFocusOver
  const asked = useSidebarPrefs((s) => `${s.recent[0]} ${s.open} ${s.treeSidebarOpen} ${s.chatOpen}`);
  useHandFocusOver(sidebarOpen, 'aside [aria-label="收起侧栏"]', 'main [aria-label^="展开侧栏"]', '', asked, 'documents');
  // the argument tree and the chat as drawn: in a window too narrow for all the sidebars one gives way to its button;
  // with no document open there are none, and no buttons for them
  const tree = useCanvasChromeValue((c) => c.tree);
  const chat = useCanvasChromeValue((c) => c.chat);
  useHandFocusOver(tree === 'shown', 'aside [aria-label="收起论证脉络"]', 'main [aria-label="展开论证脉络"]', `${openId} ${view}`, asked, 'tree');
  useHandFocusOver(chat === 'shown', 'aside [aria-label="收起问 AI"]', 'main [aria-label="展开问 AI"]', `${openId}`, asked, 'chat');

  useEffect(() => {
    const onHide = () => void saveAll();
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, []);

  const modalOpen = searchOpen || settingsOpen || exportOpen || drawer?.scope === 'global' || graphView === 'global';
  const openSearch = useCallback(() => setSearchOpen(true), []);
  useCanvasShortcuts({ enabled: loaded && !modalOpen, onOpenSearch: openSearch });

  const openSettings = useCallback(() => setSettingsOpen(true), []);
  // ⌘, (Ctrl+, where there is no ⌘) opens the settings from anywhere, as in other Mac apps, also from a text field:
  // heard on the way down, before a field that keeps its keys to itself (the name of a document being typed). The
  // browser would open its own settings on that key, so the page keeps it whatever it does with it; it opens nothing
  // over another dialog, what is opened large over the canvas included, nor while the local service that keeps the
  // settings cannot be reached (the gear is switched off then too).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== ',' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      if (!offline && !document.querySelector('[aria-modal="true"]')) openSettings();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [offline, openSettings]);
  // a PDF can be dropped whenever the backend is there to take it, also with no document open: it gets one
  useWindowPdfDrop(started && !offline, setDropError);

  const toggleDictionary = () => {
    const s = useWorkspaceStore.getState();
    if (s.ui.dictionaryDrawer?.scope === 'paper') s.closeDictionaryDrawer();
    else {
      s.setGraphView(null);
      s.openDictionaryDrawer({ scope: 'paper', tab: 'domain_term', entryId: null });
    }
  };
  const toggleGraph = () => {
    const s = useWorkspaceStore.getState();
    if (s.ui.graphView === 'local') s.setGraphView(null);
    else {
      s.closeDictionaryDrawer();
      s.setGraphView('local');
    }
  };

  /** From the empty canvas area: make a document, and let it be named at once when the sidebar is there to do it. */
  const newDocument = () =>
    void createAndOpenDocument(null).then(
      (id) => {
        if (useSidebarPrefs.getState().open) useSidebarUi.getState().setRenamingId(id);
      },
      () => useSidebarPrefs.getState().setOpen(true), // the sidebar is where it says what went wrong
    );

  /** Model settings on the top row, where it is while the documents sidebar (whose foot it is at) is hidden. */
  const settingsButton = (
    <GlassPillButton iconOnly aria-label="设置" title={withKeys('设置（⌘,）')} disabled={!!offline} onClick={openSettings}>
      <Settings size={18} />
    </GlassPillButton>
  );
  const rightDrawer = drawer?.scope === 'paper' ? <PaperDictionaryDrawer /> : graphView ? <GraphView /> : null;

  return (
    <div style={{ position: 'fixed', inset: 0, display: 'flex', overflow: 'hidden', background: 'var(--sk-page)', color: 'var(--sk-ink)' }}>
      {sidebarOpen ? <LibrarySidebar onOpenSettings={openSettings} settingsDisabled={!!offline} /> : null}
      {loaded && tree === 'shown' ? <ArgumentTreeSidebar /> : null}

      <main style={{ position: 'relative', flex: 1, minWidth: 0, overflow: 'hidden' }}>
        <div style={{ position: 'absolute', inset: 0 }}>
          {/* a canvas per document: each one comes up where it was left (the window is read only when it mounts) */}
          {loaded ? canvas : started ? <NoDocument hasDocuments={hasDocuments} sidebarOpen={sidebarOpen} onCreate={newDocument} /> : null}
        </div>

        {/* Stacking: side drawer 12 (45 for the global graph) < PDF drawer 14 < notices 16 < bottom row 20 < top row 21,
            whose popovers (导入论文, 连线, 筛选) are inside it. All of them are in the canvas area, so none lies over a
            sidebar. */}
        <div ref={topRef} style={{ position: 'absolute', top: EDGE, left: EDGE, right: EDGE, zIndex: 21 }}>
          <TopNavOverlay
            leading={
              sidebarOpen && tree !== 'hidden' ? null : (
                // model settings comes along with the button that stands in for the sidebar (the row's width counts
                // it: see TOP_ROW_MIN); then the button of the argument tree while that is not there (TREE_BUTTON)
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {sidebarOpen ? null : (
                    <>
                      <ExpandSidebarButton title={openTitle} />
                      {settingsButton}
                    </>
                  )}
                  {tree === 'hidden' ? (
                    <GlassPillButton iconOnly aria-label="展开论证脉络" title="展开论证脉络" onClick={() => showArgument(true)}>
                      <ListTree size={18} />
                    </GlassPillButton>
                  ) : null}
                </div>
              )
            }
            trailing={
              loaded ? (
                <>
                  <PaperImportButton disabled={!!offline} />
                  <LinkingButton offline={!!offline} />
                  <FilterPopover />
                  <GlassPillButton iconOnly aria-label={withKeys('全局搜索（⌘K）')} title={withKeys('全局搜索（⌘K）')} onClick={openSearch}>
                    <Search size={18} />
                  </GlassPillButton>
                  <GlassPillButton iconOnly aria-label="本篇词典" title="本篇词典" active={drawer?.scope === 'paper'} disabled={!!offline} onClick={toggleDictionary}>
                    <BookMarked size={18} />
                  </GlassPillButton>
                  <GlassPillButton iconOnly aria-label="关系图谱" title="关系图谱" active={!!graphView} disabled={!!offline} onClick={toggleGraph}>
                    <Network size={18} />
                  </GlassPillButton>
                  <GlassPillButton iconOnly aria-label="导出" title="导出网页或 PDF" disabled={!!offline} onClick={() => setExportOpen(true)}>
                    <Download size={18} />
                  </GlassPillButton>
                  {chat !== 'hidden' ? null : (
                    // last: next to where the chat comes back (counted in the top row: see CHAT_BUTTON)
                    <GlassPillButton iconOnly aria-label="展开问 AI" title="展开问 AI" onClick={openAsk}>
                      <BotMessageSquare size={18} />
                    </GlassPillButton>
                  )}
                </>
              ) : started ? (
                // no document open: a paper can still be imported (it gets a document of its own)
                <PaperImportButton />
              ) : null
            }
          />
        </div>

        {/* The notices, at the right end of the room the drawer leaves; also with no document open: a paper on its way
            into a document of its own shows its progress here. Then what 让 AI 找联系 found. */}
        <Notices top={drawerTop}>
          <IngestProgress />
          {loaded ? <LinksFound /> : null}
          {loaded && !offline ? <ResumeIngestNotice /> : null}
          {dropError ? (
            <div style={{ width: NOTICE_WIDTH, maxWidth: '100%', pointerEvents: 'auto' }} onClick={() => setDropError(null)}>
              <Notice tone="error">{dropError}</Notice>
            </div>
          ) : null}
        </Notices>

        {loaded && rightDrawer ? (
          <div style={{ position: 'absolute', top: drawerTop, right: EDGE, bottom: drawerBottom, zIndex: graphView === 'global' ? 45 : 12, display: 'flex' }}>
            {rightDrawer}
          </div>
        ) : null}
        {loaded ? <PdfDrawer top={drawerTop} bottom={drawerBottom} /> : null}

        {loaded ? (
          // also while offline: then the left slot says the canvas is not being saved
          <div ref={bottomRef} style={{ position: 'absolute', left: EDGE, right: EDGE, bottom: EDGE, zIndex: 20, pointerEvents: 'none' }}>
            <CanvasBottomBar offline={offline} />
          </div>
        ) : null}
      </main>

      {loaded && chat === 'shown' ? <ChatSidebar /> : null}

      {loaded ? (
        <>
          <InfoTipLayer />
          <GlobalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
          <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} />
          <GlobalDictionaryView />
        </>
      ) : null}
      <ModelSettingsModal
        open={settingsOpen}
        notice={settingsNotice}
        onClose={() => {
          setSettingsOpen(false);
          setSettingsNotice(null);
        }}
      />
    </div>
  );
}

/**
 * The button that hides a sidebar goes away with it, and so does the one that brings it back. When that leaves the
 * keyboard focus nowhere, hand it to the button that undoes what was just done. Nobody pressed it when something else
 * is looked at now (`beside`). Where one sidebar comes or goes and another goes or comes with it to share the room (a
 * small window), the one that was asked for gets the keyboard: the one hidden or shown by its own button, or brought to
 * the front (`asked`: the sidebar asked for last, then whether each is asked for, as the prefs hold them); the other only
 * once that is not taken.
 */
function useHandFocusOver(shown: boolean, whenShown: string, whenHidden: string, beside: string, asked: string, id: SidebarId) {
  const was = useRef({ shown, beside, asked });
  useEffect(() => {
    const before = was.current;
    was.current = { shown, beside, asked };
    if (before.shown === shown || before.beside !== beside) return;
    const own = (a: string) => a.split(' ')[1 + SIDEBAR_IDS.indexOf(id)];
    const askedFor = own(before.asked) !== own(asked) || (asked.split(' ')[0] === id && before.asked.split(' ')[0] !== id);
    const hand = () => {
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected) return; // something else has it
      document.querySelector<HTMLElement>(shown ? whenShown : whenHidden)?.focus();
    };
    if (askedFor) hand();
    else queueMicrotask(hand);
  }, [shown, whenShown, whenHidden, beside, asked, id]);
}

// ---------------------------------------------------------------------------
// Pieces of the canvas area
// ---------------------------------------------------------------------------

/** The column of notices: from the left of the canvas area to a panel's gap short of the open drawer (never narrower
 * than NOTICE_COLUMN_MIN), the notices at its right end. The pointer goes through between them. */
function Notices({ top, children }: { top: number; children: ReactNode }) {
  const { noticesRight } = useCanvasChrome();
  return (
    <div
      style={{
        position: 'absolute',
        top,
        left: EDGE,
        right: noticesRight,
        zIndex: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        alignItems: 'flex-end',
        pointerEvents: 'none',
      }}
    >
      {children}
    </div>
  );
}

/** Shown where the canvas would be when no document is open. */
function NoDocument({ hasDocuments, sidebarOpen, onCreate }: { hasDocuments: boolean; sidebarOpen: boolean; onCreate: () => void }) {
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 24 }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, textAlign: 'center' }}>
        <p className="sk-text-body" style={{ margin: 0, color: 'var(--sk-ink2)' }}>
          {hasDocuments ? (sidebarOpen ? '在左边选一份文档打开。' : '展开侧栏，选一份文档打开。') : '还没有文档。'}
        </p>
        {hasDocuments ? null : <PrimaryButton onClick={onCreate}>新建文档</PrimaryButton>}
      </div>
    </div>
  );
}

/**
 * Stands in for the sidebar while it is hidden: brings it back, and says which document is open and whether it is
 * saved. The name is what gives way when the top row runs short (useCanvasChrome().titleMax): it is cut, and below
 * the narrowest room for it only the icon is left. The hover hint always has the name in full.
 */
function ExpandSidebarButton({ title }: { title: string | null }) {
  const { titleMax } = useCanvasChrome();
  const saveLabel = useSaveLabel();
  const saveFailed = useWorkspaceStore((s) => s.saveStatus === 'error');
  const show = () => useSidebarPrefs.getState().setOpen(true);
  const label = title === null ? '展开侧栏' : `展开侧栏（当前文档：${title}）`;
  if (title === null || titleMax === null) {
    // 未保存 / 已保存 change with every edit and would move the tools: only a failed save is said here
    return (
      <GlassPillButton iconOnly={!saveFailed} aria-label={label} title={label} onClick={show}>
        <PanelLeftOpen size={18} style={{ flex: 'none' }} />
        {title !== null && saveFailed ? (
          <span className="sk-text-mini" style={{ color: 'var(--sk-danger)' }}>
            {saveLabel}
          </span>
        ) : null}
      </GlassPillButton>
    );
  }
  return (
    <GlassPillButton aria-label={label} title={label} onClick={show} style={{ maxWidth: titleMax }}>
      {/* beside the name: 16, as any icon beside a word */}
      <PanelLeftOpen size={16} style={{ flex: 'none' }} />
      <span className="sk-text-tag" style={{ color: 'var(--sk-ink)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {title}
      </span>
      {saveLabel ? (
        <span className="sk-text-mini" style={{ flex: 'none', color: saveFailed ? 'var(--sk-danger)' : 'var(--sk-ink3)' }}>
          {saveLabel}
        </span>
      ) : null}
    </GlassPillButton>
  );
}
