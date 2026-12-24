// What became of 让 AI 找联系, at the top right of the canvas area.
import { Loader2 } from 'lucide-react';
import { RELATION_TYPES } from '../../../shared/types';
import { forgetFoundLinks, useFindingLinks } from '../../store/findingLinks';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { LINK_STYLES } from '../../views/links';
import { Notice } from './controls';
import { NoticeCard } from './NoticeCard';

export function LinksFound() {
  const id = useWorkspaceStore((s) => s.snapshot?.workspace.id ?? '');
  const now = useFindingLinks((all) => all[id]);
  if (!now) return null;
  const { isRunning, found, error } = now;
  const kinds = RELATION_TYPES.flatMap((kind) => ((n) => (n ? [{ kind, n }] : []))(found.filter((k) => k === kind).length));
  const title = isRunning ? '正在找卡片之间的联系' : error ? '没能找联系' : found.length ? `找到 ${found.length} 条联系` : '没有找到新的联系';
  return (
    <NoticeCard
      name="找联系"
      title={isRunning ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><Loader2 size={14} className="mx-spin" color="var(--sk-primary)" aria-hidden />{title}</span> : title}
      close={isRunning ? null : { label: '关闭提示', act: () => forgetFoundLinks(id) }}
    >
      {kinds.length ? (
        <ul className="sk-text-caption" style={{ listStyle: 'none', margin: 0, padding: '0 0 4px', display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
          {kinds.map(({ kind, n }) => <li key={kind} style={{ color: LINK_STYLES[kind].text }}>{LINK_STYLES[kind].label} {n}</li>)}
        </ul>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </NoticeCard>
  );
}
