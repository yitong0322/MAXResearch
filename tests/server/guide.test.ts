// The first document of someone new is the guide; everyone who had a document before gets none
//.
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { GUIDE_TEXTS, guideSnapshot } from '../../src/server/library/guide';
import { createStorage } from '../../src/server/storage';
import { apiPaths, type CreateWorkspaceResponse } from '../../src/shared/api';
import { isWritten, writtenOf } from '../../src/shared/cardText';
import { marksOf, outlineOf, cardsOf } from '../../src/shared/outline';
import { SaveSnapshotBodySchema } from '../../src/shared/schemas';
import type { FoldBox } from '../../src/shared/types';
import { InMemoryStorageAdapter } from '../helpers';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const LANGUAGES = ['zh', 'en'] as const;
const ends: Array<() => unknown> = [];
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
});

function serve(storage = new InMemoryStorageAdapter() as Parameters<typeof buildServer>[0]['storage']): FastifyInstance {
  const app = buildServer({ storage });
  ends.push(() => app.close());
  return app;
}
const list = (app: FastifyInstance) => app.inject({ method: 'GET', url: apiPaths.library() });
async function first(app: FastifyInstance, guide?: string): Promise<CreateWorkspaceResponse> {
  const res = await app.inject({ method: 'POST', url: apiPaths.workspaces(), payload: { title: '我的第一篇论文', parentFolderId: null, ...(guide ? { guide } : {}) } });
  expect(res.statusCode).toBe(201);
  return res.json() as CreateWorkspaceResponse;
}

describe('who gets the guide', () => {
  it.each(LANGUAGES)('someone new, in the language of the computer: %s', async (lang) => {
    const app = serve();
    await list(app); // the app reads the list before it asks for a first document
    const { workspace, snapshot } = await first(app, lang);
    expect(workspace.title).toBe(GUIDE_TEXTS[lang].title);
    expect(snapshot.boxes.length).toBeGreaterThan(13);
    expect((await list(app)).json()).toMatchObject({ library: [{ id: workspace.id, title: workspace.title }] });
  });

  it('is stored by the real database as well', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'guide-'));
    const storage = createStorage(dir);
    ends.push(() => rmSync(dir, { recursive: true, force: true }), () => storage.close());
    const app = serve(storage);
    const { workspace } = await first(app, 'zh');
    const stored = (await app.inject({ method: 'GET', url: apiPaths.workspace(workspace.id) })).json() as CreateWorkspaceResponse;
    expect(stored.snapshot.boxes.map((b) => b.type).sort()).toEqual(guideSnapshot('zh').boxes.map((b) => b.type).sort());
    expect(stored.snapshot.workspace.view).toBe('nested');
  });

  it('not someone who has documents', async () => {
    const app = serve();
    await first(app);
    const { workspace, snapshot } = await first(app, 'zh');
    expect(workspace.title).toBe('我的第一篇论文');
    expect(snapshot.boxes).toEqual([]);
  });

  it('nor someone who deleted all of theirs, the guide among them', async () => {
    const app = serve();
    const { workspace } = await first(app, 'zh');
    await app.inject({ method: 'DELETE', url: apiPaths.workspace(workspace.id) });
    await app.inject({ method: 'DELETE', url: apiPaths.trash() });
    expect((await list(app)).json()).toEqual({ library: [] });
    expect((await first(app, 'zh')).snapshot.boxes).toEqual([]);
  });

  it('nor a new document that does not ask for it', async () => {
    expect((await first(serve())).snapshot.boxes).toEqual([]);
  });
});

describe.each(LANGUAGES)('what is in the guide: %s', (lang) => {
  const guide = guideSnapshot(lang);
  const outline = outlineOf(guide);

  it('can be saved like any document', () => {
    expect(SaveSnapshotBodySchema.safeParse(guide).success).toBe(true);
  });

  it('has five chapters by its own names, each with cards, and nothing outside them', () => {
    expect(outline.chapters.map((c) => c.title)).toEqual(GUIDE_TEXTS[lang].chapters.map((c) => c.title));
    expect(outline.chapters.every((c) => c.kids.length > 0)).toBe(true);
    expect(outline.loose).toEqual({ cards: [], extras: [], highlights: [] });
    expect(cardsOf(outline)).toHaveLength(13);
  });

  it('marks the words it says it marks', () => {
    const cards = new Map(guide.boxes.filter((b): b is FoldBox => b.type === 'fold').map((b) => [b.id, b]));
    const quotes = guide.boxes.flatMap((b) => ('quote' in b.payload && b.payload.quote ? [b.payload.quote] : []));
    expect(quotes).toHaveLength(8);
    for (const quote of quotes) {
      if (!isWritten(quote)) throw new Error('not in what a card says');
      const [{ paragraphIndex, start, end }] = quote.ranges;
      expect(writtenOf(cards.get(quote.boxId)!.payload.levels)[paragraphIndex].slice(start, end)).toBe(quote.text);
    }
  });

  it('shows what it tells of: the colours, a line under words, an annotation, a note, a question, a demo, a link', () => {
    const kinds = new Set(cardsOf(outline).flatMap((c) => [...marksOf(c)]));
    for (const kind of ['claim', 'method', 'evidence', 'critique', 'underline', 'annotation', 'note', 'qa', 'interactive'] as const) expect(kinds).toContain(kind);
    expect(guide.edges).toHaveLength(1);
  });
});
