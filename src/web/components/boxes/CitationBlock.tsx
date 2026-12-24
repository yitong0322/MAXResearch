// A paper the open one cites. On the canvas it is a tile: what it is, whether that was checked, and in a line how this
// paper compares with it. Opened it has what is known of it and where that comes from: what was only read in the list of
// references is said to be just that, and nothing is made up.
import { BookOpenText, ExternalLink, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { CitationCardBox } from '../../../shared/types';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { citationNumber, firstLine } from '../paper/words';
import { Notice, PlainButton, PrimaryButton } from '../panels/controls';
import { VerificationBadge } from '../reading/MicroCard';
import { citationFillsInFlight, fillCitationCard, openCitedPaper } from '../shared/citations';
import { familyVar } from '../shared/colors';
import { MarkdownView } from '../shared/MarkdownView';
import './blocks.css';

const SOURCES = { semantic_scholar: 'Semantic Scholar', crossref: 'Crossref', arxiv: 'arXiv' } as const;
const NO_TITLE = '（参考文献未给出标题）';
const COMPARING = '正在对比两篇论文…';

const authorsOf = ({ paper: { meta } }: CitationCardBox['payload']): string =>
  [meta.authors.length > 3 ? `${meta.authors.slice(0, 3).join(', ')} et al.` : meta.authors.join(', '), meta.year, meta.venue].filter(Boolean).join(' · ') || '作者与年份未知';

/** A saved card that waits for an answer nobody in this window asked for has nothing coming. */
const isWaiting = ({ id, payload }: CitationCardBox): boolean => payload.status === 'pending' && citationFillsInFlight.has(id);

const purple = { background: familyVar('purple', 'surface'), color: familyVar('purple', 'text') };

export function CitationTile({ box, selected }: { box: CitationCardBox; selected: boolean }) {
  const { payload: p } = box;
  const line = firstLine(p.comparisonWithCurrentZh);
  return (
    <button type="button" className="mx-block mx-cited" data-box-type="citation" data-box-id={box.id} data-selected={selected} onClick={() => useWorkspaceStore.getState().openBox(box.id)}>
      <span className="mx-block-head">
        <span className="mx-block-tag" style={purple}>{citationNumber(p)}</span>
        <VerificationBadge paper={p.paper} />
      </span>
      <strong>{p.paper.meta.title || NO_TITLE}</strong>
      <span className="mx-quiet">{authorsOf(p)}</span>
      {line ? <MarkdownView inline source={line} /> : <span className="mx-quiet">{isWaiting(box) ? COMPARING : '点开生成对比'}</span>}
    </button>
  );
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function CitationView({ box }: { box: CitationCardBox }) {
  const { payload: p } = box;
  const { meta, verificationStatus, matchedBy, citationCount, retracted, correctionNotice } = p.paper;
  const [opening, setOpening] = useState<{ busy: boolean; failed: string | null }>({ busy: false, failed: null });
  const waiting = isWaiting(box);
  const id = meta.arxivId ?? meta.doi;
  const address = meta.url ?? (meta.arxivId ? `https://arxiv.org/abs/${meta.arxivId}` : meta.doi ? `https://doi.org/${meta.doi}` : '');

  const compare = () => void fillCitationCard(box.id).catch(() => {}); // the card has what went wrong
  const open = async () => {
    setOpening({ busy: true, failed: null });
    try {
      await openCitedPaper(id!);
    } catch (e) {
      setOpening({ busy: false, failed: errorText(e) });
    }
  };

  return (
    <div className="mx-open">
      <div className="mx-open-head">
        <span className="mx-block-tag" style={purple}>{citationNumber(p)}</span>
        <VerificationBadge paper={p.paper} />
        {correctionNotice && !retracted ? <span className="mx-block-tag" style={{ background: familyVar('orange', 'surface'), color: familyVar('orange', 'text') }}>有勘误</span> : null}
        {waiting ? <span className="mx-block-tag mx-shimmer" style={{ background: familyVar('blue', 'surface'), color: familyVar('blue', 'text') }}>核验中</span> : null}
      </div>
      <p className="mx-quiet">
        {authorsOf(p)}
        {citationCount !== null ? ` · 被引 ${citationCount}` : ''}
        {verificationStatus === 'verified' && matchedBy ? ` · 来自 ${SOURCES[matchedBy]}` : ''}
      </p>
      {verificationStatus === 'verified' ? null : <Notice tone="warning">以上信息只来自本文的参考文献列表。</Notice>}
      {retracted || correctionNotice ? <div role="note" className="mx-problem" data-tone={retracted ? 'red' : 'orange'}><span>{retracted ? '这篇论文已被撤稿。' : ''}{correctionNotice}</span></div> : null}

      <section>
        <h3>本文 vs Baseline</h3>
        {p.comparisonWithCurrentZh.trim() ? <MarkdownView source={p.comparisonWithCurrentZh} /> : waiting ? <p className="mx-quiet mx-shimmer">{COMPARING}</p> : p.status === 'error' ? null : <PrimaryButton onClick={compare}>生成对比</PrimaryButton>}
        {p.status === 'error' ? (
          <Notice tone="error" action={<PlainButton onClick={compare}><RefreshCw size={14} aria-hidden />重试</PlainButton>}>没有生成出来：{p.errorMessage || '未知错误'}</Notice>
        ) : null}
      </section>
      <section>
        <h3>官方摘要</h3>
        <p className={p.abstract ? undefined : 'mx-quiet'}>{p.abstract || '学术库没有提供摘要。'}</p>
      </section>

      {opening.failed ? <Notice tone="error">导入失败：{opening.failed}</Notice> : null}
      <div className="mx-open-foot">
        <span title={id ? `导入 ${meta.arxivId ? `arXiv:${id}` : id}` : '没有 arXiv ID 或 DOI，暂时无法导入'}>
          <PrimaryButton disabled={!id || opening.busy} onClick={() => void open()}>
            <BookOpenText size={14} aria-hidden />
            {opening.busy ? '正在导入…' : '以此开新精读画布'}
          </PrimaryButton>
        </span>
        {/^https?:\/\//i.test(address) ? <a href={address} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden />原文</a> : null}
      </div>
    </div>
  );
}
