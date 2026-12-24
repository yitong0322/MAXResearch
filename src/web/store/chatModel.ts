// Which model the chat answers with (问 AI 用的模型), as its picker and the settings both show it: the accounts and the
// saved settings, read from the server when the chat opens, and the choice, saved at once. A choice made in the
// settings is told here too, so both places say the same.
import { create } from 'zustand';
import type { ModelProviderStatus, ModelSettings, TierRoute } from '../../shared/types';
import { api } from '../api/client';
import { chatModelNow, type ChatModelNow } from '../utils/modelChoices';

interface ChatModelState {
  providers: ModelProviderStatus[];
  /** Null until read. */
  settings: ModelSettings | null;
}

export const useChatModel = create<ChatModelState>()(() => ({ providers: [], settings: null }));

let reading: Promise<void> | null = null;

/** Reads the accounts and the settings, once at a time; a failure leaves what was known. */
export function loadChatModel(): Promise<void> {
  // asked at once; a call that throws at once, or answers nothing, is a failure like any other
  if (reading) return reading;
  const now = (async () => {
    try {
      const { providers, settings } = await api.modelStatus();
      useChatModel.setState({ providers, settings });
    } catch {
      // what was known stays
    }
  })();
  reading = now;
  // let go of once done, also where it failed before it was kept
  void now.finally(() => {
    if (reading === now) reading = null;
  });
  return now;
}

/** What the settings dialog read or saved: the picker says the same. */
export const tellChatModel = (providers: ModelProviderStatus[] | null, settings: ModelSettings): void =>
  useChatModel.setState((s) => ({ providers: providers ?? s.providers, settings }));

/** Saves the chat's model; null: follow 追问与演示 again. Shown at once, put back if it was not saved. */
export async function chooseChatModel(route: TierRoute | null): Promise<void> {
  const before = useChatModel.getState().settings;
  if (before) useChatModel.setState({ settings: { ...before, chat: route } });
  try {
    const { settings } = await api.updateModelSettings({ chat: route });
    useChatModel.setState({ settings });
  } catch (e) {
    useChatModel.setState({ settings: before });
    throw e;
  }
}

/** What answers the chat now; null until the settings are read. */
export function useChatModelNow(): (ChatModelNow & { providers: ModelProviderStatus[] }) | null {
  const providers = useChatModel((s) => s.providers);
  const settings = useChatModel((s) => s.settings);
  return settings ? { ...chatModelNow(providers, settings), providers } : null;
}
