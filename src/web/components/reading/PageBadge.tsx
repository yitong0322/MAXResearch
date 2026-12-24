// "P.4": leads to that page of the file.
import { goToPage } from '../../store/uncover';
import { useWorkspaceStore } from '../../store/workspaceStore';

export function PageBadge({ sourceId, page }: { sourceId: string; page: number }) {
  const onCanvas = useWorkspaceStore((s) => s.snapshot?.workspace.view === 'read');
  return (
    <button
      type="button"
      className="mx-page-badge nodrag sk-pressable"
      aria-label={`查看原文 P.${page}`}
      title={onCanvas ? `到第 ${page} 页` : `在右侧查看原文第 ${page} 页`}
      onClick={(e) => {
        e.stopPropagation();
        goToPage(sourceId, page);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      P.{page}
    </button>
  );
}
