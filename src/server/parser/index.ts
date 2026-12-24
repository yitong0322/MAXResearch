// Parser factory used by src/server/main.ts (route A: arXiv HTML first, local two-column PDF reflow). Owned by W1.
import type { PaperParserAdapter } from '../../shared/adapters';
import { PaperParser } from './paperParser';

export { PaperParser, imageMime, type FetchLike } from './paperParser';
export { assignPageNumbers } from './pages';
export { PaperParseError } from './errors';
export { resolveIdentifier } from './identifiers';
export { parseArxivHtml } from './arxivHtml';
export { parsePdfBuffer, parsePdfFile } from './pdfPaper';

export function createParser(_dataDir: string): PaperParserAdapter {
  return new PaperParser();
}
