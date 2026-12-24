// Paper dictionary drawer: this paper's 语言生词 / 专业术语 / 数学符号, opened through ui.dictionaryDrawer
// (scope 'paper'). Each entry: change mastery, reclassify, edit meaning, jump to first occurrence.
import { useEffect, useMemo, useRef, useState } from 'react';
import { BookMarked, Globe2, X } from 'lucide-react';
import { DICTIONARY_KINDS, type DictionaryEntry, type DictionaryKind, type PaperAnchor, type PaperDictionaryItem } from '../../../shared/types';
import { findWords } from '../../../shared/words';
import { useKnowledgeStore } from '../../store/knowledgeStore';
import { goToWords } from '../../store/uncover';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { GlassSurface } from '../ui/GlassSurface';
import { SegmentedPills } from '../ui/SegmentedPills';
import { reveal } from '../panels/GlobalSearchModal';
import { IconButton, Notice, PlainButton, TextInput } from '../panels/controls';
import { describeError, openWorkspace } from '../panels/workbench';
import { EntryCard, KIND_LABELS, entryMeaning, entryName } from './EntryCard';

/** How an entry can be written in a paper; a symbol stands in a formula. */
const waysToWrite = (e: DictionaryEntry): string[] => (e.kind === 'language_vocab' ? [e.lemma] : e.kind === 'domain_term' ? [e.canonicalTerm, ...e.aliases] : [`$${e.latexSymbol}$`]);

/** Leads to where an entry was met, to the very word when it stands there, switching paper first when that is another. */
export async function jumpToAnchor({ workspaceId, boxId, paragraphIndex, pageNumber, quote }: PaperAnchor, entry: DictionaryEntry): Promise<void> {
  const store = () => useWorkspaceStore.getState();
  if (store().snapshot?.workspace.id !== workspaceId) await openWorkspace(workspaceId);
  const ways = waysToWrite(entry);
  const box = findBox(store(), boxId ?? '', 'fold');
  if (box) {
    const text = box.payload.paragraphs[paragraphIndex ?? -1]?.text ?? '';
    return reveal({ boxId: box.id, field: 'full', paragraphIndex }, [...ways, quote ?? ''].find((w) => findWords([text], w).length) ?? ways[0]);
  }
  const source = store().snapshot?.sources.find((s) => s.pageCount);
  if (!source || pageNumber === null) return;
  const text = ways.find((w) => quote?.includes(w)) ?? ways[0];
  const [before, after] = quote?.split(text) ?? [];
  goToWords({ text, sourceId: source.id, page: pageNumber, rects: [], ...(after === undefined ? {} : { before, after }) });
}

/** Shared handlers bound to knowledgeStore. */
export function useEntryActions(setError: (m: string | null) => void) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusyId(id);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusyId(null);
    }
  };
  const k = () => useKnowledgeStore.getState();
  return {
    busyId,
    run,
    props: (item: PaperDictionaryItem) => ({
      busy: busyId === item.entry.id,
      onSetMastery: (m: Parameters<ReturnType<typeof k>['setMastery']>[1]) => void run(item.entry.id, () => k().setMastery(item.entry.id, m)),
      onChangeKind: (kind: 'language_vocab' | 'domain_term') => void run(item.entry.id, () => k().updateEntry(item.entry.id, { kind } as never)),
      onSaveMeaning: (text: string) => void run(item.entry.id, () => k().updateEntry(item.entry.id, meaningPatchOf(item, text))),
      onJump: (anchor: PaperAnchor) => void run(item.entry.id, () => jumpToAnchor(anchor, item.entry)),
    }),
  };
}

function meaningPatchOf(item: PaperDictionaryItem, text: string) {
  const e = item.entry;
  return e.kind === 'language_vocab' ? { contextualMeaningZh: text } : e.kind === 'domain_term' ? { intuitionZh: text } : { meaningZh: text };
}

export function matchesQuery(item: PaperDictionaryItem, q: string): boolean {
  if (!q) return true;
  const e = item.entry;
  const hay = [entryName(e), entryMeaning(e), ...(e.kind === 'domain_term' ? e.aliases : [])].join('\n').toLowerCase();
  return hay.includes(q.toLowerCase());
}

export function PaperDictionaryDrawer() {
  const drawer = useWorkspaceStore((s) => s.ui.dictionaryDrawer);
  const items = useKnowledgeStore((s) => s.paperItems);
  const status = useKnowledgeStore((s) => s.status);
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const actions = useEntryActions(setError);
  const listRef = useRef<HTMLDivElement>(null);

  const tab: DictionaryKind = drawer?.tab ?? 'domain_term';
  const counts = useMemo(() => Object.fromEntries(DICTIONARY_KINDS.map((k) => [k, items.filter((i) => i.entry.kind === k).length])) as Record<DictionaryKind, number>, [items]);
  const shown = items.filter((i) => i.entry.kind === tab && matchesQuery(i, q.trim()));

  useEffect(() => {
    if (!drawer?.entryId) return;
    listRef.current?.querySelector<HTMLElement>(`[data-entry-id="${drawer.entryId}"]`)?.scrollIntoView?.({ block: 'center' });
  }, [drawer?.entryId, drawer?.tab]);

  if (!drawer || drawer.scope !== 'paper') return null;
  const setTab = (t: DictionaryKind) => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'paper', tab: t, entryId: null });
  const close = () => useWorkspaceStore.getState().closeDictionaryDrawer();

  return (
    <GlassSurface
      solid
      as="aside"
      aria-label="本篇词典"
      className="mx-slide-in-right"
      style={{ width: 420, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxSizing: 'border-box' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '16px 14px 8px 20px' }}>
        <BookMarked size={18} color="var(--sk-ink2)" />
        <h2 className="sk-text-number" style={{ margin: 0, flex: 1, color: 'var(--sk-ink)', fontSize: 'var(--sk-font-tag)' }}>
          本篇词典
        </h2>
        <PlainButton onClick={() => useWorkspaceStore.getState().openDictionaryDrawer({ scope: 'global', tab, entryId: null })} title="跨论文的全局词典">
          <Globe2 size={14} />
          全局词典
        </PlainButton>
        <IconButton label="关闭本篇词典" onClick={close}>
          <X size={18} />
        </IconButton>
      </div>
      <div style={{ padding: '0 16px 10px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <SegmentedPills<DictionaryKind>
          ariaLabel="词典分类"
          value={tab}
          onChange={setTab}
          options={DICTIONARY_KINDS.map((k) => ({ value: k, label: `${KIND_LABELS[k]} ${counts[k]}` }))}
        />
        <TextInput aria-label="在本篇词典中查找" placeholder="查找词条或释义" value={q} onChange={setQ} />
        {error ? <Notice tone="error">{error}</Notice> : null}
      </div>
      <div ref={listRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {status === 'loading' && !items.length ? (
          <p className="sk-text-caption" style={{ color: 'var(--sk-ink3)' }}>
            正在加载…
          </p>
        ) : shown.length ? (
          shown.map((item) => <EntryCard key={item.entry.id} item={item} highlighted={drawer.entryId === item.entry.id} {...actions.props(item)} />)
        ) : (
          <p className="sk-text-caption" style={{ color: 'var(--sk-ink3)' }}>
            {q.trim() ? '没有匹配的词条。' : tab === 'language_vocab' ? '还没有收录生词。双击正文里的单词即可收进来。' : tab === 'domain_term' ? '论文拆解完成后，这里会列出本文的专业术语。' : '论文拆解完成后，这里会列出本文定义的数学符号。'}
          </p>
        )}
      </div>
    </GlassSurface>
  );
}
