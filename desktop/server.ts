// The desktop app's server process.
// desktop/main.ts starts it with fork() (Electron running as plain Node), waits for the `ready` message with the
// port, and loads http://127.0.0.1:<port>/ in the app window. The process stops when the app quits or goes away.
import { startServer, type RunningServer } from '../src/server/start';

// Programs this process starts (claude, codex, Chrome for PDF export) must not inherit Electron's switch.
delete process.env.ELECTRON_RUN_AS_NODE;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

// One failed background task must not take the whole backend down; it goes to the log instead.
process.on('unhandledRejection', (reason) => {
  console.error(new Date().toISOString(), 'unhandledRejection', reason);
});

let server: RunningServer | null = null;
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  if (!server) process.exit(0);
  // An open stream (a model answer in progress) would keep close() waiting: leave after 3 s regardless.
  setTimeout(() => process.exit(0), 3000).unref();
  server
    .close()
    .catch((err) => console.error(new Date().toISOString(), 'close failed', err))
    .finally(() => process.exit(0));
}

// Registered before the server starts: the app may go away while this process is still starting.
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('disconnect', stop); // the app process is gone

server = await startServer({
  dataDir: required('MAXRESEARCH_DATA_DIR'),
  // A fixed port keeps the page's address the same from launch to launch; any free port when it is taken.
  port: Number(process.env.MAXRESEARCH_PORT ?? 0),
  fallbackToFreePort: true,
  webDir: required('MAXRESEARCH_WEB_DIR'),
  sameOriginOnly: true,
  logger: { level: 'warn' },
  // daily backups, to iCloud Drive when it is there (MAXRESEARCH_BACKUP_DIR set by desktop/main.ts for --user-data-dir)
  safety: { icloud: process.platform === 'darwin' },
});

if (process.send && !process.connected) {
  // started by the app, and the app is already gone
  await server.close();
  process.exit(0);
}
process.send?.({ type: 'ready', port: server.port });
