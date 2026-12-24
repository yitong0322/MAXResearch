// ⌘K global search: everything that is written in the document, the original English included, and this paper's
// dictionary. Choosing a hit leads to it: words of the original, and marked ones, to their page in 通读; everything else
// to its block in the view that is open, with what is found unfolded there; a dictionary hit to its entry. What a branch
// or a filter leaves out is shown again first. What is typed can also be asked of the AI (AskOption).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { quoteOf, sentencesOf } from '../../../shared/cardText';
import type { FoldBox, SearchField, SearchHit, TextRange } from '../../../shared/types';
import { findWords } from '../../../shared/words';
import { useKnowledgeStore } from '../../store/knowledgeStore';
import { pickBoxes } from '../../store/picked';
import { goToWords, uncover, unfoldWords } from '../../store/uncover';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { FORMULA, normalizeQuery, searchWorkspace } from '../../utils/search';
import { nameOfBlock } from '../paper/words';
import { MarkdownView } from '../shared/MarkdownView';
import { GlassSurface } from '../ui/GlassSurface';
import { AskOption, chooseAsk, useAskChoice, useCanAsk } from './AskOption';

const FIELD_LABELS: Record<SearchField, string> = {
  title: '标题',
  takeaway: '一句话',
  key: '要点',
  full: '原文',
  caption: '图注',
  note: '笔记',
  qa: '追问',
  highlight: '高亮',
  underline: '下划线',
  dictionary: '本篇词典',
  citation: '引用',
  interactive: '互动演示',
};

const MAX_RESULTS = 50;

/** Where a hit is in a paragraph of the original: its words, or the sentence whose translation has them. */
function hitIn({ payload }: FoldBox, paragraphIndex: number, query: string): TextRange | null {
  const paragraph = payload.paragraphs[paragraphIndex];
  if (!paragraph) return null;
  const [words] = findWords([paragraph.text], query);
  const said = words ?? sentencesOf(paragraph).find((s) => normalizeQuery(s.zhAssist ?? '').includes(normalizeQuery(query)));
  return { paragraphIndex, start: said?.start ?? 0, end: said?.end ?? paragraph.text.length };
}

/** Leads to a hit of `query`. */
export function reveal({ boxId, field, paragraphIndex }: Pick<SearchHit, 'boxId' | 'field' | 'paragraphIndex'>, query: string): void {
  const state = useWorkspaceStore.getState();
  const box = boxId ? findBox(state, boxId) : undefined;
  if (!box) return;
  uncover(box.id);
  pickBoxes([box.id]);
  if (box.type === 'highlight') return goToWords(box.payload.quote);
  const range = box.type === 'fold' && field === 'full' && paragraphIndex !== null ? hitIn(box, paragraphIndex, query) : null;
  if (box.type === 'fold' && range) return goToWords(quoteOf(box, range));
  if (box.type === 'fold' && (field === 'takeaway' || field === 'key')) unfoldWords(box, field);
  state.focusBox(box.id);
}

export function GlobalSearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const boxes = useWorkspaceStore((s) => s.snapshot?.boxes);
  const dictionary = useKnowledgeStore((s) => s.paperItems);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const hits = useMemo(() => (boxes ? searchWorkspace(boxes, query, dictionary).slice(0, MAX_RESULTS) : []), [boxes, query, dictionary]);
  // 问 AI: first where what is typed is a question, else where nothing is found
  const ask = useAskChoice(query, hits.length > 0);
  const askable = useCanAsk();
  const askAt = !ask ? -1 : ask.first ? 0 : hits.length;
  const count = hits.length + (ask ? 1 : 0);
  const at = (n: number) => (ask?.first ? n + 1 : n);
  const names = useMemo(() => new Map((boxes ?? []).map((b) => [b.id, b.type === 'fold' ? b.payload.title || '未命名卡片' : nameOfBlock(b)])), [boxes]);

  useEffect(() => {
    if (!open) return;
    setActive(0);
    const t = setTimeout(() => inputRef.current?.select(), 0);
    return () => clearTimeout(t);
  }, [open]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const choose = (hit: SearchHit) => {
    if (hit.boxId) reveal(hit, query);
    else if (hit.entryId) {
      const item = useKnowledgeStore.getState().paperItems.find((i) => i.entry.id === hit.entryId);
      if (item) useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'paper', tab: item.entry.kind, entryId: item.entry.id });
    }
    onClose();
  };

  const chooseAt = (i: number) => {
    if (ask && i === askAt) {
      // a question asked is in the drawer now; Enter the next time search opens is not to ask it again
      if (ask.kind === 'ask') setQuery('');
      onClose();
      return chooseAsk(ask);
    }
    const hit = hits[ask?.first ? i - 1 : i];
    if (hit) choose(hit);
  };
  const askOption = ask ? <AskOption choice={ask} index={askAt} active={active === askAt} onHover={() => setActive(askAt)} onChoose={() => chooseAt(askAt)} /> : null;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(count - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      chooseAt(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', paddingTop: '12vh', background: 'rgb(var(--sk-shadow-rgb) / 0.16)' }}
    >
      <GlassSurface
        solid
        role="dialog"
        aria-modal="true"
        aria-label="全局搜索"
        style={{ width: 'min(640px, calc(100vw - 32px))', maxHeight: '70vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px', borderBottom: '0.5px solid var(--sk-border)' }}>
          <Search size={18} color="var(--sk-ink3)" />
          <input
            ref={inputRef}
            type="search"
            role="searchbox"
            aria-label="搜索画布"
            aria-controls="mx-search-results"
            aria-activedescendant={active < count ? `mx-hit-${active}` : undefined}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={askable ? '搜索卡片、原文、批注和本篇词典，或者向 AI 提问' : '搜索全部卡片、折叠起来的原文、批注和本篇词典'}
            className="sk-text-body"
            style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', color: 'var(--sk-ink)', fontFamily: 'inherit' }}
          />
          <kbd className="sk-text-mini" style={{ color: 'var(--sk-ink3)', fontFamily: 'var(--sk-font-mono)' }}>
            Esc
          </kbd>
        </div>

        <ul id="mx-search-results" ref={listRef} role="listbox" aria-label="搜索结果" style={{ listStyle: 'none', margin: 0, padding: 8, overflowY: 'auto' }}>
          {ask?.first ? askOption : null}
          {hits.map((hit, i) => (
            <li
              key={`${hit.boxId ?? hit.entryId}-${hit.field}-${hit.paragraphIndex ?? ''}-${i}`}
              id={`mx-hit-${at(i)}`}
              data-index={at(i)}
              role="option"
              aria-selected={at(i) === active}
              onMouseEnter={() => setActive(at(i))}
              onClick={() => choose(hit)}
              style={{ padding: '10px 12px', borderRadius: 'var(--sk-radius-input)', cursor: 'pointer', background: at(i) === active ? 'var(--sk-blue-surface)' : 'transparent' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                <span className="sk-text-tag" style={{ color: 'var(--sk-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {hit.boxId ? <Highlighted text={names.get(hit.boxId) ?? ''} /> : '本篇词典'}
                </span>
                <span className="sk-text-mini" style={{ padding: '1px 6px', borderRadius: 'var(--sk-radius-pill)', background: 'var(--sk-fill)', color: 'var(--sk-ink2)', flex: 'none' }}>
                  {FIELD_LABELS[hit.field]}
                  {hit.pageNumber !== null ? ` · P.${hit.pageNumber}` : hit.paragraphIndex !== null ? ` · 第 ${hit.paragraphIndex + 1} 段` : ''}
                </span>
              </div>
              <div className="sk-text-caption" style={{ color: 'var(--sk-ink2)' }}>
                <Highlighted text={hit.snippet} query={query} />
              </div>
            </li>
          ))}
          {query.trim() && !hits.length ? (
            <li role="presentation" className="sk-text-caption" style={{ padding: 12, color: 'var(--sk-ink3)' }}>
              没有找到「{query.trim()}」
            </li>
          ) : null}
          {ask && !ask.first ? askOption : null}
        </ul>
      </GlassSurface>
    </div>
  );
}

const MARKED = { background: 'var(--sk-yellow-soft)', color: 'var(--sk-yellow-on)' };

/** A text with its formulas drawn, and what was looked for marked: its letters, or all of a formula they are in. */
function Highlighted({ text, query = '' }: { text: string; query?: string }) {
  const q = normalizeQuery(query);
  const at = q ? text.toLowerCase().indexOf(q) : -1;
  const to = at + q.length;
  const parts: ReactNode[] = [];
  const words = (from: number, end: number) => {
    const [a, b] = [Math.min(end, Math.max(from, at)), Math.max(from, Math.min(end, to))];
    if (at < 0 || a >= b) return void parts.push(text.slice(from, end));
    parts.push(text.slice(from, a), <mark key={a} style={MARKED}>{text.slice(a, b)}</mark>, text.slice(b, end));
  };
  let done = 0;
  for (const { 0: formula, index } of text.matchAll(FORMULA)) {
    words(done, index);
    done = index + formula.length;
    const drawn = <MarkdownView key={`f${index}`} inline source={formula} />;
    parts.push(at >= 0 && at < done && to > index ? <mark key={`m${index}`} style={MARKED}>{drawn}</mark> : drawn);
  }
  words(done, text.length);
  return <>{parts}</>;
}
