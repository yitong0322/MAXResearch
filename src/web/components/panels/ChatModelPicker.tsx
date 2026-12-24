// Which model the chat answers with, in its header: what answers now in short (「Codex · GPT-X」), and a menu of the
// same accounts and models the settings offer (utils/modelChoices), one group per account, with 「跟随设置」 first to
// follow 追问与演示 again. Where the account chosen cannot be used now, what answers instead is shown with a mark, and why
// on hover. The menu is the app's ContextMenu.
import { useEffect, useRef } from 'react';
import { ChevronDown, TriangleAlert } from 'lucide-react';
import type { TierRoute } from '../../../shared/types';
import { chooseChatModel, loadChatModel, useChatModelNow } from '../../store/chatModel';
import { accountName, choiceValue, modelName, modelsOf, routeText, usable } from '../../utils/modelChoices';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';

export interface ChatModelPickerProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

export function ChatModelPicker({ open, onOpenChange }: ChatModelPickerProps) {
  const now = useChatModelNow();
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void loadChatModel();
  }, []);

  // still reading the accounts: the button holds its place, so the row does not shift when they come
  if (!now)
    return (
      <button type="button" className="mx-chat-model" disabled aria-label={'问 AI 用的模型：正在看有哪些模型…'}>
        <span className="mx-chat-model-text">{'正在看有哪些模型…'}</span>
      </button>
    );
  const { providers, route, following, unusable } = now;
  const text = route ? routeText(providers, route) : '没有可用的模型';
  const strong = now.strong ? routeText(providers, now.strong) : null;
  const title = unusable
    ? `选的 ${routeText(providers, unusable)} 现在用不了，先用「追问与演示」的 ${text}`
    : following
      ? `问 AI 用的模型：跟随设置里「追问与演示」的 ${text}`
      : `问 AI 用的模型：${text}`;

  const pick = (choice: TierRoute | null) => void chooseChatModel(choice).catch(() => undefined); // put back as it was
  const chosen = following ? null : (unusable ?? route);
  const items: ContextMenuItem[] = [
    { label: strong ? `跟随设置（${strong}）` : '跟随设置', checked: following, onSelect: () => pick(null) },
    ...providers.filter(usable).flatMap((p) =>
      modelsOf(p).map((m) => ({
        label: modelName(m),
        group: accountName(p),
        checked: !!chosen && choiceValue(chosen.provider, chosen.model) === choiceValue(p.id, m.id),
        onSelect: () => pick({ provider: p.id, model: m.id }),
      })),
    ),
  ];
  const at = button.current?.getBoundingClientRect();

  return (
    <>
      <button
        ref={button}
        type="button"
        className="mx-chat-model sk-pressable"
        aria-label={`问 AI 用的模型：${text}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title}
        data-fell-back={unusable ? 'true' : undefined}
        onClick={() => onOpenChange(!open)}
      >
        {unusable ? <TriangleAlert size={12} aria-hidden style={{ flex: 'none', color: 'var(--sk-warning-solid)' }} /> : null}
        <span className="mx-chat-model-text">{text}</span>
        <ChevronDown size={12} aria-hidden style={{ flex: 'none' }} />
      </button>
      {open && at ? <ContextMenu x={at.left} y={at.top - 4} above items={items} onClose={() => onOpenChange(false)} /> : null}
    </>
  );
}
