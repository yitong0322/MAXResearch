// Local server entry (route A). `npm run dev:server` / `npm start`.
// MAXRESEARCH_DATA_DIR: data folder (default ./data). MAXRESEARCH_PORT: port (default 3030).
// MAXRESEARCH_WEB_DIR: a built web UI to serve at / (e.g. dist/web after `npm run build`), so no vite is needed.
// Daily backups go to <data>/MaxResearch-备份 (MAXRESEARCH_BACKUP_DIR, MAXRESEARCH_ICLOUD_DIR: src/server/backup/place.ts);
// never to the real iCloud Drive, which only the desktop app uses.
import { API_PORT } from '../shared/api';
import { startServer } from './start';

startServer({
  dataDir: process.env.MAXRESEARCH_DATA_DIR ?? 'data',
  port: Number(process.env.MAXRESEARCH_PORT ?? API_PORT),
  webDir: process.env.MAXRESEARCH_WEB_DIR || undefined,
  logger: true,
  safety: { icloud: false },
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
