// A note of the user's own: Markdown, formulas, checkboxes, [[links]], in one of the nine colours. Double-click to write.
import { PencilLine } from 'lucide-react';
import { useState, type CSSProperties, type MouseEvent } from 'react';
import { parseWikilinks } from '../../../shared/text';
import type { NoteBox, Quote } from '../../../shared/types';
import { useIsLit } from '../../store/selected';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { WikilinkTextarea } from '../reading/WikilinkTextarea';
import { WikiMarkdown } from '../reading/WikiMarkdown';
import { giveUp, takeFresh } from '../shared/boxActions';
import { familyVar } from '../shared/colors';
import { toggleTaskInMarkdown } from '../shared/markdown';
import { QuoteLine } from './QuoteLine';
import './blocks.css';

/** Writing in a note: what is in the field, none while it is only shown. Left empty by Escape it goes. */
export function useNoteDraft({ id, payload: { markdownContent } }: NoteBox, here: 'canvas' | 'original') {
  const [draft, setDraft] = useState(() => (takeFresh(id, here) ? markdownContent : null));
  const save = () => {
    setDraft(null);
    if (draft !== null && draft !== markdownContent) useWorkspaceStore.getState().updateBoxPayload<'note'>(id, { markdownContent: draft, wikilinks: parseWikilinks(draft) });
  };
  const leave = () => {
    save();
    if (!(draft ?? markdownContent).trim()) giveUp(id);
  };
  return { draft, setDraft, save, leave, write: () => setDraft(markdownContent) };
}

export function NoteBlock({ box, selected, says }: { box: NoteBox; selected: boolean; says?: Quote }) {
  const { id, payload } = box;
  const { markdownContent, colorTheme: color, tags, quote } = payload;
  const lit = useIsLit(id);
  const { draft, setDraft, save, leave, write } = useNoteDraft(box, 'canvas');
  const onContentClick = (e: MouseEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (!(t instanceof HTMLInputElement) || t.type !== 'checkbox' || t.dataset.taskIndex == null) return;
    e.preventDefault();
    e.stopPropagation();
    useWorkspaceStore.getState().updateBoxPayload<'note'>(id, { markdownContent: toggleTaskInMarkdown(markdownContent, Number(t.dataset.taskIndex)) });
  };

  return (
    <div className="mx-block" data-box-type="note" data-box-id={id} data-selected={selected} data-lit={lit} style={{ background: familyVar(color, 'surface'), '--mx-lit': familyVar(color, 'solid') } as CSSProperties}>
      <div className="mx-block-head" style={{ color: familyVar(color, 'text') }}>
        <PencilLine size={13} aria-hidden />
        <span>{quote ? '批注' : '我的笔记'}</span>
        {tags.map((t) => <span key={t} className="mx-block-tag" style={{ background: familyVar(color, 'soft') }}>{t}</span>)}
      </div>
      {says ? <QuoteLine quote={says} color={color} /> : null}
      {draft !== null ? (
        <WikilinkTextarea
          grows
          ariaLabel="编辑笔记"
          autoFocus
          value={draft}
          onChange={setDraft}
          onBlur={save}
          onCancel={leave}
          onSubmit={save}
          placeholder="写点什么…支持 Markdown、$公式$、- [ ] 待办，输入 [[ 链接论文或术语"
        />
      ) : (
        <div
          data-note-content=""
          className={selected ? 'mx-block-text nodrag nopan' : 'mx-block-text'}
          data-readable={selected}
          onDoubleClick={write}
          onClick={onContentClick}
        >
          {markdownContent.trim() ? <WikiMarkdown source={markdownContent} /> : <span style={{ color: familyVar(color, 'text') }}>双击开始写</span>}
        </div>
      )}
    </div>
  );
}
