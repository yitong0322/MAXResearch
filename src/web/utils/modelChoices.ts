// The models one can choose, as the settings (ModelSettingsModal) and the chat's own picker (ChatModelPicker) offer them:
// the same accounts, in the same order, with the same names.
import type { ModelOption, ModelProviderStatus, ModelSettings, ModelTier, ProviderId, TierRoute } from '../../shared/types';

export interface TierChoice {
  value: string; // `${provider}|${model}`
  text: string; // `${account} · ${model}`
}

export const choiceValue = (provider: ProviderId, model: string) => `${provider}|${model}`;

export function parseChoice(value: string): TierRoute {
  const at = value.indexOf('|');
  return { provider: value.slice(0, at) as ProviderId, model: value.slice(at + 1) };
}

export const usable = (p: ModelProviderStatus) => p.available || p.configured;

/** An account's name. */
export const accountName = (p: Pick<ModelProviderStatus, 'id' | 'label'>) => p.label;
/** A model's name; '' is the account's own default. */
export const modelName = (m: ModelOption) => (m.id === '' ? '默认型号' : m.label);

export function modelsOf(p: ModelProviderStatus): ModelOption[] {
  return p.models?.length ? p.models : [{ id: '', label: '默认型号' }];
}

/** The route a tier runs now: its saved route, else the first usable account (the order automatic routing tries). */
export function effectiveRoute(providers: ModelProviderStatus[], route: TierRoute | null, tier: ModelTier): TierRoute | null {
  const p = route ? providers.find((x) => x.id === route.provider) : providers.find(usable);
  if (!p) return route;
  return { provider: p.id, model: route?.model || p.defaultModels?.[tier] || '' };
}

/** Every model of every usable account, plus the current route when it is not among them. */
export function tierChoices(providers: ModelProviderStatus[], current: TierRoute | null): TierChoice[] {
  const out: TierChoice[] = [];
  for (const p of providers) {
    const isCurrent = current?.provider === p.id;
    if (!usable(p) && !isCurrent) continue;
    const models = modelsOf(p);
    const extra = isCurrent && !models.some((m) => m.id === current.model) ? [{ id: current.model, label: current.model || '默认型号' }] : [];
    for (const m of [...models, ...extra]) {
      out.push({ value: choiceValue(p.id, m.id), text: `${accountName(p)} · ${modelName(m)}${usable(p) ? '' : '（未找到）'}` });
    }
  }
  return out;
}

/** A route in short, as the picker shows it: 「Codex · GPT-X」. */
export function routeText(providers: ModelProviderStatus[], route: TierRoute): string {
  const p = providers.find((x) => x.id === route.provider);
  const model = p ? modelsOf(p).find((m) => m.id === route.model) : undefined;
  return `${p ? accountName(p) : route.provider} · ${model ? modelName(model) : route.model || '默认型号'}`;
}

/** What answers the chat now: the route chosen for it while its account can be used, else 追问与演示's. */
export interface ChatModelNow {
  /** What answers; null when no account can be used. */
  route: TierRoute | null;
  /** Nothing is chosen: it is 追问与演示's. */
  following: boolean;
  /** What was chosen, when its account cannot be used now (then `route` is 追问与演示's). */
  unusable: TierRoute | null;
  /** Whether what answers takes pictures. */
  images: boolean;
  /** What 追问与演示 runs, which the chat follows when nothing is chosen. */
  strong: TierRoute | null;
}

export function chatModelNow(providers: ModelProviderStatus[], settings: Pick<ModelSettings, 'tiers' | 'chat'>): ChatModelNow {
  const strong = effectiveRoute(providers, settings.tiers.strong, 'strong');
  const chosen = settings.chat ?? null;
  const works = chosen && providers.find((p) => p.id === chosen.provider)?.available;
  const route = works ? { provider: chosen.provider, model: chosen.model || providers.find((p) => p.id === chosen.provider)?.defaultModels?.strong || '' } : strong;
  const images = !!route && providers.find((p) => p.id === route.provider)?.images === true;
  return { route, following: !chosen, unusable: chosen && !works ? chosen : null, images, strong };
}
