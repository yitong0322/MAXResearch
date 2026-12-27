// MaxResearch for Mac and Windows: the desktop shell (Electron main process).
//
// One window that shows the web UI. The local server (src/server) runs as a child process of the app: it starts
// with the app, serves the UI and the API on 127.0.0.1, and stops with the app. Everything the user makes is kept
// in ~/Library/Application Support/MaxResearch, on Windows in %APPDATA%\MaxResearch (maxresearch.db, sources/, model-config.json).
//
// Built by scripts/build-desktop.mjs into build/desktop-app/main.cjs, next to server.mjs, web/ and assets/.
import { app, BrowserWindow, clipboard, dialog, Menu, nativeTheme, screen, session, shell } from 'electron';
import type { MenuItemConstructorOptions, WebContents } from 'electron';
import { fork, type ChildProcess } from 'node:child_process';
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BACKUP_DIR_ENV, BACKUP_FOLDER, DATABASE_FILE } from '../src/server/backup/place';
import { APP_NAME } from '../src/shared/backupFolder';
import { copyOldDataFolder, OLD_APP_NAME, oldAppRunning } from '../src/server/storage/oldFolder';
import { decideNavigation, decideNewWindow } from './navigation';
import { resolveShellEnv } from './shellEnv';
import { MIN_WINDOW, restoreWindowState } from './windowState';

/** Preferred port of the app's server; any free port when it is taken (see desktop/server.ts). */
const DESKTOP_PORT = 43030;
const SERVER_START_TIMEOUT_MS = 30_000;
/** How long closing the window waits for the page to save its last edit. */
const FLUSH_TIMEOUT_MS = 4_000;
const WINDOWS = process.platform === 'win32';
const LOG_ROTATE_BYTES = 2 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Folders (must be settled before the app is ready)
// ---------------------------------------------------------------------------

// --user-data-dir=<folder> runs the app on another data folder (tests, a second copy of the app).
const dataDirOverride = app.commandLine.getSwitchValue('user-data-dir');
if (dataDirOverride) {
  app.setPath('userData', resolve(dataDirOverride));
  app.setAppLogsPath(join(resolve(dataDirOverride), 'logs'));
} else {
  // The name one sees is MAXResearch. The folders keep the spelling they have: where a disk tells capital letters
  // apart, a folder by the new spelling would be another, empty one.
  app.setPath('userData', join(app.getPath('appData'), APP_NAME));
  // Windows has no folder for logs: they go in the data folder.
  app.setAppLogsPath(WINDOWS ? join(app.getPath('appData'), APP_NAME, 'logs') : join(app.getPath('home'), 'Library', 'Logs', APP_NAME));
}
/** The user's data: ~/Library/Application Support/MaxResearch. */
const userData = app.getPath('userData');

// The app was called MaxPaper. The first time MaxResearch opens it copies the MaxPaper folder and leaves that one as
// it was (src/server/storage/oldFolder.ts). --old-data-dir=<folder> names another old folder (trials on a copy); a
// copy of the app on --user-data-dir takes over nothing otherwise.
const oldDataDir = app.commandLine.getSwitchValue('old-data-dir') || (dataDirOverride ? '' : join(app.getPath('appData'), OLD_APP_NAME));
/** MaxPaper is open while there is something to copy from it: MaxResearch asks to quit it first and does not start. */
const oldAppOpen = oldDataDir !== '' && !existsSync(join(userData, DATABASE_FILE)) && oldAppRunning(oldDataDir);
let copyError: unknown = null;
let copiedFromOld = false;
if (oldDataDir !== '' && !oldAppOpen) {
  try {
    copiedFromOld = copyOldDataFolder(oldDataDir, userData);
  } catch (err) {
    copyError = err; // shown once the app is ready: starting empty would look like the papers were lost
  }
}
mkdirSync(userData, { recursive: true });
// Chromium's own files (cache, cookies of the sign-in page…) go in a subfolder, apart from the user's data.
app.setPath('sessionData', join(userData, 'browser'));

const appDir = app.getAppPath();
const logDir = app.getPath('logs');
mkdirSync(logDir, { recursive: true });
const mainLog = join(logDir, 'main.log');
const serverLog = join(logDir, 'server.log');
const windowStateFile = join(userData, 'window-state.json');

function rotate(file: string) {
  try {
    if (statSync(file).size > LOG_ROTATE_BYTES) renameSync(file, `${file}.old`);
  } catch {
    /* no log yet */
  }
}

function log(message: string) {
  try {
    appendFileSync(mainLog, `${new Date().toISOString()} ${message}\n`);
  } catch {
    /* logging must never stop the app */
  }
}

const errorText = (err: unknown) => (err instanceof Error ? (err.stack ?? err.message) : String(err));

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let mainWindow: BrowserWindow | null = null;
let server: { child: ChildProcess; port: number } | null = null;
/** Set as soon as the server process is started, before it has reported its port. */
let serverChild: ChildProcess | null = null;
/** http://127.0.0.1:<port> once the server is up. */
let appOrigin = '';
let quitting = false;

const isAppPage = (url: string) => appOrigin !== '' && (url === appOrigin || url.startsWith(`${appOrigin}/`));

// ---------------------------------------------------------------------------
// The server process
// ---------------------------------------------------------------------------

function startServerProcess(env: NodeJS.ProcessEnv): Promise<{ child: ChildProcess; port: number }> {
  return new Promise((resolveStart, rejectStart) => {
    // fork() in Electron runs the script with Electron as plain Node (ELECTRON_RUN_AS_NODE).
    const child = fork(join(appDir, 'server.mjs'), [], {
      env: {
        ...env,
        ELECTRON_RUN_AS_NODE: '1',
        NODE_ENV: 'production',
        MAXRESEARCH_DATA_DIR: userData,
        MAXRESEARCH_WEB_DIR: join(appDir, 'web'),
        MAXRESEARCH_ASSETS_DIR: join(appDir, 'assets'),
        MAXRESEARCH_PORT: String(DESKTOP_PORT),
        // a copy of the app on another data folder backs up beside it, never into the iCloud Drive of the real one
        ...(dataDirOverride && !env[BACKUP_DIR_ENV] ? { [BACKUP_DIR_ENV]: join(userData, BACKUP_FOLDER) } : {}),
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    serverChild = child;
    log(`server process started with ${child.spawnfile}`);
    const out = createWriteStream(serverLog, { flags: 'a' });
    child.stdout?.pipe(out, { end: false });
    child.stderr?.pipe(out, { end: false });

    let started = false;
    const timer = setTimeout(() => {
      if (started) return;
      child.kill('SIGKILL');
      rejectStart(new Error(`本机服务在 ${SERVER_START_TIMEOUT_MS / 1000} 秒内没有启动`));
    }, SERVER_START_TIMEOUT_MS);

    child.on('message', (message: unknown) => {
      const m = message as { type?: string; port?: number } | null;
      if (m?.type === 'ready' && typeof m.port === 'number' && !started) {
        started = true;
        clearTimeout(timer);
        log(`server ready on port ${m.port} (pid ${child.pid})`);
        resolveStart({ child, port: m.port });
      }
    });
    child.on('error', (err) => {
      log(`server process error: ${errorText(err)}`);
      if (!started) {
        clearTimeout(timer);
        rejectStart(err);
      }
    });
    child.on('exit', (code, signal) => {
      log(`server exited (code ${code}, signal ${signal})`);
      clearTimeout(timer);
      if (!started) rejectStart(new Error(`本机服务没有启动（退出码 ${code ?? signal}）`));
      else if (!quitting) void serverStopped();
    });
  });
}

async function serverStopped() {
  const { response } = await dialog.showMessageBox({
    type: 'error',
    message: 'MAXResearch 的本机服务意外停止',
    detail: `画布暂时无法保存，也无法调用模型。重新启动后，已保存的内容都还在。\n\n日志：${serverLog}`,
    buttons: ['重新启动 MAXResearch', '退出'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) app.relaunch();
  app.exit(response === 0 ? 0 : 1);
}

// ---------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------

function readSavedWindowState(): unknown {
  try {
    return JSON.parse(readFileSync(windowStateFile, 'utf8'));
  } catch {
    return null;
  }
}

function saveWindowState(win: BrowserWindow) {
  try {
    writeFileSync(windowStateFile, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch (err) {
    log(`could not save the window state: ${errorText(err)}`);
  }
}

const pageBackground = () => (nativeTheme.shouldUseDarkColors ? '#111316' : '#F8F9FB');

/** Shown in the window until the server answers. */
function splashUrl(): string {
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>MAXResearch</title><style>
html,body{height:100%;margin:0}
body{display:flex;align-items:center;justify-content:center;background:#F8F9FB;color:#787774;
font:15px -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;-webkit-user-select:none;cursor:default}
@media (prefers-color-scheme:dark){body{background:#111316;color:#9B9A97}}
</style></head><body>MAXResearch 正在启动…</body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** Asks the page to save its last edit and waits for it, at most FLUSH_TIMEOUT_MS. */
function flushPage(win: BrowserWindow): Promise<unknown> {
  const contents = win.webContents;
  if (contents.isDestroyed() || contents.isCrashed() || !isAppPage(contents.getURL())) return Promise.resolve();
  return Promise.race([
    contents
      .executeJavaScript('window.__maxresearchFlush ? window.__maxresearchFlush().then(() => true) : false', true)
      .catch((err) => log(`flush failed: ${errorText(err)}`)),
    new Promise((done) => setTimeout(done, FLUSH_TIMEOUT_MS)),
  ]);
}

function createWindow(): BrowserWindow {
  const primary = screen.getPrimaryDisplay();
  const workAreas = [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d) => d.workArea);
  const state = restoreWindowState(readSavedWindowState(), workAreas);

  const win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    title: 'MAXResearch',
    show: false,
    backgroundColor: pageBackground(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Notes are Markdown with LaTeX: the system spell checker would underline most of it.
      spellcheck: false,
    },
  });
  if (state.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());

  // Closing: hide at once, let the page save, then really close.
  let closing = false;
  win.on('close', (event) => {
    if (closing) return;
    closing = true;
    event.preventDefault();
    saveWindowState(win);
    win.hide();
    void flushPage(win).finally(() => {
      if (!win.isDestroyed()) win.destroy();
    });
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    log(`page process gone: ${details.reason}`);
    if (quitting || closing || details.reason === 'clean-exit') return;
    void dialog
      .showMessageBox(win, {
        type: 'error',
        message: '页面意外停止了',
        detail: '已保存的内容都还在。',
        buttons: ['重新载入', '退出'],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => (response === 0 ? win.reload() : app.quit()));
  });
  win.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (isMainFrame) log(`page failed to load ${url}: ${code} ${description}`);
  });

  win.loadURL(splashUrl()).catch(() => {}); // replaced by the app's page as soon as the server is up
  return win;
}

function focusMainWindow() {
  const win = mainWindow;
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// ---------------------------------------------------------------------------
// Rules for every page the app hosts
// ---------------------------------------------------------------------------

function guardContents(contents: WebContents) {
  contents.setWindowOpenHandler(({ url }) => {
    const decision = decideNewWindow(url, contents.getURL(), appOrigin);
    if (decision === 'allow') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1000,
          height: 800,
          backgroundColor: '#FFFFFF',
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
        },
      };
    }
    if (decision === 'external') void shell.openExternal(url);
    return { action: 'deny' };
  });

  contents.on('will-navigate', (event) => {
    if (!event.isMainFrame) return; // embedded players and sandboxed demos navigate inside their own frame
    const decision = decideNavigation(event.url, contents.getURL(), appOrigin);
    if (decision === 'allow') return;
    event.preventDefault();
    if (decision === 'external') void shell.openExternal(event.url);
  });

  contents.on('will-attach-webview', (event) => event.preventDefault());

  // Electron has no context menu of its own: give text fields and selections the usual one.
  contents.on('context-menu', (_event, params) => {
    const items: MenuItemConstructorOptions[] = [];
    if (/^https?:/.test(params.linkURL)) {
      items.push(
        { label: '在浏览器中打开链接', click: () => void shell.openExternal(params.linkURL) },
        { label: '拷贝链接', click: () => clipboard.writeText(params.linkURL) },
      );
    }
    if (params.isEditable) {
      if (items.length) items.push({ type: 'separator' });
      items.push(
        { label: '剪切', role: 'cut', enabled: params.editFlags.canCut },
        { label: '拷贝', role: 'copy', enabled: params.editFlags.canCopy },
        { label: '粘贴', role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { label: '全选', role: 'selectAll', enabled: params.editFlags.canSelectAll },
      );
    } else if (params.selectionText.trim()) {
      if (items.length) items.push({ type: 'separator' });
      items.push({ label: '拷贝', role: 'copy' });
    }
    if (!items.length) return;
    Menu.buildFromTemplate(items).popup({ window: BrowserWindow.fromWebContents(contents) ?? undefined });
  });
}

function guardSession() {
  const ses = session.defaultSession;
  // Electron grants every permission a page asks for unless told otherwise.
  // The app's own pages may use the clipboard; any page may go full screen (video); nothing else.
  const allowed = (permission: string, origin: string) =>
    permission === 'fullscreen' ||
    (origin === appOrigin && (permission === 'clipboard-read' || permission === 'clipboard-sanitized-write'));
  const originOf = (url: string) => {
    try {
      return new URL(url).origin;
    } catch {
      return '';
    }
  };
  ses.setPermissionRequestHandler((contents, permission, callback) => {
    callback(allowed(permission, originOf(contents.getURL())));
  });
  ses.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    allowed(permission, originOf(requestingOrigin)),
  );
  // Exports: ask where to save, starting in Downloads.
  ses.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({ defaultPath: join(app.getPath('downloads'), item.getFilename()) });
  });
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

/**
 * Undo / redo from the menu. The page decides first: on the canvas its own ⌘Z handler undoes the last canvas
 * change; in a text field it leaves the key alone and the field's own undo runs.
 * (When the keys are pressed on the canvas the page handles them itself and the menu item is never reached.)
 */
function undoOrRedo(kind: 'undo' | 'redo') {
  const contents = (BrowserWindow.getFocusedWindow() ?? mainWindow)?.webContents;
  if (!contents || contents.isDestroyed()) return;
  const fallback = () => (kind === 'undo' ? contents.undo() : contents.redo());
  if (!isAppPage(contents.getURL())) return fallback();
  const script = `(() => {
    const target = document.activeElement || document.body;
    const event = new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', metaKey: true, shiftKey: ${kind === 'redo'}, bubbles: true, cancelable: true });
    return !target.dispatchEvent(event);
  })()`;
  contents
    .executeJavaScript(script, true)
    .then((handledByPage) => {
      if (!handledByPage) fallback();
    })
    .catch(fallback);
}

/** Settings from the app menu (⌘,): the page opens them on that key, so the menu passes it on. (The menu item
 * takes the key first, so without this ⌘, would never reach the page.) */
function openSettings() {
  const contents = (BrowserWindow.getFocusedWindow() ?? mainWindow)?.webContents;
  if (!contents || contents.isDestroyed() || !isAppPage(contents.getURL())) return;
  const script = `window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', metaKey: true, bubbles: true, cancelable: true }))`;
  void contents.executeJavaScript(script, true).catch(() => undefined);
}

function buildMenu() {
  const openFolder = (folder: string) => () => void shell.openPath(folder);
  const about: MenuItemConstructorOptions = { label: `关于 ${app.name}`, role: 'about' };
  const settings: MenuItemConstructorOptions = { label: '设置…', accelerator: 'CmdOrCtrl+,', click: openSettings };
  const quit: MenuItemConstructorOptions = { label: `退出 ${app.name}`, role: 'quit' };
  const separator: MenuItemConstructorOptions = { type: 'separator' };
  // Windows has no menu of the app itself: its settings and its way out are under 文件, and 关于 is under 帮助.
  const appMenu: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        about,
        separator,
        settings,
        separator,
        { label: '服务', role: 'services' },
        separator,
        { label: `隐藏 ${app.name}`, role: 'hide' },
        { label: '隐藏其他', role: 'hideOthers' },
        { label: '全部显示', role: 'unhide' },
        separator,
        quit,
      ],
    },
  ];
  const template: MenuItemConstructorOptions[] = [
    ...(WINDOWS ? [] : appMenu),
    {
      label: '文件',
      submenu: WINDOWS ? [settings, separator, quit] : [{ label: '关闭窗口', role: 'close' }],
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', accelerator: 'CmdOrCtrl+Z', click: () => undoOrRedo('undo') },
        { label: '重做', accelerator: 'Shift+CmdOrCtrl+Z', click: () => undoOrRedo('redo') },
        { type: 'separator' },
        { label: '剪切', role: 'cut' },
        { label: '拷贝', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '粘贴并匹配样式', role: 'pasteAndMatchStyle' },
        { label: '删除', role: 'delete' },
        { label: '全选', role: 'selectAll' },
      ],
    },
    {
      label: '显示',
      submenu: [
        {
          label: '回到 MAXResearch',
          accelerator: 'Shift+CmdOrCtrl+H',
          click: () => {
            if (mainWindow && appOrigin) void mainWindow.loadURL(`${appOrigin}/`);
          },
        },
        { label: '重新载入', role: 'reload' },
        { type: 'separator' },
        { label: '实际大小', role: 'resetZoom' },
        { label: '放大', role: 'zoomIn' },
        { label: '缩小', role: 'zoomOut' },
        { type: 'separator' },
        { label: '进入全屏幕', role: 'togglefullscreen' },
        { type: 'separator' },
        { label: '开发者工具', role: 'toggleDevTools' },
      ],
    },
    {
      label: '窗口',
      role: 'window',
      submenu: [
        { label: '最小化', role: 'minimize' },
        ...(WINDOWS
          ? [{ label: '关闭窗口', role: 'close' } as const]
          : [{ label: '缩放', role: 'zoom' } as const, separator, { label: '前置全部窗口', role: 'front' } as const]),
      ],
    },
    {
      label: '帮助',
      role: 'help',
      submenu: [
        { id: 'open-data', label: '打开数据文件夹', click: openFolder(userData) },
        { id: 'open-logs', label: '打开日志文件夹', click: openFolder(logDir) },
        ...(WINDOWS ? [separator, about] : []),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------------
// Start and stop
// ---------------------------------------------------------------------------

function fatal(err: unknown) {
  log(`fatal: ${errorText(err)}`);
  dialog.showErrorBox('MAXResearch 无法启动', `${err instanceof Error ? err.message : String(err)}\n\n日志：${logDir}`);
  app.exit(1);
}

async function start() {
  rotate(mainLog);
  rotate(serverLog);
  log(`MaxResearch ${app.getVersion()} starting (Electron ${process.versions.electron}); data in ${userData}`);
  if (oldAppOpen) {
    dialog.showMessageBoxSync({
      type: 'info',
      message: '请先退出 MaxPaper',
      detail: 'MAXResearch 第一次打开时会复制一份 MaxPaper 的文档，MaxPaper 开着时复制不完整。退出 MaxPaper 后再打开 MAXResearch。',
      buttons: ['好'],
    });
    app.exit(0);
    return;
  }
  if (copyError) throw new Error(`没能复制 MaxPaper 的文档（${copyError instanceof Error ? copyError.message : String(copyError)}）。MaxPaper 的文档原样留在 ${oldDataDir}。`);
  if (copiedFromOld) log(`copied the MaxPaper data from ${oldDataDir}`);
  app.setAboutPanelOptions({ applicationName: app.name, applicationVersion: app.getVersion() });
  buildMenu();
  guardSession();

  const win = createWindow(); // shows the "starting" page at once
  mainWindow = win;

  const env = await resolveShellEnv({ env: process.env, home: app.getPath('home') });
  server = await startServerProcess(env);
  appOrigin = `http://127.0.0.1:${server.port}`;
  if (!win.isDestroyed()) await win.loadURL(`${appOrigin}/`);
}

process.on('uncaughtException', (err) => {
  log(`uncaught exception: ${errorText(err)}`);
});

if (WINDOWS) app.setAppUserModelId('com.maxresearch.desktop'); // as in the installer: one icon on the taskbar

if (!app.requestSingleInstanceLock()) {
  app.quit(); // MaxResearch is already open: the running copy comes to the front (second-instance below)
} else {
  app.on('second-instance', focusMainWindow);
  app.on('web-contents-created', (_event, contents) => guardContents(contents));
  // One window: closing it quits the app, and the server with it.
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    quitting = true;
    // The server closes the database and exits (desktop/server.ts). Windows has no SIGTERM, kill() would end it at once:
    // there it stops by itself when the line to the app is closed.
    if (WINDOWS) {
      if (serverChild?.connected) serverChild.disconnect();
    } else serverChild?.kill('SIGTERM');
  });
  app.whenReady().then(start).catch(fatal);
}
