// Shared lookups: the workspace's parsed paper, reference → PaperMeta, citation contexts.
import type { StorageAdapter } from '../../shared/adapters';
import { emptyPaperMeta } from '../../shared/factories';
import type { PaperMeta, ParsedPaper, ParsedReference, WorkspaceSnapshot } from '../../shared/types';
import { ApiError } from '../http';
import { truncate } from './llm';

export async function requireSnapshot(storage: StorageAdapter, workspaceId: string): Promise<WorkspaceSnapshot> {
  const snapshot = await storage.getWorkspaceSnapshot(workspaceId);
  if (!snapshot) throw new ApiError('NOT_FOUND', `Workspace ${workspaceId} not found`);
  return snapshot;
}

/** The first source of the workspace that has a cached parse (the paper being read), or null. */
export async function findWorkspacePaper(
  storage: StorageAdapter,
  snapshot: WorkspaceSnapshot,
): Promise<{ sourceId: string; parsed: ParsedPaper } | null> {
  for (const src of snapshot.sources) {
    const parsed = await storage.getParsedPaper(src.id);
    if (parsed) return { sourceId: src.id, parsed };
  }
  return null;
}

export const paperTitleOf = (snapshot: WorkspaceSnapshot) => snapshot.workspace.paper?.title || snapshot.workspace.title;

/** What the citing paper's reference list says about a reference (never enriched by a model). */
export function referenceMeta(ref: ParsedReference): PaperMeta {
  return {
    ...emptyPaperMeta(ref.title?.trim() || truncate(ref.rawText.trim(), 200)),
    authors: ref.authors,
    year: ref.year,
    doi: ref.doi,
    arxivId: ref.arxivId,
  };
}

/** Paragraphs of the paper that cite a reference, with the marker kept. */
export function citationContexts(parsed: ParsedPaper, referenceIndex: number, maxChars = 3000): string {
  const idx = new Set(
    parsed.citationMentions.filter((m) => m.referenceIndexes.includes(referenceIndex)).map((m) => m.paragraphIndex),
  );
  let out = '';
  for (const p of parsed.paragraphs) {
    if (!idx.has(p.index)) continue;
    const line = `- ${p.text}\n`;
    if (out.length + line.length > maxChars) break;
    out += line;
  }
  return out.trim();
}

/** All paragraph text of the paper, truncated. */
export function paperFullText(parsed: ParsedPaper, maxChars = 40_000): string {
  return truncate(parsed.paragraphs.map((p) => p.latex ?? p.text).join('\n'), maxChars);
}
