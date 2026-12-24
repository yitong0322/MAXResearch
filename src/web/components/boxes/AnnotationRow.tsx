// What the user wrote to some words of the paper, under those words. Double-click to change it.
import { PencilLine, X } from 'lucide-react';
import { useEffect, useRef, type CSSProperties } from 'react';
import type { NoteBox } from '../../../shared/types';
import { asPointed, useIsLit } from '../../store/selected';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { WikilinkTextarea } from '../reading/WikilinkTextarea';
import { WikiMarkdown } from '../reading/WikiMarkdown';
import { familyVar } from '../shared/colors';
import { useNoteDraft } from './NoteBlock';

export function AnnotationRow({ box }: { box: NoteBox }) {
  const { id, payload: { markdownContent, colorTheme: color } } = box;
  const { draft, setDraft, leave, write } = useNoteDraft(box, 'original');
  const ref = useRef<HTMLDivElement>(null);
  const lit = useIsLit(id);
  const picked = useWorkspaceStore((s) => s.ui.selectedBoxIds.includes(id));
  useEffect(() => {
    if (picked) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [picked]);
  return (
    <div
      ref={ref}
      className="mx-annotation"
      data-annotation-id={id}
      data-lit={lit}
      style={{ background: familyVar(color, 'surface'), '--mx-tone-text': familyVar(color, 'text'), '--mx-lit': familyVar(color, 'solid') } as CSSProperties}
      onDoubleClick={write}
      {...asPointed(id)}
    >
      <PencilLine size={13} aria-hidden />
      {draft !== null ? (
        <WikilinkTextarea grows ariaLabel="编辑批注" autoFocus value={draft} onChange={setDraft} onSubmit={leave} onCancel={leave} onBlur={leave} placeholder="写点什么…支持 Markdown、$公式$，输入 [[ 链接论文或术语" />
      ) : markdownContent.trim() ? (
        <WikiMarkdown source={markdownContent} />
      ) : (
        <div className="mx-quiet">双击开始写</div>
      )}
      <button type="button" aria-label="删除批注" title="删除批注" onClick={() => useWorkspaceStore.getState().removeBoxes([id])}>
        <X size={13} aria-hidden />
      </button>
    </div>
  );
}
