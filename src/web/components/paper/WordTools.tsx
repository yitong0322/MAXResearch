// What can be done with words of the paper that are selected or marked, in a row of buttons: beside them on the canvas,
// and in a card or a figure that is opened large.
import { BookPlus, Lightbulb, MessageCircleQuestion, PencilLine, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { asWritten, inSentence, isOnPage, paragraphsIn } from '../../../shared/cardText';
import { newId } from '../../../shared/factories';
import type { HighlightBox, PaperDictionaryItem, Quote } from '../../../shared/types';
import { api } from '../../api/client';
import { useKnowledgeStore } from '../../store/knowledgeStore';
import { useWorkspaceStore, type AnchorRect } from '../../store/workspaceStore';
import { addAbout, addHighlight, type About } from '../shared/boxActions';
import { ActionButton, type Action } from './Action';
import { MarkStyles, useMarkStyle } from './MarkStyles';

const store = () => useWorkspaceStore.getState();

interface WordToolsProps {
  quote: Quote;
  /** The highlight they are, when one has pressed one. */
  highlight?: HighlightBox | null;
  /** Where a note and a question about them go. */
  about: Omit<About, 'highlight'>;
  /** Where they are in the window: what explains them opens there. */
  at(): AnchorRect;
  /** They have been dealt with. */
  onDone(): void;
}

export const DELETE = ['Backspace', 'Delete'];
export const removal = (act: () => void): Action => ({ name: '删除', title: '删除（⌫）', icon: Trash2, bare: true, act });

export const annotating = (quote: Quote, about: About): Action => ({ name: '批注', title: '写一条批注（N）', icon: PencilLine, act: () => void addAbout('note', quote, about) });
const asking = (quote: Quote, about: About): Action => ({ name: '追问', title: '就这几个字提问', icon: MessageCircleQuestion, act: () => void addAbout('qa', quote, about) });

/** The words as the original has them, and what is said around them. */
function readWords(quote: Quote) {
  const { boxes, workspace } = store().snapshot!;
  const said = inSentence(boxes, quote);
  const page = isOnPage(quote) ? quote.page : null;
  const around = said?.sentence ?? (isOnPage(quote) ? `${quote.before ?? ''}${quote.text}${quote.after ?? ''}` : quote.text);
  return { workspaceId: workspace.id, said, page, text: asWritten(boxes, quote).slice(0, 300), around: around.slice(0, 4000) };
}

export function WordTools({ quote, highlight = null, about, at, onDone }: WordToolsProps) {
  const [collected, setCollected] = useState<Collected | null>(null);
  const boxes = useWorkspaceStore((s) => s.snapshot?.boxes);
  const last = useMarkStyle((s) => s.style);
  if (collected) return <InDictionary is={collected} onChange={setCollected} onDone={onDone} />;
  const done = (action: Action): Action => ({
    ...action,
    act: () => {
      onDone();
      action.act();
    },
  });
  const inText = !(isOnPage(quote) && quote.region);
  const said = inText && boxes ? inSentence(boxes, quote) : null;

  const explain = () => {
    const { text, around, page, said: where } = readWords(quote);
    store().openInfoTip({ kind: 'concept', id: newId('tip'), anchor: at(), boxId: where?.box.id ?? null, pageNumber: page, text, contextText: around });
  };
  const assist = () => {
    if (said) store().openInfoTip({ kind: 'sentence', id: newId('tip'), anchor: at(), boxId: said.box.id, paragraphIndex: said.paragraphIndex, sentenceIndex: said.sentenceIndex });
  };
  return (
    <>
      <MarkStyles
        style={highlight ? (highlight.payload.style ?? 'highlight') : last}
        onStyle={(style) => highlight && store().updateBoxPayload<'highlight'>(highlight.id, { style })}
        color={highlight?.payload.color ?? null}
        onColor={(color) => {
          if (highlight) return store().updateBoxPayload<'highlight'>(highlight.id, { color });
          onDone();
          addHighlight(quote, color, last);
        }}
      />
      <hr />
      <ActionButton action={done(annotating(quote, { ...about, highlight }))} />
      <ActionButton action={done(asking(quote, about))} />
      {inText ? (
        <>
          <hr />
          <ActionButton action={{ name: '收词典', title: '收进词典：AI 判断是生词还是术语', icon: BookPlus, act: () => void collect(quote, setCollected) }} />
          <ActionButton action={done({ name: '极简解释', title: '用一两句话解释', icon: Lightbulb, act: explain })} />
          {said?.box.type === 'fold' ? <ActionButton action={done({ name: '单句助读', title: '这一句的中文', icon: Sparkles, act: assist })} /> : null}
        </>
      ) : null}
      {highlight ? (
        <>
          <hr />
          <ActionButton action={done(removal(() => store().removeBoxes([highlight.id])))} />
        </>
      ) : null}
    </>
  );
}

const KIND_LABELS = { language_vocab: '生词', domain_term: '术语', math_symbol: '符号' } as const;

/** What has become of words that go into the dictionary. */
type Collected = { phase: 'busy' } | { phase: 'kept'; item: PaperDictionaryItem } | { phase: 'failed'; message: string };
const failed = (e: unknown): Collected => ({ phase: 'failed', message: e instanceof Error ? e.message : String(e) });

async function collect(quote: Quote, tell: (is: Collected) => void) {
  const { workspaceId, said, page, text, around } = readWords(quote);
  const paragraph = said && paragraphsIn(said.box)[said.paragraphIndex];
  tell({ phase: 'busy' });
  try {
    const { item } = await api.collectDictionary(workspaceId, {
      text,
      contextSentence: around,
      anchor: {
        workspaceId,
        boxId: said?.box.id ?? null,
        paragraphIndex: said?.paragraphIndex ?? null,
        sourceParagraphIndex: paragraph?.sourceParagraphIndex ?? null,
        pageNumber: page ?? paragraph?.pageNumber ?? null,
        quote: around,
      },
    });
    useKnowledgeStore.getState().mergeItems([item], workspaceId);
    tell({ phase: 'kept', item });
  } catch (e) {
    tell(failed(e));
  }
}

/** What the words have been taken for; that can be put right. */
function InDictionary({ is, onChange, onDone }: { is: Collected; onChange(is: Collected): void; onDone(): void }) {
  const entry = is.phase === 'kept' ? is.item.entry : null;
  const other = entry?.kind === 'domain_term' ? 'language_vocab' : 'domain_term';
  const change = async () => {
    if (is.phase !== 'kept') return;
    try {
      const changed = await useKnowledgeStore.getState().updateEntry(is.item.entry.id, { kind: other } as never);
      onChange({ phase: 'kept', item: { ...is.item, entry: changed } });
    } catch (e) {
      onChange(failed(e));
    }
  };
  return (
    <>
      <span role="status" data-failed={is.phase === 'failed'} className={is.phase === 'busy' ? 'mx-shimmer' : undefined}>
        {is.phase === 'busy' ? 'AI 正在判断是生词还是术语…' : is.phase === 'failed' ? `没收进词典：${is.message}` : `已收为${KIND_LABELS[is.item.entry.kind]}`}
      </span>
      {entry && entry.kind !== 'math_symbol' ? <button type="button" onClick={() => void change()}>改为{KIND_LABELS[other]}</button> : null}
      <button type="button" onClick={onDone}>好</button>
    </>
  );
}
