// Normalise what the user pasted (arXiv URL / new or old arXiv id / "arXiv:" prefix / version / DOI). No network.
import type { ResolvedPaperInput } from '../../shared/types';
import { normalizeDoi } from '../../shared/text';
import { PaperParseError } from './errors';

const NEW_ID = /^(\d{4}\.\d{4,5})(v\d+)?$/;
const OLD_ID = /^([a-z-]+(?:\.[A-Z]{2})?\/\d{7})(v\d+)?$/i;
const DOI = /^10\.\d{4,9}\/\S+$/;
const ARXIV_DOI = /^10\.48550\/arxiv\.(.+)$/i;

export interface ResolvedWithVersion extends ResolvedPaperInput {
  /** "v2" when the input named a version, else null. */
  version: string | null;
}

function fromArxiv(id: string, version: string | null, doi: string | null = null): ResolvedWithVersion {
  const v = version ?? '';
  return {
    arxivId: id,
    doi,
    absUrl: `https://arxiv.org/abs/${id}${v}`,
    pdfUrl: `https://arxiv.org/pdf/${id}${v}`,
    version,
  };
}

function matchArxivId(raw: string): { id: string; version: string | null } | null {
  const s = raw.trim().replace(/\.pdf$/i, '');
  const m = NEW_ID.exec(s) ?? OLD_ID.exec(s);
  return m ? { id: m[1], version: m[2] ?? null } : null;
}

export function resolveIdentifier(input: string): ResolvedWithVersion {
  let s = input.trim();
  if (!s) throw new PaperParseError('INVALID_IDENTIFIER', '请输入 arXiv 链接、arXiv 编号或 DOI。');

  // arXiv URLs: abs / pdf / html, arxiv.org and mirrors (ar5iv, alphaxiv-like hosts are not accepted)
  const url = /^https?:\/\/(?:www\.|export\.)?(?:arxiv\.org|ar5iv\.labs\.arxiv\.org|ar5iv\.org)\/(?:abs|pdf|html)\/(.+?)\/?(?:[?#].*)?$/i.exec(s);
  if (url) {
    const id = matchArxivId(decodeURIComponent(url[1]));
    if (id) return fromArxiv(id.id, id.version);
    throw new PaperParseError('INVALID_IDENTIFIER', `无法识别这个 arXiv 链接：${input}`);
  }

  // DOI URLs and "doi:" prefixes
  const doiUrl = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)(.+)$/i.exec(s);
  if (doiUrl) s = decodeURIComponent(doiUrl[1]).trim();
  if (DOI.test(s)) {
    const doi = normalizeDoi(s).replace(/[.,;]+$/, '');
    const arxivDoi = ARXIV_DOI.exec(doi);
    if (arxivDoi) {
      const id = matchArxivId(arxivDoi[1]);
      if (id) return fromArxiv(id.id, id.version, doi);
    }
    return { arxivId: null, doi, absUrl: `https://doi.org/${doi}`, pdfUrl: null, version: null };
  }

  const bare = matchArxivId(s.replace(/^arxiv\s*:\s*/i, ''));
  if (bare) return fromArxiv(bare.id, bare.version);
  throw new PaperParseError('INVALID_IDENTIFIER', `无法识别「${input}」：请粘贴 arXiv 链接、arXiv 编号（如 2205.14135）或 DOI。`);
}
