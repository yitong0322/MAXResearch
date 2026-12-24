// Scholar metadata factory used by src/server/main.ts (Semantic Scholar / Crossref / arXiv + StorageAdapter cache).
// Owned by W1.
import type { ScholarMetadataAdapter, StorageAdapter } from '../../shared/adapters';
import { ScholarService } from './scholarService';

export { ScholarService, titleSimilarity, MISS_TTL_MS, TITLE_MATCH_THRESHOLD } from './scholarService';

export function createScholar(storage: StorageAdapter): ScholarMetadataAdapter | undefined {
  return new ScholarService({ storage, semanticScholarApiKey: process.env.SEMANTIC_SCHOLAR_API_KEY || undefined });
}
