// Textarea with a `[[` completion menu (NoteBox): typing `[[` lists papers (this paper, read
// workspaces, queued read-next papers) and global domain terms; ↑/↓ choose, Enter / Tab insert `[[target]]`.
// Candidates come from the open paper's knowledge store plus, once per session, the global term dictionary and the
// workspace list (failures are ignored: completion just offers what is known locally).
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { api } from '../../api/client';
import { useKnowledgeStore } from '../../store/knowledgeStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { applyWikilinkCompletion, findWikilinkQuery, rankCandidates } from '../../utils/wikilinks';
import { GrowingText } from '../boxes/GrowingText';
import { inputStyle } from './styles';

export interface WikilinkCandidate {
  label: string;
  kind: 'paper' | 'term';
}

let remoteCandidates: WikilinkCandidate[] | null = null;
let remoteLoading: Promise<void> | null = null;

/** Forget cached global candidates (tests). */
export function resetWikilinkCandidateCache() {
  remoteCandidates = null;
  remoteLoading = null;
}

function loadRemote(): Promise<void> {
  remoteLoading ??= (async () => {
    const out: WikilinkCandidate[] = [];
    const [dict, ws] = await Promise.allSettled([api.getGlobalDictionary({ kind: 'domain_term' }), api.listWorkspaces()]);
    if (dict.status === 'fulfilled') {
      for (const { entry } of dict.value?.items ?? []) if (entry.kind === 'domain_term') out.push({ label: entry.canonicalTerm, kind: 'term' });
    }
    if (ws.status === 'fulfilled') {
      for (const w of ws.value?.workspaces ?? []) out.push({ label: w.paper?.title || w.title, kind: 'paper' });
    }
    remoteCandidates = out;
  })();
  return remoteLoading;
}

export function useWikilinkCandidates(active: boolean): WikilinkCandidate[] {
  const paperItems = useKnowledgeStore((s) => s.paperItems);
  const readNext = useKnowledgeStore((s) => s.readNext);
  const paperTitle = useWorkspaceStore((s) => s.snapshot?.workspace.paper?.title ?? null);
  const [remote, setRemote] = useState<WikilinkCandidate[]>(remoteCandidates ?? []);
  useEffect(() => {
    if (!active || remoteCandidates) return;
    let alive = true;
    void loadRemote().then(() => alive && setRemote(remoteCandidates ?? []));
    return () => {
      alive = false;
    };
  }, [active]);
  return useMemo(() => {
    const local: WikilinkCandidate[] = [];
    if (paperTitle) local.push({ label: paperTitle, kind: 'paper' });
    for (const { entry } of paperItems) if (entry.kind === 'domain_term') local.push({ label: entry.canonicalTerm, kind: 'term' });
    for (const item of readNext) if (item.kind === 'paper') local.push({ label: item.paper?.meta.title || item.label, kind: 'paper' });
    return [...local, ...remote];
  }, [paperItems, readNext, paperTitle, remote]);
}

export interface WikilinkTextareaProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  onCancel?: () => void;
  placeholder?: string;
  ariaLabel: string;
  autoFocus?: boolean;
  rows?: number;
  style?: CSSProperties;
  onBlur?: () => void;
  /** As high as what is in it. */
  grows?: boolean;
}

export function WikilinkTextarea({ value, onChange, onSubmit, onCancel, placeholder, ariaLabel, autoFocus, rows = 3, style, onBlur, grows = false }: WikilinkTextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const query = caret == null ? null : findWikilinkQuery(value, caret);
  const candidates = useWikilinkCandidates(query !== null);
  const options = useMemo(() => (query ? rankCandidates(candidates, query.query, 8) : []), [candidates, query?.query]) as WikilinkCandidate[];
  const open = query !== null && options.length > 0;

  useEffect(() => setActive(0), [query?.query]);

  const syncCaret = () => setCaret(ref.current?.selectionStart ?? null);

  const choose = (c: WikilinkCandidate) => {
    if (!query || caret == null) return;
    const next = applyWikilinkCompletion(value, query.start, caret, c.label);
    onChange(next.text);
    setCaret(null);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
      setCaret(next.caret);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        choose(options[active] ?? options[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation(); // the dialog it may be in stays open
        setCaret(null);
        return;
      }
    }
    if (e.key === 'Escape' && onCancel) {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && onSubmit) {
      e.preventDefault();
      onSubmit();
    }
  };

  const write = (text: string) => {
    onChange(text);
    syncCaret();
  };
  const field = {
    ref,
    'aria-label': ariaLabel,
    autoFocus,
    value,
    placeholder,
    onKeyDown,
    onKeyUp: syncCaret,
    onClick: syncCaret,
    onBlur: () => {
      setTimeout(() => setCaret(null), 120);
      onBlur?.();
    },
  };

  return (
    <div style={{ position: 'relative' }} className={grows ? undefined : 'nodrag nowheel'}>
      {grows ? <GrowingText {...field} onChange={write} /> : <textarea {...field} rows={rows} onChange={(e) => write(e.target.value)} style={{ ...inputStyle, resize: 'vertical', ...style }} />}
      {open ? (
        <ul
          role="listbox"
          aria-label="双链补全"
          className="mx-pop-in"
          onMouseDown={(e) => e.preventDefault()}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: '100%',
            zIndex: 30,
            margin: '4px 0 0',
            padding: 4,
            listStyle: 'none',
            borderRadius: 'var(--sk-radius-input)',
            background: 'var(--sk-card)',
            border: '0.5px solid var(--sk-border)',
            boxShadow: 'var(--sk-shadow-pill)',
            maxHeight: 220,
            overflowY: 'auto',
          }}
        >
          {options.map((c, i) => (
            <li
              key={`${c.kind}:${c.label}`}
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(c)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 8px',
                borderRadius: 'var(--sk-radius-list-icon)',
                background: i === active ? 'var(--sk-blue-surface)' : 'transparent',
                color: 'var(--sk-ink)',
                fontSize: 'var(--sk-font-caption)',
                cursor: 'pointer',
              }}
            >
              <span
                style={{
                  flex: 'none',
                  fontSize: 'var(--sk-font-mini)',
                  fontWeight: 'var(--sk-weight-mini)',
                  color: c.kind === 'term' ? 'var(--sk-teal-text)' : 'var(--sk-purple-text)',
                }}
              >
                {c.kind === 'term' ? '术语' : '论文'}
              </span>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
