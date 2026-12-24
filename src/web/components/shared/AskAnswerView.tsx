// An answer of 问 AI: a sentence for each thing the paper says, each with the pages it comes from (a press shows the
// page with those words lit); apart, under 论文外补充, what the paper does not say. In the drawer of 问 AI and in a question
// card pinned from it.
import { sourcesOf, type AskAnswer, type AskScope, type AskSource } from '../../../shared/ask';
import { showSource } from '../../store/askAi';
import { MarkdownView } from './MarkdownView';
import './ask.css';

/** `onShown`: after a source was shown. */
export function AskAnswerView({ answer, scope, onShown }: { answer: AskAnswer; scope: AskScope; onShown?: (source: AskSource) => void }) {
  const { said, outside } = answer;
  return (
    <div className="mx-ask-answer">
      {said.length ? (
        <ul className="mx-ask-said" aria-label="论文里的回答">
          {said.map(({ text, from }, i) => (
            <li key={i}>
              <MarkdownView inline source={text} />
              {sourcesOf(from, answer, scope).map((source) => {
                const page = source.excerpts[0].page;
                return (
                  <button
                    key={source.key}
                    type="button"
                    className="mx-ask-source nodrag"
                    title={page === null ? '到原文里这句话的出处' : `看原文第 ${page} 页，亮出这句话的出处`}
                    onClick={(e) => {
                      e.stopPropagation();
                      showSource(source);
                      onShown?.(source);
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    {source.label}
                  </button>
                );
              })}
            </li>
          ))}
        </ul>
      ) : null}
      {outside.length ? (
        <div className="mx-ask-outside">
          <div className="mx-ask-outside-head" title="论文里没有讲到，是 AI 自己补充的">论文外补充</div>
          <ul aria-label="论文外补充">
            {outside.map((text, i) => (
              <li key={i}>
                <MarkdownView inline source={text} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
