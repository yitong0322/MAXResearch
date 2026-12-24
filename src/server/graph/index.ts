// Graph loading from storage (the builder itself is pure: buildGraph.ts). Owned by W1.
import type { StorageAdapter } from '../../shared/adapters';
import type { PaperDictionaryLink, WorkspaceSnapshot } from '../../shared/types';
import type { GraphInput } from './buildGraph';

export { buildGraph, localGraph, GHOST_MIN_CITING, type GraphInput, type BuildGraphOptions } from './buildGraph';

/** [[wikilink]] targets of one paper: what its notes speak of. */
export const snapshotWikilinks = ({ boxes }: WorkspaceSnapshot): string[] => [...new Set(boxes.flatMap((b) => (b.type === 'note' ? b.payload.wikilinks : [])))];

export async function loadGraphInput(storage: StorageAdapter): Promise<GraphInput> {
  const [workspaces, parsedPapers, relations, readNext, dictionary] = await Promise.all([
    storage.listWorkspaces(),
    storage.listParsedPapers(),
    storage.listPaperRelations(),
    storage.listReadNext(),
    storage.listDictionary({ kind: 'domain_term' }),
  ]);
  const links: PaperDictionaryLink[] = [];
  const wikilinks: GraphInput['wikilinks'] = [];
  for (const ws of workspaces) {
    const [items, snapshot] = await Promise.all([
      storage.listDictionary({ workspaceId: ws.id, kind: 'domain_term' }),
      storage.getWorkspaceSnapshot(ws.id),
    ]);
    for (const item of items) if (item.link) links.push(item.link);
    if (snapshot) wikilinks.push({ workspaceId: ws.id, targets: snapshotWikilinks(snapshot) });
  }
  return {
    workspaces,
    parsedPapers: parsedPapers.map(({ workspaceId, parsed }) => ({ workspaceId, parsed })),
    relations,
    readNext,
    dictionary: dictionary.map((i) => i.entry),
    links,
    wikilinks,
  };
}
