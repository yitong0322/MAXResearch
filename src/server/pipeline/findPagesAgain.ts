// Pages for papers imported before the whole PDF was searched for them: what stands behind a long list of references had
// the page before it. Done when such a paper is opened, from the PDF that is stored; nothing is fetched.
import type { PaperParserAdapter, StorageAdapter } from '../../shared/adapters';
import type { CanvasBox, DictionaryEntry, PaperAnchor, ParsedPaper, WorkspaceSnapshot } from '../../shared/types';

/** Returns the snapshot to send. Anything that goes wrong leaves the paper as it was: pages are never a reason not to open it. */
export async function findPagesAgain(snapshot: WorkspaceSnapshot, storage: StorageAdapter, parser: PaperParserAdapter | undefined): Promise<WorkspaceSnapshot> {
  let now = snapshot;
  for (const { id, storagePath } of snapshot.sources) {
    try {
      const before = storagePath && parser?.findPages ? await storage.getParsedPaper(id) : null;
      const parsed = before && (await parser!.findPages!(storagePath!, before));
      if (!parsed) continue;
      now = await storage.saveWorkspaceSnapshot({ ...now, boxes: now.boxes.map((b) => boxWithPages(b, id, parsed)) });
      await updateDictionary(storage, now.workspace.id, parsed);
      await storage.saveParsedPaper(id, parsed);
    } catch {
      /* the PDF is gone or cannot be read */
    }
  }
  return now;
}

function boxWithPages(box: CanvasBox, sourceId: string, parsed: ParsedPaper): CanvasBox {
  if (box.type === 'fold' && box.payload.sourceId === sourceId) {
    const paragraphs = box.payload.paragraphs.map((p) => ({ ...p, pageNumber: pageOf(p, parsed) }));
    return { ...box, payload: { ...box.payload, paragraphs } };
  }
  if (box.type === 'figure_table' && box.payload.sourceId === sourceId) {
    const figure = parsed.figures.find((f) => f.id === box.payload.figureId);
    return { ...box, payload: { ...box.payload, pageNumber: figure?.pageNumber ?? box.payload.pageNumber } };
  }
  return box;
}

const pageOf = (at: { sourceParagraphIndex: number | null; pageNumber: number | null }, parsed: ParsedPaper) =>
  parsed.paragraphs[at.sourceParagraphIndex ?? -1]?.pageNumber ?? at.pageNumber;

async function updateDictionary(storage: StorageAdapter, workspaceId: string, parsed: ParsedPaper) {
  const anchor = <A extends PaperAnchor | null>(a: A): A => (a?.workspaceId === workspaceId ? { ...a, pageNumber: pageOf(a, parsed) } : a);
  const pageOfSentence = (sentence: string) => parsed.paragraphs.find((p) => p.text.includes(sentence))?.pageNumber;
  const withPages = (e: DictionaryEntry): DictionaryEntry => {
    if (e.kind === 'math_symbol') return { ...e, definedAtAnchor: anchor(e.definedAtAnchor) };
    if (e.kind === 'domain_term') return { ...e, firstAnchor: anchor(e.firstAnchor) };
    return { ...e, examples: e.examples.map((x) => (x.workspaceId === workspaceId ? { ...x, pageNumber: pageOfSentence(x.sentence) ?? x.pageNumber } : x)) };
  };
  for (const { entry, link } of await storage.listDictionary({ workspaceId })) {
    await storage.upsertDictionaryEntry(withPages(entry));
    if (link) await storage.linkDictionaryEntry({ ...link, firstAnchor: anchor(link.firstAnchor) });
  }
}
