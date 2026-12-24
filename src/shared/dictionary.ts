import type { DictionaryEntry } from './types';

/** The entry as a list of all papers shows it: without what the papers in `hidden` (the trash) say of it. */
export function withoutPapers(entry: DictionaryEntry, hidden: ReadonlySet<string>): DictionaryEntry {
  if (!hidden.size) return entry;
  const stays = ({ workspaceId }: { workspaceId: string }) => !hidden.has(workspaceId);
  if (entry.kind === 'domain_term') return { ...entry, paperRoles: entry.paperRoles.filter(stays) };
  if (entry.kind === 'language_vocab') return { ...entry, examples: entry.examples.filter(stays) };
  return entry;
}
