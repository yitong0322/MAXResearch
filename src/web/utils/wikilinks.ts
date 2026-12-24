// What the `[[` in a text field offers: links to papers and terms.

/** When the caret is inside an unclosed `[[…`, the query typed so far and where `[[` starts. */
export function findWikilinkQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const open = before.lastIndexOf('[[');
  if (open < 0) return null;
  const query = before.slice(open + 2);
  if (/[\]\n]/.test(query) || query.length > 80) return null;
  return { start: open, query };
}

/** Replace the `[[query` before the caret by `[[target]]`; returns the new text and caret. */
export function applyWikilinkCompletion(text: string, start: number, caret: number, target: string): { text: string; caret: number } {
  const after = text.slice(caret).replace(/^[^\]\n]*\]\]/, '');
  const inserted = `[[${target}]]`;
  return { text: text.slice(0, start) + inserted + after, caret: start + inserted.length };
}

/** Rank completion candidates for a query: prefix matches first, then substring matches; unique, at most `limit`. */
export function rankCandidates(candidates: Array<{ label: string; kind: string }>, query: string, limit = 8): Array<{ label: string; kind: string }> {
  const q = query.trim().toLowerCase();
  const seen = new Set<string>();
  const unique = candidates.filter((c) => {
    const k = c.label.toLowerCase();
    if (!c.label.trim() || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (!q) return unique.slice(0, limit);
  const prefix = unique.filter((c) => c.label.toLowerCase().startsWith(q));
  const inner = unique.filter((c) => !c.label.toLowerCase().startsWith(q) && c.label.toLowerCase().includes(q));
  return [...prefix, ...inner].slice(0, limit);
}
