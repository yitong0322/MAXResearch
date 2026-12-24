// Dictionary: per-paper and global views, edit (incl. vocab ⇄ term kind switch), delete / unlink, export.
import type { FastifyInstance } from 'fastify';
import type { DictionaryEntryResponse, GlobalDictionaryResponse, PaperDictionaryResponse } from '../../shared/api';
import { routePatterns } from '../../shared/api';
import { DictionaryEntrySchema, DictionaryKindSchema, MasteryStatusSchema, UpdateDictionaryEntryBodySchema } from '../../shared/schemas';
import type {
  DictionaryEntry,
  DictionaryFilter,
  DomainTermEntry,
  LanguageVocabEntry,
  PaperDictionaryItem,
} from '../../shared/types';
import { MASTERY_LABELS } from '../../shared/types';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';

type GlobalQuery = { kind?: string; q?: string; mastery?: string };

function parseFilter(query: GlobalQuery): DictionaryFilter {
  const filter: DictionaryFilter = {};
  if (query.kind) {
    const kind = DictionaryKindSchema.safeParse(query.kind);
    if (!kind.success) throw new ApiError('BAD_REQUEST', `Unknown dictionary kind ${query.kind}`);
    filter.kind = kind.data;
  }
  if (query.mastery) {
    const mastery = MasteryStatusSchema.safeParse(query.mastery);
    if (!mastery.success) throw new ApiError('BAD_REQUEST', `Unknown mastery status ${query.mastery}`);
    filter.mastery = mastery.data;
  }
  if (query.q?.trim()) filter.query = query.q.trim();
  return filter;
}

/** Global list: math symbols (bound to one paper each) only when asked for explicitly. */
async function listGlobal(deps: ServerDeps, query: GlobalQuery): Promise<PaperDictionaryItem[]> {
  const filter = parseFilter(query);
  const items = await deps.storage.listDictionary(filter);
  return filter.kind ? items : items.filter((i) => i.entry.kind !== 'math_symbol');
}

const IMMUTABLE = new Set(['id', 'createdAt', 'updatedAt']);

/** Apply a patch; a vocab ⇄ term kind change keeps the id and maps lemma ⇄ canonicalTerm, meaning ⇄ intuition. */
export function applyDictionaryPatch(entry: DictionaryEntry, rawPatch: Record<string, unknown>): DictionaryEntry {
  const patch = Object.fromEntries(Object.entries(rawPatch).filter(([k]) => !IMMUTABLE.has(k)));
  const targetKind = (patch.kind as DictionaryEntry['kind'] | undefined) ?? entry.kind;
  let base: DictionaryEntry = entry;
  if (targetKind !== entry.kind) {
    if (entry.kind === 'math_symbol' || targetKind === 'math_symbol') {
      throw new ApiError('BAD_REQUEST', 'Only language_vocab and domain_term can switch kind');
    }
    if (entry.kind === 'language_vocab') {
      const term: DomainTermEntry = {
        id: entry.id,
        kind: 'domain_term',
        canonicalTerm: entry.lemma,
        aliases: [],
        intuitionZh: entry.contextualMeaningZh,
        paperRoles: [],
        firstAnchor: null,
        masteryStatus: entry.masteryStatus,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      };
      base = term;
    } else {
      const vocab: LanguageVocabEntry = {
        id: entry.id,
        kind: 'language_vocab',
        lemma: entry.canonicalTerm,
        phonetic: null,
        contextualMeaningZh: entry.intuitionZh,
        collocations: [],
        examples: [],
        masteryStatus: entry.masteryStatus,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      };
      base = vocab;
    }
  }
  const merged = { ...base, ...patch, kind: targetKind, id: entry.id, createdAt: entry.createdAt, updatedAt: entry.updatedAt };
  // the schema strips fields of the other kind a client may have sent along
  const result = DictionaryEntrySchema.safeParse(merged);
  if (!result.success) throw new ApiError('BAD_REQUEST', 'Invalid dictionary entry after patch', result.error.issues);
  return result.data;
}

// --- export -------------------------------------------------------------------------------------

const KIND_TITLE: Record<DictionaryEntry['kind'], string> = {
  language_vocab: '语言生词 (language_vocab)',
  domain_term: '专业术语 (domain_term)',
  math_symbol: '数学符号 (math_symbol)',
};

const oneLine = (s: string) => s.replace(/\r?\n+/g, ' ').trim();

export function dictionaryToMarkdown(items: PaperDictionaryItem[]): string {
  const out: string[] = ['# MAXResearch 词典', ''];
  let any = false;
  for (const kind of ['language_vocab', 'domain_term', 'math_symbol'] as const) {
    const entries = items.map((i) => i.entry).filter((e) => e.kind === kind);
    if (!entries.length) continue;
    any = true;
    out.push(`## ${KIND_TITLE[kind]}`, '');
    for (const e of entries) {
      if (e.kind === 'language_vocab') {
        // the phonetic usually arrives with its own slashes or brackets
        const phonetic = e.phonetic?.trim().replace(/^[/[]+|[/\]]+$/g, '');
        out.push(`### ${e.lemma}${phonetic ? ` /${phonetic}/` : ''}`, '', `- 语境义：${oneLine(e.contextualMeaningZh)}`, `- 掌握：${MASTERY_LABELS[e.masteryStatus]}`);
        if (e.collocations.length) out.push(`- 搭配：${e.collocations.join('；')}`);
        for (const x of e.examples) out.push(`- > ${oneLine(x.sentence)} —— *${x.paperTitle}*${x.pageNumber ? `, p.${x.pageNumber}` : ''}`);
      } else if (e.kind === 'domain_term') {
        out.push(`### ${e.canonicalTerm}${e.aliases.length ? ` (${e.aliases.join(', ')})` : ''}`, '', `- 直觉：${oneLine(e.intuitionZh)}`, `- 掌握：${MASTERY_LABELS[e.masteryStatus]}`);
        for (const r of e.paperRoles) out.push(`- 在 *${r.paperTitle}* 中：${oneLine(r.roleZh)}`);
      } else {
        out.push(`### $${e.latexSymbol}$`, '', `- 含义：${oneLine(e.meaningZh)}`);
        if (e.dimensionsOrType) out.push(`- 维度 / 类型：$${e.dimensionsOrType}$`);
      }
      out.push('');
    }
  }
  if (!any) out.push('（空）', '');
  return out.join('\n');
}

const csvCell = (v: string | number | null | undefined) => {
  const s = v == null ? '' : String(v);
  // a leading = + - @ would be run as a formula by spreadsheet apps
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function dictionaryToCsv(items: PaperDictionaryItem[]): string {
  const header = ['kind', 'term', 'meaning_zh', 'aliases_or_collocations', 'mastery', 'papers', 'examples'];
  const rows = items.map(({ entry: e }) => {
    if (e.kind === 'language_vocab') {
      const papers = [...new Set(e.examples.map((x) => x.paperTitle))].join('; ');
      return [e.kind, e.lemma, e.contextualMeaningZh, e.collocations.join('; '), e.masteryStatus, papers, e.examples.map((x) => x.sentence).join(' | ')];
    }
    if (e.kind === 'domain_term') {
      const roles = e.paperRoles.map((r) => `${r.paperTitle}: ${r.roleZh}`).join('; ');
      return [e.kind, e.canonicalTerm, e.intuitionZh, e.aliases.join('; '), e.masteryStatus, roles, ''];
    }
    return [e.kind, e.latexSymbol, e.meaningZh, e.dimensionsOrType ?? '', '', e.workspaceId, ''];
  });
  // BOM so spreadsheet apps open UTF-8 Chinese correctly
  return `\uFEFF${[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export default async function routes(app: FastifyInstance, deps: ServerDeps) {
  const { storage } = deps;
  const requireWorkspace = async (id: string) => {
    if (!(await storage.getWorkspaceSnapshot(id))) throw new ApiError('NOT_FOUND', `Workspace ${id} not found`);
  };

  app.get<{ Params: { id: string } }>(routePatterns.paperDictionary, async (req): Promise<PaperDictionaryResponse> => {
    await requireWorkspace(req.params.id);
    return { items: await storage.listDictionary({ workspaceId: req.params.id }) };
  });

  app.delete<{ Params: { id: string }; Querystring: { entryId?: string } }>(routePatterns.paperDictionary, async (req, reply) => {
    if (!req.query.entryId) throw new ApiError('BAD_REQUEST', 'entryId is required');
    await storage.unlinkDictionaryEntry(req.params.id, req.query.entryId);
    return reply.status(204).send();
  });

  app.get<{ Querystring: GlobalQuery }>(routePatterns.globalDictionary, async (req): Promise<GlobalDictionaryResponse> => ({
    items: await listGlobal(deps, req.query),
  }));

  app.get<{ Querystring: GlobalQuery & { format?: string } }>(routePatterns.dictionaryExport, async (req, reply) => {
    const format = req.query.format ?? 'markdown';
    if (format !== 'markdown' && format !== 'csv') throw new ApiError('BAD_REQUEST', 'format must be markdown or csv');
    const items = await listGlobal(deps, req.query);
    const date = new Date().toISOString().slice(0, 10);
    const [type, ext, body] =
      format === 'csv'
        ? ['text/csv; charset=utf-8', 'csv', dictionaryToCsv(items)]
        : ['text/markdown; charset=utf-8', 'md', dictionaryToMarkdown(items)];
    return reply
      .header('content-type', type)
      .header('content-disposition', `attachment; filename="maxresearch-dictionary-${date}.${ext}"`)
      .send(body);
  });

  app.patch<{ Params: { entryId: string } }>(routePatterns.dictionaryEntry, async (req): Promise<DictionaryEntryResponse> => {
    const { patch } = parseBody(UpdateDictionaryEntryBodySchema, req.body);
    const entry = await storage.getDictionaryEntry(req.params.entryId);
    if (!entry) throw new ApiError('NOT_FOUND', `Dictionary entry ${req.params.entryId} not found`);
    return { entry: await storage.upsertDictionaryEntry(applyDictionaryPatch(entry, patch)) };
  });

  app.delete<{ Params: { entryId: string } }>(routePatterns.dictionaryEntry, async (req, reply) => {
    await storage.deleteDictionaryEntry(req.params.entryId);
    return reply.status(204).send();
  });
}
