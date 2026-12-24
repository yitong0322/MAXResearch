// The settings (⌘,). First the models:
// each tier's model is picked from a list (saved and tried at once), then the accounts: the local apps, OpenRouter
// sign-in, and API keys (folded away; only the last 4 characters of a key are ever shown). Then the backups
// (BackupSection).
//
// OpenRouter PKCE: the browser makes a code_verifier, keeps it in sessionStorage, and sends the user to
// openrouter.ai/auth with the S256 challenge. OpenRouter returns to this page with ?code=…; App calls
// completeOpenRouterAuthIfReturning() which posts { code, codeVerifier } to the server, which stores the key.
import { useCallback, useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { CheckCircle2, ChevronRight, CircleDashed, LoaderCircle, RefreshCw, X, XCircle } from 'lucide-react';
import type { ModelProviderStatus, ModelSettings, ModelTier, ProviderId, TierRoute } from '../../../shared/types';
import { choiceValue, effectiveRoute, parseChoice, routeText, tierChoices } from '../../utils/modelChoices';
import { redactKey } from '../../../shared/factories';
import { api } from '../../api/client';
import { GlassSurface } from '../ui/GlassSurface';
import { BackupSection } from './BackupSection';
import { tellChatModel } from '../../store/chatModel';

const VERIFIER_KEY = 'maxresearch.openrouter.codeVerifier';
const OPENROUTER_AUTH_URL = 'https://openrouter.ai/auth';

const KEY_PROVIDERS: { id: ProviderId; label: string }[] = [
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'gemini', label: 'Google Gemini' },
  { id: 'deepseek', label: 'DeepSeek' },
];

/** Each tier is named by what it is used for; the details are in the hover hint. */
const TIER_LABELS: Record<ModelTier, { title: string; hint: string }> = {
  fast: { title: '导入拆解', hint: '论证骨架、每张卡片的一句话和要点、收词典、Minimal 微解' },
  strong: { title: '追问与演示', hint: '深度追问、Baseline 对比、互动演示代码、找卡片之间的联系' },
};

const LOCAL_APPS: ProviderId[] = ['claude-cli', 'codex-cli', 'antigravity-cli'];
const REASON_MAX = 240;

// ---------------------------------------------------------------------------
// Choices (shared with the chat's picker: utils/modelChoices.ts)
// ---------------------------------------------------------------------------

export { effectiveRoute, tierChoices, type TierChoice } from '../../utils/modelChoices';

const shortReason = (text: string) => (text.length > REASON_MAX ? `${text.slice(0, REASON_MAX)}…` : text);

/** One plain sentence for why a model could not be used; the tool's own words go in the hover hint. */
export function plainModelError(raw: string): string {
  if (/(usage limit|rate limit|quota|\b429\b|too many requests)/i.test(raw)) return '用量到上限了，过一会儿再试，或换一个型号。';
  if (/model[^\n]*(not supported|not found|does not exist|invalid|unknown|not available)|(recogni[sz]e|unknown|invalid|unsupported)[^\n]*model|not_found_error|model_not_found/i.test(raw)) {
    return '这个账号用不了这个型号，换一个试试。';
  }
  if (/(authenticat|oauth|log ?in|unauthori[sz]ed|\b401\b|\b403\b|api key|expired)/i.test(raw)) return '登录过期了，重新登录后再试。';
  if (/(ECONNREFUSED|ENOTFOUND|ETIMEDOUT|timed out|timeout|fetch failed|network|request failed)/i.test(raw)) return '连不上，检查网络或服务是否在运行。';
  return '试用失败了，原因见鼠标停留提示。';
}

// ---------------------------------------------------------------------------
// PKCE helpers
// ---------------------------------------------------------------------------

function base64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function createCodeVerifier(): string {
  const bytes = new Uint8Array(48);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

export async function codeChallengeS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

/** The page OpenRouter sends the user back to (this page without query/hash). */
function callbackUrl(): string {
  return window.location.origin + window.location.pathname;
}

export async function startOpenRouterAuth(): Promise<void> {
  const verifier = createCodeVerifier();
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  const challenge = await codeChallengeS256(verifier);
  const url = `${OPENROUTER_AUTH_URL}?callback_url=${encodeURIComponent(callbackUrl())}&code_challenge=${encodeURIComponent(
    challenge,
  )}&code_challenge_method=S256`;
  window.location.assign(url);
}

/**
 * If the page was opened by the OpenRouter redirect (?code=…), exchange the code for a key on the server and
 * remove the code from the address bar. Returns true when an exchange happened.
 */
export async function completeOpenRouterAuthIfReturning(): Promise<boolean> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const verifier = sessionStorage.getItem(VERIFIER_KEY);
  if (!code || !verifier) return false;
  sessionStorage.removeItem(VERIFIER_KEY);
  params.delete('code');
  const rest = params.toString();
  window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
  await api.exchangeOpenRouter({ code, codeVerifier: verifier });
  return true;
}

/** Display form of a key: the server already redacts, this guarantees it even if it did not. */
export function displayKey(key: string | undefined): string | undefined {
  if (!key) return undefined;
  return key.startsWith('****') ? key : redactKey(key);
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export interface ModelSettingsModalProps {
  open: boolean;
  onClose: () => void;
  /** Message to show on open, e.g. the result of a returning OpenRouter sign-in. */
  notice?: { tone: 'ok' | 'error'; text: string } | null;
}

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; providers: ModelProviderStatus[]; settings: ModelSettings };

/** A row of models: the two tiers, and the chat's own. */
type Route = ModelTier | 'chat';

/** What happened to a tier's last choice: being saved and tried, works, or fails and why. */
type TierCheck = { state: 'idle' } | { state: 'checking' } | { state: 'ok' } | { state: 'error'; reason: string; detail: string };

const hasSavedKey = (s: ModelSettings) => KEY_PROVIDERS.some(({ id }) => Boolean(s.providers[id]?.apiKey)) || Boolean(s.providers.ollama);

export function ModelSettingsModal({ open, onClose, notice }: ModelSettingsModalProps) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [keyDrafts, setKeyDrafts] = useState<Partial<Record<ProviderId, string>>>({});
  const [ollamaUrl, setOllamaUrl] = useState('');
  const [keysOpen, setKeysOpen] = useState(false);
  const [checks, setChecks] = useState<Record<Route, TierCheck>>({ fast: { state: 'idle' }, strong: { state: 'idle' }, chat: { state: 'idle' } });
  const [busy, setBusy] = useState(false);
  /** Bumped on every choice, so the answer to an older try does not overwrite a newer one. */
  const attempt = useRef<Record<Route, number>>({ fast: 0, strong: 0, chat: 0 });

  const refresh = useCallback(async (first = false) => {
    setLoad({ state: 'loading' });
    try {
      const { providers, settings } = await api.modelStatus();
      setLoad({ state: 'ready', providers, settings });
      tellChatModel(providers, settings);
      setOllamaUrl(settings.providers.ollama?.baseUrl ?? '');
      if (first) setKeysOpen(hasSavedKey(settings));
    } catch (e) {
      setLoad({ state: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setMessage(notice ?? null);
    setKeyDrafts({});
    setChecks({ fast: { state: 'idle' }, strong: { state: 'idle' }, chat: { state: 'idle' } });
    void refresh(true);
  }, [open, notice, refresh]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await fn();
      if (text) setMessage({ tone: 'ok', text });
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const saveKey = (id: ProviderId) =>
    run(async () => {
      const apiKey = keyDrafts[id]?.trim();
      if (!apiKey) return;
      await api.updateModelSettings({ providers: { [id]: { apiKey } } });
      setKeyDrafts((d) => ({ ...d, [id]: '' }));
      void refresh();
      return '已保存，密钥只存在本机。';
    });

  const removeKey = (id: ProviderId) =>
    run(async () => {
      await api.updateModelSettings({ providers: { [id]: null } });
      void refresh();
      return '已移除。';
    });

  const saveOllama = () =>
    run(async () => {
      await api.updateModelSettings({ providers: { ollama: ollamaUrl.trim() ? { baseUrl: ollamaUrl.trim() } : null } });
      void refresh();
      return '已保存 Ollama 地址。';
    });

  /** Save a tier's new route, then try it once so a model the account cannot use shows up here, not at import. The
   * chat's row: '' follows 追问与演示 again (nothing to try). */
  const choose = async (tier: Route, value: string) => {
    const route = value ? parseChoice(value) : null;
    const mine = ++attempt.current[tier];
    const set = (check: TierCheck) => {
      if (attempt.current[tier] === mine) setChecks((c) => ({ ...c, [tier]: check }));
    };
    const withRoute = (r: TierRoute | null) =>
      setLoad((l) =>
        l.state === 'ready' ? { ...l, settings: tier === 'chat' ? { ...l.settings, chat: r } : { ...l.settings, tiers: { ...l.settings.tiers, [tier]: r } } } : l,
      );
    const before = (tier === 'chat' ? settings?.chat : settings?.tiers[tier]) ?? null;
    set({ state: 'checking' });
    withRoute(route); // the list shows the new choice at once, not only after the save comes back
    try {
      const saved = await api.updateModelSettings(tier === 'chat' ? { chat: route } : { tiers: { [tier]: route } });
      tellChatModel(null, saved.settings); // the chat's picker says the same
    } catch (e) {
      if (attempt.current[tier] === mine) withRoute(before);
      set({ state: 'error', reason: '没保存上，再选一次试试。', detail: shortReason(e instanceof Error ? e.message : String(e)) });
      return;
    }
    if (tier === 'chat' && !route) return set({ state: 'idle' });
    try {
      await api.testModel(tier === 'chat' ? { tier: 'strong', route: 'chat' } : { tier });
      set({ state: 'ok' });
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      set({ state: 'error', reason: `用不了：${plainModelError(raw)}`, detail: shortReason(raw) });
    }
  };

  const providers = load.state === 'ready' ? load.providers : [];
  const settings = load.state === 'ready' ? load.settings : null;

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        display: 'grid',
        placeItems: 'center',
        background: 'rgb(var(--sk-shadow-rgb) / 0.16)',
      }}
    >
      <GlassSurface
        solid
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        style={{ width: 'min(560px, calc(100vw - 32px))', maxHeight: '86vh', overflowY: 'auto', padding: 24, boxSizing: 'border-box' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 20 }}>
          <h2 className="sk-text-number" style={{ margin: 0, flex: 1, color: 'var(--sk-ink)' }}>
            设置
          </h2>
          <IconButton label="重新检测" onClick={() => void refresh()} disabled={load.state === 'loading'}>
            <RefreshCw size={16} />
          </IconButton>
          <IconButton label="关闭" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>

        {message ? (
          <div
            role={message.tone === 'error' ? 'alert' : 'status'}
            className="sk-text-caption"
            style={{
              padding: '10px 12px',
              marginBottom: 12,
              borderRadius: 'var(--sk-radius-input)',
              background: message.tone === 'error' ? 'var(--sk-red-surface)' : 'var(--sk-green-surface)',
              color: message.tone === 'error' ? 'var(--sk-danger)' : 'var(--sk-success)',
            }}
          >
            {message.text}
          </div>
        ) : null}

        {load.state === 'loading' ? (
          <p className="sk-text-caption" style={{ color: 'var(--sk-ink2)' }}>
            正在检测…
          </p>
        ) : null}
        {load.state === 'error' ? (
          <p role="alert" className="sk-text-caption" style={{ color: 'var(--sk-danger)' }}>
            读取模型状态失败：{load.message}
          </p>
        ) : null}

        {load.state === 'ready' && settings ? (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 28 }}>
              {(['fast', 'strong'] as const).map((tier) => {
                const current = effectiveRoute(providers, settings.tiers[tier], tier);
                const choices = tierChoices(providers, current);
                const check = checks[tier];
                const name = TIER_LABELS[tier].title;
                return (
                  <div key={tier}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <label
                        htmlFor={`model-tier-${tier}`}
                        title={TIER_LABELS[tier].hint}
                        className="sk-text-body"
                        style={{ width: 88, flex: 'none', color: 'var(--sk-ink)' }}
                      >
                        {name}
                      </label>
                      <select
                        id={`model-tier-${tier}`}
                        aria-label={`${name}用的模型`}
                        value={current ? choiceValue(current.provider, current.model) : ''}
                        disabled={!choices.length}
                        onChange={(e) => void choose(tier, e.target.value)}
                        className="sk-text-caption"
                        style={{ ...inputStyle, flex: 1, cursor: choices.length ? 'pointer' : 'default' }}
                      >
                        {choices.length ? (
                          choices.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.text}
                            </option>
                          ))
                        ) : (
                          <option value="">没有可用的模型</option>
                        )}
                      </select>
                    </div>
                    <TierCheckLine check={check} />
                  </div>
                );
              })}
              <ChatRow providers={providers} settings={settings} check={checks.chat} onChoose={(value) => void choose('chat', value)} />
            </div>

            <section aria-labelledby="model-accounts-title">
              <h3 id="model-accounts-title" className="sk-text-tag" style={{ margin: '0 0 4px', color: 'var(--sk-ink2)' }}>
                账号
              </h3>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {LOCAL_APPS.map((id) => {
                  const p = providers.find((x) => x.id === id);
                  if (!p) return null;
                  const signedOut = p.signedIn === false;
                  return (
                    <AccountRow key={id} name={p.label} ok={p.available}>
                      <span
                        className="sk-text-caption"
                        title={
                          p.available
                            ? undefined
                            : signedOut
                              ? '在终端里运行 antigravity 登录后，点右上角重新检测'
                              : '装好并登录后，点右上角重新检测'
                        }
                        style={{ color: 'var(--sk-ink2)' }}
                      >
                        {p.available ? '已安装' : signedOut ? '未登录' : '未找到'}
                      </span>
                    </AccountRow>
                  );
                })}
                <AccountRow name="OpenRouter" ok={Boolean(settings.providers.openrouter?.apiKey)}>
                  {settings.providers.openrouter?.apiKey ? (
                    <span className="sk-text-caption" style={{ color: 'var(--sk-ink2)' }}>
                      已连接
                    </span>
                  ) : (
                    <PlainButton
                      disabled={busy}
                      title="一次授权，Claude、GPT、Gemini、DeepSeek 都能用"
                      onClick={() => void run(async () => startOpenRouterAuth())}
                    >
                      连接
                    </PlainButton>
                  )}
                </AccountRow>
              </ul>

              <button
                type="button"
                aria-expanded={keysOpen}
                aria-controls="model-api-keys"
                onClick={() => setKeysOpen((v) => !v)}
                className="sk-pressable sk-text-caption"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  width: '100%',
                  minHeight: 44,
                  padding: 0,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--sk-ink)',
                  fontFamily: 'inherit',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <ChevronRight
                  size={16}
                  color="var(--sk-ink2)"
                  style={{ transform: keysOpen ? 'rotate(90deg)' : 'none', transition: 'transform 200ms cubic-bezier(0.32, 0.72, 0, 1)' }}
                />
                API Key
              </button>
              {keysOpen ? (
                <div id="model-api-keys" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 0 4px 24px' }}>
                  {KEY_PROVIDERS.map(({ id, label }) => {
                    const saved = displayKey(settings.providers[id]?.apiKey);
                    return (
                      <div key={id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="sk-text-caption" style={{ width: 96, flex: 'none', color: 'var(--sk-ink)' }}>
                          {label}
                        </span>
                        <TextInput
                          type="password"
                          autoComplete="off"
                          aria-label={`${label} API Key`}
                          placeholder={saved ? `已保存 ${saved}` : '粘贴 API Key'}
                          value={keyDrafts[id] ?? ''}
                          onChange={(v) => setKeyDrafts((d) => ({ ...d, [id]: v }))}
                        />
                        <PlainButton disabled={busy || !keyDrafts[id]?.trim()} onClick={() => void saveKey(id)}>
                          保存
                        </PlainButton>
                        {saved ? (
                          <PlainButton disabled={busy} onClick={() => void removeKey(id)}>
                            移除
                          </PlainButton>
                        ) : null}
                      </div>
                    );
                  })}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="sk-text-caption" style={{ width: 96, flex: 'none', color: 'var(--sk-ink)' }}>
                      Ollama 地址
                    </span>
                    <TextInput aria-label="Ollama 地址" placeholder="http://127.0.0.1:11434" value={ollamaUrl} onChange={setOllamaUrl} />
                    <PlainButton disabled={busy} onClick={() => void saveOllama()}>
                      保存
                    </PlainButton>
                  </div>
                </div>
              ) : null}
            </section>
          </>
        ) : null}

        <BackupSection />
      </GlassSurface>
    </div>
  );
}


// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

/** The chat's model, as its picker shows it: 「跟随追问与演示」 first, then every model of the usable accounts. */
function ChatRow({ providers, settings, check, onChoose }: { providers: ModelProviderStatus[]; settings: ModelSettings; check: TierCheck; onChoose: (value: string) => void }) {
  const strong = effectiveRoute(providers, settings.tiers.strong, 'strong');
  const chosen = settings.chat ?? null;
  const choices = tierChoices(providers, chosen);
  const follow = strong ? `跟随「追问与演示」（${routeText(providers, strong)}）` : '跟随「追问与演示」';
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <label htmlFor="model-tier-chat" title="右边对话里回答问题、改画布、总结成卡片" className="sk-text-body" style={{ width: 88, flex: 'none', color: 'var(--sk-ink)' }}>
          问 AI
        </label>
        <select
          id="model-tier-chat"
          aria-label="问 AI用的模型"
          value={chosen ? choiceValue(chosen.provider, chosen.model) : ''}
          onChange={(e) => onChoose(e.target.value)}
          className="sk-text-caption"
          style={{ ...inputStyle, flex: 1, cursor: 'pointer' }}
        >
          <option value="">{follow}</option>
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.text}
            </option>
          ))}
        </select>
      </div>
      <TierCheckLine check={check} />
    </div>
  );
}

const inputStyle = {
  border: '0.5px solid var(--sk-border)',
  borderRadius: 'var(--sk-radius-input)',
  background: 'var(--sk-card)',
  color: 'var(--sk-ink)',
  padding: '8px 10px',
  fontFamily: 'inherit',
  minWidth: 0,
} as const;

function TextInput({
  value,
  onChange,
  ...rest
}: { value: string; onChange: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <input
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="sk-text-caption"
      style={{ ...inputStyle, flex: 1 }}
    />
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="sk-pressable"
      style={{ border: 'none', background: 'transparent', color: 'var(--sk-ink2)', cursor: 'pointer', padding: 6 }}
    >
      {children}
    </button>
  );
}

function PlainButton({ onClick, disabled, title, children }: { onClick: () => void; disabled?: boolean; title?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="sk-pressable sk-text-caption"
      style={{
        border: '0.5px solid var(--sk-border)',
        borderRadius: 'var(--sk-radius-input)',
        padding: '8px 12px',
        fontFamily: 'inherit',
        background: 'var(--sk-card)',
        color: disabled ? 'var(--sk-ink3)' : 'var(--sk-ink)',
        cursor: disabled ? 'default' : 'pointer',
        flex: 'none',
      }}
    >
      {children}
    </button>
  );
}

/** One account in the 账号 list: a found / not found mark, its name, and its state or action on the right. */
function AccountRow({ name, ok, children }: { name: string; ok: boolean; children: ReactNode }) {
  return (
    <li style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44 }}>
      {ok ? <CheckCircle2 size={16} color="var(--sk-success-solid)" aria-hidden /> : <CircleDashed size={16} color="var(--sk-ink2)" aria-hidden />}
      <span className="sk-text-caption" style={{ flex: 1, color: 'var(--sk-ink)' }}>
        {name}
      </span>
      {children}
    </li>
  );
}

/** Under a tier's list after a choice: turning while it is saved and tried, then whether it works and, if not, why. */
function TierCheckLine({ check }: { check: TierCheck }) {
  if (check.state === 'idle') return null;
  const tone = check.state === 'ok' ? 'var(--sk-success)' : check.state === 'error' ? 'var(--sk-danger)' : 'var(--sk-ink2)';
  const icon =
    check.state === 'checking' ? (
      <LoaderCircle size={14} className="mx-spin" aria-hidden />
    ) : check.state === 'ok' ? (
      <CheckCircle2 size={14} color="var(--sk-success-solid)" aria-hidden />
    ) : (
      <XCircle size={14} color="var(--sk-danger-solid)" aria-hidden />
    );
  return (
    <p
      role={check.state === 'error' ? 'alert' : 'status'}
      title={check.state === 'error' ? check.detail : undefined}
      className="sk-text-caption"
      style={{ display: 'flex', alignItems: 'flex-start', gap: 6, margin: '6px 0 0 100px', color: tone, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}
    >
      <span style={{ flex: 'none', display: 'grid', placeItems: 'center', height: '1.5em' }}>{icon}</span>
      <span>{check.state === 'checking' ? '正在试用…' : check.state === 'ok' ? '可以用' : check.reason}</span>
    </p>
  );
}
