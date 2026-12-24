// Global dictionary: every vocab / term / symbol across papers, with kind / mastery / text filters, examples
// grouped by paper, and Markdown / CSV export. Opened through ui.dictionaryDrawer with scope 'global'.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { DictionaryEntry, DictionaryExportFormat, DictionaryKind, MasteryStatus, PaperDictionaryItem } from '../../../shared/types';
import { DICTIONARY_KINDS } from '../../../shared/types';
import { api } from '../../api/client';
import { useKnowledgeStore } from '../../store/knowledgeStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { SegmentedPills } from '../ui/SegmentedPills';
import { Modal, Notice, PlainButton, TextInput, saveBlob } from '../panels/controls';
import { describeError } from '../panels/workbench';
import { EntryCard, KIND_LABELS, MASTERY_LABELS } from './EntryCard';
import { jumpToAnchor } from './PaperDictionaryDrawer';

type KindFilter = DictionaryKind | 'all';
type MasteryFilter = MasteryStatus | 'all';

/** Example sentences (vocab) or roles (terms) grouped by paper title, in first-seen order. */
export function groupByPaper(entry: DictionaryEntry): { paperTitle: string; workspaceId: string; lines: string[] }[] {
  const groups = new Map<string, { paperTitle: string; workspaceId: string; lines: string[] }>();
  const add = (workspaceId: string, paperTitle: string, line: string) => {
    const g = groups.get(workspaceId) ?? { paperTitle, workspaceId, lines: [] };
    g.lines.push(line);
    groups.set(workspaceId, g);
  };
  if (entry.kind === 'language_vocab') for (const ex of entry.examples) add(ex.workspaceId, ex.paperTitle, ex.sentence + (ex.pageNumber ? `（p.${ex.pageNumber}）` : ''));
  if (entry.kind === 'domain_term') for (const r of entry.paperRoles) add(r.workspaceId, r.paperTitle, r.roleZh);
  return [...groups.values()];
}

export function GlobalDictionaryView() {
  const drawer = useWorkspaceStore((s) => s.ui.dictionaryDrawer);
  const open = drawer?.scope === 'global';
  const [kind, setKind] = useState<KindFilter>('all');
  const [mastery, setMastery] = useState<MasteryFilter>('all');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<PaperDictionaryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const query = useMemo(
    () => ({ ...(kind !== 'all' ? { kind } : {}), ...(mastery !== 'all' ? { mastery } : {}), ...(q.trim() ? { q: q.trim() } : {}) }),
    [kind, mastery, q],
  );

  useEffect(() => {
    if (open && drawer?.tab && drawer.entryId) setKind(drawer.tab);
  }, [open, drawer?.tab, drawer?.entryId]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      api
        .getGlobalDictionary(query)
        .then((res) => alive && setItems(res.items))
        .catch((e) => alive && setError(describeError(e)))
        .finally(() => alive && setLoading(false));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [open, query]);

  const run = useCallback(async (id: string, fn: () => Promise<DictionaryEntry | void>) => {
    setBusyId(id);
    setError(null);
    try {
      const entry = await fn();
      if (entry) setItems((list) => list.map((it) => (it.entry.id === entry.id ? { ...it, entry } : it)));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusyId(null);
    }
  }, []);

  if (!open) return null;
  const close = () => useWorkspaceStore.getState().closeDictionaryDrawer();
  const k = () => useKnowledgeStore.getState();

  const exportAs = (format: DictionaryExportFormat) =>
    void run('export', async () => {
      const file = await api.exportDictionary({ format, ...query });
      saveBlob(file.blob, file.fileName);
    });

  return (
    <Modal
      label="全局词典"
      title="全局词典"
      onClose={close}
      width={880}
      headerExtra={
        <div style={{ display: 'flex', gap: 6, marginRight: 4 }}>
          <PlainButton onClick={() => exportAs('markdown')} disabled={busyId === 'export'} title="导出为 Markdown（可导入 Obsidian）">
            <Download size={14} />
            Markdown
          </PlainButton>
          <PlainButton onClick={() => exportAs('csv')} disabled={busyId === 'export'} title="导出为 CSV（可导入 Anki）">
            <Download size={14} />
            CSV
          </PlainButton>
        </div>
      }
    >
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <SegmentedPills<KindFilter>
          ariaLabel="词条分类"
          size="compact"
          value={kind}
          onChange={setKind}
          options={[{ value: 'all', label: '全部' }, ...DICTIONARY_KINDS.map((x) => ({ value: x, label: KIND_LABELS[x] }))]}
        />
        <SegmentedPills<MasteryFilter>
          ariaLabel="掌握程度"
          size="compact"
          value={mastery}
          onChange={setMastery}
          options={[{ value: 'all', label: '全部' }, ...(['new', 'learning', 'mastered'] as const).map((m) => ({ value: m, label: MASTERY_LABELS[m] }))]}
        />
        <TextInput aria-label="在全局词典中查找" placeholder="查找词条、别名或释义" value={q} onChange={setQ} style={{ minWidth: 200 }} />
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="sk-text-caption" style={{ color: 'var(--sk-ink3)', margin: '8px 0' }} aria-live="polite">
        {loading ? '正在加载…' : `共 ${items.length} 个词条`}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))', gap: 10 }}>
        {items.map((item) => {
          const groups = groupByPaper(item.entry);
          return (
            <EntryCard
              key={item.entry.id}
              item={item}
              highlighted={drawer?.entryId === item.entry.id}
              busy={busyId === item.entry.id}
              onSetMastery={(m) => void run(item.entry.id, () => k().setMastery(item.entry.id, m))}
              onChangeKind={(next) => void run(item.entry.id, () => k().updateEntry(item.entry.id, { kind: next } as Partial<DictionaryEntry>))}
              onSaveMeaning={(text) =>
                void run(item.entry.id, () =>
                  k().updateEntry(
                    item.entry.id,
                    (item.entry.kind === 'language_vocab' ? { contextualMeaningZh: text } : item.entry.kind === 'domain_term' ? { intuitionZh: text } : { meaningZh: text }) as Partial<DictionaryEntry>,
                  ),
                )
              }
              onJump={(anchor) =>
                void run(item.entry.id, async () => {
                  await jumpToAnchor(anchor, item.entry); // first: when the switch to that paper is refused, the reason is shown here
                  close();
                })
              }
            >
              {groups.length ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {groups.map((g) => (
                    <section key={g.workspaceId} aria-label={`出自 ${g.paperTitle}`}>
                      <div className="sk-text-mini" style={{ color: 'var(--sk-ink3)' }}>
                        {g.paperTitle}
                      </div>
                      <ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>
                        {g.lines.map((line, i) => (
                          <li key={i} className="sk-text-caption" style={{ color: 'var(--sk-ink2)' }}>
                            {line}
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              ) : null}
            </EntryCard>
          );
        })}
      </div>
    </Modal>
  );
}
