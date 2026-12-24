// LocalModelGateway: the route-A ModelGatewayAdapter. Picks a transport per tier (fast / strong), stores settings
// (including API keys) only in <dataDir>/model-config.json with mode 0600, and never returns a full key.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ChatRouteNow, ModelGatewayAdapter, ModelSettingsPatch } from '../../shared/adapters';
import { redactKey } from '../../shared/factories';
import type {
  GenerateTextRequest,
  GenerateTextResult,
  ModelOption,
  ModelProviderStatus,
  ModelSettings,
  ModelTier,
  ProviderChannel,
  ProviderCredential,
  ProviderId,
  TierRoute,
} from '../../shared/types';
import { ApiError } from '../http';
import {
  antigravityLabel,
  AntigravityCliTransport,
  ClaudeCliTransport,
  CodexCliTransport,
  defaultCommandRunner,
  detectAntigravity,
  detectCliProviders,
  listAntigravityModels,
  type CommandRunner,
} from './cliProviders';
import {
  AnthropicTransport,
  DEFAULT_BASE_URLS,
  exchangeOpenRouterCode,
  GeminiTransport,
  OpenAiCompatibleTransport,
  type FetchLike,
} from './httpProviders';
import { CLAUDE_CLI_MODELS, fetchProviderModels, readCodexModels } from './modelLists';
import type { ProviderCall, ProviderTransport } from './types';

/** Model used when a tier route leaves `model` empty. Users can override any of these in settings. */
export const DEFAULT_MODELS: Record<ProviderId, Record<ModelTier, string>> = {
  'claude-cli': { fast: 'haiku', strong: 'sonnet' }, // the CLI's own default (often Opus) took >10 min on an interactive demo
  'codex-cli': { fast: '', strong: '' },
  'antigravity-cli': { fast: '', strong: '' }, // the CLI's own default model
  openrouter: { fast: 'openrouter/auto', strong: 'openrouter/auto' },
  anthropic: { fast: 'claude-haiku-5-5', strong: 'claude-opus-5-5' },
  openai: { fast: 'gpt-5-mini', strong: 'gpt-5' },
  gemini: { fast: 'gemini-2.5-flash', strong: 'gemini-2.5-pro' },
  deepseek: { fast: 'deepseek-chat', strong: 'deepseek-reasoner' },
  ollama: { fast: 'llama3.1', strong: 'llama3.1' },
};

const PROVIDER_INFO: Record<ProviderId, { channel: ProviderChannel; label: string }> = {
  'claude-cli': { channel: 'local-subscription', label: 'Claude Code' },
  'codex-cli': { channel: 'local-subscription', label: 'Codex' },
  'antigravity-cli': { channel: 'local-subscription', label: 'Gemini (Antigravity)' },
  openrouter: { channel: 'openrouter', label: 'OpenRouter' },
  anthropic: { channel: 'api-key', label: 'Anthropic' },
  openai: { channel: 'api-key', label: 'OpenAI' },
  gemini: { channel: 'api-key', label: 'Google Gemini' },
  deepseek: { channel: 'api-key', label: 'DeepSeek' },
  ollama: { channel: 'api-key', label: 'Ollama' },
};

/** The accounts that are sent pictures: the ones whose way in takes them (API image blocks, `codex --image`, `claude -p`
 * stream-json). Antigravity's `--print` takes text only; DeepSeek's chat models and most Ollama models see no pictures. */
export const IMAGE_PROVIDERS: ReadonlySet<ProviderId> = new Set(['claude-cli', 'codex-cli', 'openrouter', 'anthropic', 'openai', 'gemini']);

/** Order used to pick a provider automatically when a tier is not configured. */
const AUTO_ORDER: ProviderId[] = ['claude-cli', 'codex-cli', 'antigravity-cli', 'openrouter', 'anthropic', 'openai', 'gemini', 'deepseek', 'ollama'];

export interface LocalModelGatewayOptions {
  /** Directory holding model-config.json (default file: <dataDir>/model-config.json). */
  dataDir: string;
  configPath?: string;
  runCommand?: CommandRunner;
  fetch?: FetchLike;
  /** How long CLI / Ollama detection results are reused. Default 60 s. */
  detectCacheMs?: number;
  /** Where Codex keeps its files (default $CODEX_HOME or ~/.codex): its cached model list is read from there. */
  codexHome?: string;
  /** Where OpenBot keeps its copies of the Antigravity CLI (default: OpenBot's folder in Application Support). */
  antigravityRuntimesDir?: string;
}

/** How long a provider's model list is reused. */
const MODEL_LIST_CACHE_MS = 10 * 60_000;

const emptySettings = (): ModelSettings => ({ tiers: { fast: null, strong: null }, chat: null, providers: {} });
const isRedacted = (v: string | undefined) => typeof v === 'string' && v.startsWith('****');

export class LocalModelGateway implements ModelGatewayAdapter {
  private readonly configPath: string;
  private readonly run: CommandRunner;
  /** Plain-mode flags the installed `claude` turned down (see ClaudeCliTransport); found out once per run. */
  private readonly claudeUnsupportedFlags = new Set<string>();
  /** Plain-mode flags the installed `codex` turned down (see CodexCliTransport); found out once per run. */
  private readonly codexUnsupportedFlags = new Set<string>();
  private readonly fetchFn: FetchLike;
  private readonly detectCacheMs: number;
  private settings: ModelSettings | null = null;
  private detectCache: { at: number; value: ModelProviderStatus[] } | null = null;
  private readonly codexHome: string;
  private readonly modelListCache = new Map<string, { at: number; models: ModelOption[] }>();
  private readonly antigravityRuntimesDir?: string;
  /** The Antigravity CLI found by the last detection (null: none; undefined: not looked for yet). */
  private antigravityCommand: string | null | undefined;

  constructor(opts: LocalModelGatewayOptions) {
    this.configPath = opts.configPath ?? join(opts.dataDir, 'model-config.json');
    this.run = opts.runCommand ?? defaultCommandRunner;
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
    this.detectCacheMs = opts.detectCacheMs ?? 60_000;
    this.codexHome = opts.codexHome ?? process.env.CODEX_HOME ?? join(homedir(), '.codex');
    this.antigravityRuntimesDir = opts.antigravityRuntimesDir;
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  private load(): ModelSettings {
    if (this.settings) return this.settings;
    let s = emptySettings();
    if (existsSync(this.configPath)) {
      try {
        const raw = JSON.parse(readFileSync(this.configPath, 'utf8')) as Partial<ModelSettings>;
        s = {
          tiers: { fast: raw.tiers?.fast ?? null, strong: raw.tiers?.strong ?? null },
          chat: raw.chat ?? null,
          providers: raw.providers ?? {},
        };
      } catch {
        // unreadable config: start empty rather than crash; the next save rewrites it
      }
    }
    this.settings = s;
    return s;
  }

  private save(s: ModelSettings): void {
    mkdirSync(dirname(this.configPath), { recursive: true });
    const tmp = `${this.configPath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.configPath);
    chmodSync(this.configPath, 0o600);
    this.settings = s;
  }

  private redact(s: ModelSettings): ModelSettings {
    const providers: ModelSettings['providers'] = {};
    for (const [id, cred] of Object.entries(s.providers) as [ProviderId, ProviderCredential][]) {
      if (!cred) continue;
      providers[id] = { ...cred, ...(cred.apiKey ? { apiKey: redactKey(cred.apiKey) } : {}) };
    }
    return { tiers: structuredClone(s.tiers), chat: s.chat ? { ...s.chat } : null, providers };
  }

  async getSettingsRedacted(): Promise<ModelSettings> {
    return this.redact(this.load());
  }

  async updateSettings(patch: ModelSettingsPatch): Promise<ModelSettings> {
    const next = structuredClone(this.load());
    if (patch.tiers) {
      for (const tier of ['fast', 'strong'] as ModelTier[]) {
        if (tier in patch.tiers) next.tiers[tier] = (patch.tiers[tier] as TierRoute | null | undefined) ?? null;
      }
    }
    if (patch.chat !== undefined) next.chat = patch.chat ? { provider: patch.chat.provider, model: patch.chat.model } : null;
    if (patch.providers) {
      for (const [id, value] of Object.entries(patch.providers) as [ProviderId, ProviderCredential | null | undefined][]) {
        if (value === undefined) continue;
        if (value === null) {
          delete next.providers[id];
          continue;
        }
        const cred: ProviderCredential = { ...(next.providers[id] ?? {}) };
        if (value.apiKey !== undefined && !isRedacted(value.apiKey)) {
          if (value.apiKey === '') delete cred.apiKey;
          else cred.apiKey = value.apiKey.trim();
        }
        if (value.baseUrl !== undefined) {
          if (value.baseUrl === '') delete cred.baseUrl;
          else cred.baseUrl = value.baseUrl.trim();
        }
        next.providers[id] = cred;
      }
    }
    this.save(next);
    this.detectCache = null;
    return this.redact(next);
  }

  /** OpenRouter PKCE: exchange the code, store the key, and default unset tiers to OpenRouter. */
  async exchangeOpenRouter(code: string, codeVerifier: string): Promise<ModelSettings> {
    const key = await exchangeOpenRouterCode(code, codeVerifier, this.fetchFn);
    const s = this.load();
    return this.updateSettings({
      providers: { openrouter: { apiKey: key } },
      tiers: {
        fast: s.tiers.fast ?? { provider: 'openrouter', model: '' },
        strong: s.tiers.strong ?? { provider: 'openrouter', model: '' },
      },
    });
  }

  // -------------------------------------------------------------------------
  // Detection
  // -------------------------------------------------------------------------

  private async probeOllama(baseUrl: string): Promise<boolean> {
    const root = baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
    try {
      const res = await this.fetchFn(`${root}/api/tags`, { signal: AbortSignal.timeout(1000) });
      return res.ok;
    } catch {
      return false;
    }
  }

  async detectAvailableProviders(): Promise<ModelProviderStatus[]> {
    if (this.detectCache && Date.now() - this.detectCache.at < this.detectCacheMs) {
      return structuredClone(this.detectCache.value);
    }
    const s = this.load();
    const [cli, antigravity, ollamaUp] = await Promise.all([
      detectCliProviders(this.run),
      detectAntigravity(this.run, { runtimesDir: this.antigravityRuntimesDir }),
      this.probeOllama(s.providers.ollama?.baseUrl ?? DEFAULT_BASE_URLS.ollama),
    ]);
    this.antigravityCommand = antigravity.command;
    const result: ModelProviderStatus[] = [...cli, antigravity.status];
    for (const id of ['openrouter', 'anthropic', 'openai', 'gemini', 'deepseek'] as ProviderId[]) {
      const configured = Boolean(s.providers[id]?.apiKey);
      result.push({
        id,
        ...PROVIDER_INFO[id],
        available: configured,
        configured,
        detail: configured ? undefined : '未配置 API Key',
      });
    }
    result.push({
      id: 'ollama',
      ...PROVIDER_INFO.ollama,
      available: ollamaUp,
      configured: Boolean(s.providers.ollama),
      detail: ollamaUp ? undefined : '本机 Ollama 未运行',
    });
    for (const p of result) p.images = IMAGE_PROVIDERS.has(p.id);
    this.detectCache = { at: Date.now(), value: result };
    return structuredClone(result);
  }

  async describeProviders(): Promise<ModelProviderStatus[]> {
    const statuses = await this.detectAvailableProviders();
    for (const p of statuses) if (p.id === 'antigravity-cli') p.label = antigravityLabel(); // the detection may be from before a language change
    const order = (id: ProviderId) => AUTO_ORDER.indexOf(id);
    statuses.sort((a, b) => order(a.id) - order(b.id));
    await Promise.all(
      statuses
        .filter((p) => p.available || p.configured)
        .map(async (p) => {
          const { models, defaultModels } = await this.modelChoices(p.id);
          p.models = models;
          p.defaultModels = defaultModels;
        }),
    );
    return statuses;
  }

  private async modelChoices(id: ProviderId): Promise<{ models: ModelOption[]; defaultModels: Record<ModelTier, string> }> {
    const defaults = { ...DEFAULT_MODELS[id] };
    if (id === 'claude-cli') return { models: CLAUDE_CLI_MODELS, defaultModels: defaults };
    if (id === 'codex-cli') {
      // with no model named, codex runs the first model of its own list
      const listed = readCodexModels(this.codexHome);
      const first = listed[0]?.id ?? '';
      return { models: listed.length ? listed : [{ id: '', label: '默认型号' }], defaultModels: { fast: first, strong: first } };
    }
    if (id === 'antigravity-cli') {
      // the CLI does not say which model is its default, so that comes first, as itself
      const command = this.antigravityCommand;
      const cacheKey = `${id}|${command ?? ''}`;
      const cached = this.modelListCache.get(cacheKey);
      let listed = cached && Date.now() - cached.at < MODEL_LIST_CACHE_MS ? cached.models : null;
      if (!listed) {
        listed = command ? await listAntigravityModels(this.run, command) : [];
        if (listed.length) this.modelListCache.set(cacheKey, { at: Date.now(), models: listed });
      }
      return { models: [{ id: '', label: '默认型号' }, ...listed.filter((m) => m.id)], defaultModels: defaults };
    }
    const cred = this.load().providers[id] ?? {};
    const cacheKey = `${id}|${cred.apiKey ?? ''}|${cred.baseUrl ?? ''}`;
    const cached = this.modelListCache.get(cacheKey);
    if (cached && Date.now() - cached.at < MODEL_LIST_CACHE_MS) return { models: cached.models, defaultModels: defaults };
    try {
      const models = await fetchProviderModels(id, { apiKey: cred.apiKey, baseUrl: cred.baseUrl, fetch: this.fetchFn });
      if (models.length) {
        this.modelListCache.set(cacheKey, { at: Date.now(), models });
        return { models, defaultModels: defaults };
      }
    } catch {
      // unreachable or refused: offer the built-in defaults below
    }
    const fallback = [...new Set([defaults.fast, defaults.strong])].map((m) => ({ id: m, label: m }));
    return { models: fallback, defaultModels: defaults };
  }

  // -------------------------------------------------------------------------
  // Routing and calls
  // -------------------------------------------------------------------------

  private async resolveRoute(tier: ModelTier): Promise<{ provider: ProviderId; model: string }> {
    const s = this.load();
    let route = s.tiers[tier];
    if (!route) {
      const statuses = await this.detectAvailableProviders();
      const pick = AUTO_ORDER.find((id) => statuses.find((p) => p.id === id)?.available);
      if (!pick) {
        throw new ApiError(
          'NO_MODEL_CONFIGURED',
          `No model is configured for the "${tier}" tier and no local CLI or API key was found`,
        );
      }
      route = { provider: pick, model: '' };
    }
    return { provider: route.provider, model: route.model || DEFAULT_MODELS[route.provider][tier] };
  }

  /** Where the chat's calls go: its own route while its account can be used, else the strong tier's. */
  async chatRoute(): Promise<ChatRouteNow> {
    const chosen = this.load().chat ?? null;
    if (chosen) {
      const statuses = await this.detectAvailableProviders();
      if (statuses.find((p) => p.id === chosen.provider)?.available) {
        return { provider: chosen.provider, model: chosen.model || DEFAULT_MODELS[chosen.provider].strong, chosen: { ...chosen }, fellBack: false };
      }
    }
    const strong = await this.resolveRoute('strong');
    return { ...strong, chosen: chosen && { ...chosen }, fellBack: chosen !== null };
  }

  private async routeFor(req: GenerateTextRequest): Promise<{ provider: ProviderId; model: string }> {
    const { provider, model } = req.route === 'chat' && req.tier === 'strong' ? await this.chatRoute() : await this.resolveRoute(req.tier);
    if (req.images?.length && !IMAGE_PROVIDERS.has(provider)) {
      const name = provider === 'antigravity-cli' ? antigravityLabel() : PROVIDER_INFO[provider].label;
      throw new ApiError('IMAGES_UNSUPPORTED', `${name} 看不了图片，换一个服务商再发`);
    }
    return { provider, model };
  }

  private transport(provider: ProviderId): ProviderTransport {
    const cred = this.load().providers[provider] ?? {};
    const needKey = () => {
      if (!cred.apiKey) throw new ApiError('NO_MODEL_CONFIGURED', `${PROVIDER_INFO[provider].label} has no API key`);
      return cred.apiKey;
    };
    const fetchFn = this.fetchFn;
    switch (provider) {
      case 'claude-cli':
        return new ClaudeCliTransport(this.run, this.claudeUnsupportedFlags);
      case 'codex-cli':
        return new CodexCliTransport(this.run, this.codexUnsupportedFlags);
      case 'antigravity-cli': {
        const command = this.antigravityCommand;
        if (!command) throw new ApiError('MODEL_ERROR', 'antigravity CLI failed: antigravity not installed');
        return new AntigravityCliTransport(this.run, command);
      }
      case 'openrouter':
        return new OpenAiCompatibleTransport({
          label: 'OpenRouter',
          apiKey: needKey(),
          baseUrl: cred.baseUrl ?? DEFAULT_BASE_URLS.openrouter,
          fetch: fetchFn,
          extraHeaders: { 'x-title': 'MAXResearch' },
        });
      case 'openai':
      case 'deepseek':
        return new OpenAiCompatibleTransport({
          label: PROVIDER_INFO[provider].label,
          apiKey: needKey(),
          baseUrl: cred.baseUrl ?? DEFAULT_BASE_URLS[provider],
          fetch: fetchFn,
        });
      case 'ollama':
        return new OpenAiCompatibleTransport({
          label: 'Ollama',
          apiKey: cred.apiKey,
          baseUrl: cred.baseUrl ?? DEFAULT_BASE_URLS.ollama,
          fetch: fetchFn,
        });
      case 'anthropic':
        return new AnthropicTransport({ label: 'Anthropic', apiKey: needKey(), baseUrl: cred.baseUrl, fetch: fetchFn });
      case 'gemini':
        return new GeminiTransport({ label: 'Gemini', apiKey: needKey(), baseUrl: cred.baseUrl, fetch: fetchFn });
    }
  }

  private toCall(req: GenerateTextRequest, model: string): ProviderCall {
    return {
      model,
      system: req.system,
      messages: req.messages,
      maxTokens: req.maxTokens,
      temperature: req.temperature,
      jsonMode: req.jsonMode,
      signal: req.signal,
      ...(req.images?.length ? { images: req.images } : {}),
    };
  }

  /** Antigravity has no fixed command: it is wherever detection found it. */
  private async ensureFound(provider: ProviderId): Promise<void> {
    if (provider === 'antigravity-cli' && this.antigravityCommand === undefined) await this.detectAvailableProviders();
  }

  async generateText(req: GenerateTextRequest): Promise<GenerateTextResult> {
    const { provider, model } = await this.routeFor(req);
    await this.ensureFound(provider);
    const text = await this.transport(provider).generate(this.toCall(req, model));
    return { text, provider, model };
  }

  async *streamText(req: GenerateTextRequest): AsyncIterable<string> {
    const { provider, model } = await this.routeFor(req);
    await this.ensureFound(provider);
    yield* this.transport(provider).stream(this.toCall(req, model));
  }
}
