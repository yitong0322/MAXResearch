// The model settings dialog: pick each tier's model from a list, see right away whether it works, and nothing else
// unless it is needed.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../../src/web/api/client', () => ({
  api: {
    modelStatus: vi.fn(),
    updateModelSettings: vi.fn(),
    exchangeOpenRouter: vi.fn(),
    testModel: vi.fn(),
    getBackups: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import { ModelSettingsModal, plainModelError } from '../../src/web/components/panels/ModelSettingsModal';
import type { ModelProviderStatus, ModelSettings } from '../../src/shared/types';

const CLAUDE = [
  { id: 'fable', label: 'Fable' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'haiku', label: 'Haiku' },
];

function providers(over: Partial<Record<string, Partial<ModelProviderStatus>>> = {}): ModelProviderStatus[] {
  const off = (id: ModelProviderStatus['id'], label: string, channel: ModelProviderStatus['channel'], detail: string): ModelProviderStatus => ({
    id,
    label,
    channel,
    available: false,
    configured: false,
    detail,
  });
  const list: ModelProviderStatus[] = [
    {
      id: 'claude-cli',
      label: 'Claude Code',
      channel: 'local-subscription',
      available: true,
      configured: true,
      detail: '2.1.341 (Claude Code)',
      models: CLAUDE,
      defaultModels: { fast: 'haiku', strong: 'sonnet' },
    },
    {
      id: 'codex-cli',
      label: 'Codex',
      channel: 'local-subscription',
      available: true,
      configured: true,
      detail: 'codex-cli 0.172.0',
      models: [
        { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
        { id: 'gpt-6-sol', label: 'GPT-6-Sol' },
      ],
      defaultModels: { fast: 'gpt-6.1-terra', strong: 'gpt-6.1-terra' },
    },
    off('openrouter', 'OpenRouter', 'openrouter', '未配置 API Key'),
    off('anthropic', 'Anthropic', 'api-key', '未配置 API Key'),
    off('openai', 'OpenAI', 'api-key', '未配置 API Key'),
    off('gemini', 'Google Gemini', 'api-key', '未配置 API Key'),
    off('deepseek', 'DeepSeek', 'api-key', '未配置 API Key'),
    off('ollama', 'Ollama', 'api-key', '本机 Ollama 未运行'),
  ];
  return list.map((p) => ({ ...p, ...(over[p.id] ?? {}) }));
}

function settings(over: Partial<ModelSettings> = {}): ModelSettings {
  return { tiers: { fast: null, strong: { provider: 'codex-cli', model: '' } }, providers: {}, ...over };
}

function status(p = providers(), s = settings()) {
  vi.mocked(api.modelStatus).mockResolvedValue({ providers: p, settings: s });
}

async function openDialog() {
  render(<ModelSettingsModal open onClose={() => {}} />);
  return screen.findByRole('combobox', { name: '导入拆解用的模型' });
}

const optionTexts = (select: HTMLElement) => within(select).getAllByRole('option').map((o) => o.textContent);
const strongSelect = () => screen.getByRole('combobox', { name: '追问与演示用的模型' }) as HTMLSelectElement;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.updateModelSettings).mockImplementation(async (body) => ({
    settings: settings({ tiers: { ...settings().tiers, ...(body.tiers ?? {}) } as ModelSettings['tiers'] }),
  }));
  vi.mocked(api.testModel).mockResolvedValue({ ok: true, text: 'hi', provider: 'claude-cli', model: 'opus', tier: 'fast' });
});

describe('choosing a model', () => {
  it('offers every model of every usable account as a choice, and nothing to type', async () => {
    status();
    const fast = await openDialog();
    expect(optionTexts(fast)).toEqual([
      'Claude Code · Fable',
      'Claude Code · Opus',
      'Claude Code · Sonnet',
      'Claude Code · Haiku',
      'Codex · GPT-6.1 Terra',
      'Codex · GPT-6-Sol',
    ]);
    expect(screen.queryByRole('textbox', { name: /型号/ })).toBeNull();
  });

  it('shows what each tier runs now: the automatic pick, or the saved route with its default model', async () => {
    status();
    const fast = (await openDialog()) as HTMLSelectElement;
    // fast is not set: automatic routing takes the first usable account and its default
    expect(fast.value).toBe('claude-cli|haiku');
    expect(strongSelect().value).toBe('codex-cli|gpt-6.1-terra');
  });

  it('keeps a model typed in before as one of the choices', async () => {
    status(providers(), settings({ tiers: { fast: null, strong: { provider: 'claude-cli', model: 'claude-opus-4-1' } } }));
    await openDialog();
    expect(optionTexts(strongSelect())).toContain('Claude Code · claude-opus-4-1');
    expect(strongSelect().value).toBe('claude-cli|claude-opus-4-1');
  });

  it('saves a choice at once and tries it', async () => {
    status();
    const fast = await openDialog();
    fireEvent.change(fast, { target: { value: 'claude-cli|opus' } });
    await waitFor(() => expect(api.updateModelSettings).toHaveBeenCalledWith({ tiers: { fast: { provider: 'claude-cli', model: 'opus' } } }));
    await waitFor(() => expect(api.testModel).toHaveBeenCalledWith({ tier: 'fast' }));
    expect(await screen.findByRole('status')).toHaveTextContent('可以用');
  });

  it('says why a choice does not work', async () => {
    status();
    vi.mocked(api.testModel).mockRejectedValue(new Error("codex CLI failed: The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account."));
    await openDialog();
    fireEvent.change(strongSelect(), { target: { value: 'codex-cli|gpt-6-sol' } });
    const alert = await screen.findByRole('alert');
    // one plain sentence on the page; the tool's own words stay in the hover hint
    expect(alert).toHaveTextContent('用不了：这个账号用不了这个型号，换一个试试。');
    expect(alert).not.toHaveTextContent('codex CLI failed');
    expect(alert).toHaveAttribute('title', expect.stringContaining("The 'gpt-6.3-astra' model is not supported"));
  });
});

describe('why a model cannot be used, in plain words', () => {
  it.each([
    ['claude CLI failed: Claude Code doesn\'t recognize the model "no-such-model", so it assumes…', '这个账号用不了这个型号，换一个试试。'],
    ['Anthropic HTTP 404: {"type":"error","error":{"type":"not_found_error","message":"model: claude-x"}}', '这个账号用不了这个型号，换一个试试。'],
    ['claude CLI failed: Failed to authenticate: OAuth session expired and could not be refreshed', '登录过期了，重新登录后再试。'],
    ['OpenAI HTTP 401: Incorrect API key provided', '登录过期了，重新登录后再试。'],
    ['OpenRouter HTTP 429: Rate limit exceeded', '用量到上限了，过一会儿再试，或换一个型号。'],
    ["codex CLI failed: You've hit your usage limit.", '用量到上限了，过一会儿再试，或换一个型号。'],
    ['Ollama request failed: connect ECONNREFUSED 127.0.0.1:11434', '连不上，检查网络或服务是否在运行。'],
    ['something odd happened', '试用失败了，原因见鼠标停留提示。'],
  ])('%s', (raw, plain) => {
    expect(plainModelError(raw)).toBe(plain);
  });
});

describe('while a choice is saved', () => {
  it('shows the new choice at once', async () => {
    status();
    let finish: (v: { settings: ModelSettings }) => void = () => {};
    vi.mocked(api.updateModelSettings).mockReturnValue(new Promise((done) => (finish = done)));
    const fast = (await openDialog()) as HTMLSelectElement;
    fireEvent.change(fast, { target: { value: 'claude-cli|opus' } });
    expect(fast.value).toBe('claude-cli|opus');
    expect(screen.getByRole('status')).toHaveTextContent('正在试用');
    finish({ settings: settings({ tiers: { fast: { provider: 'claude-cli', model: 'opus' }, strong: settings().tiers.strong } }) });
    expect(await screen.findByText('可以用')).toBeInTheDocument();
  });

  it('puts the old choice back when it could not be saved, and does not try it', async () => {
    status();
    vi.mocked(api.updateModelSettings).mockRejectedValue(new Error('disk full'));
    const fast = (await openDialog()) as HTMLSelectElement;
    fireEvent.change(fast, { target: { value: 'claude-cli|opus' } });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('没保存上，再选一次试试。');
    expect(alert).toHaveAttribute('title', 'disk full');
    expect(fast.value).toBe('claude-cli|haiku');
    expect(api.testModel).not.toHaveBeenCalled();
  });
});

describe('the dialog', () => {
  it('is the settings of the app: the models, the accounts, then the backups', async () => {
    status();
    vi.mocked(api.getBackups).mockResolvedValue({ place: { where: 'local', dir: '/data/MaxResearch-备份' }, backups: [], busy: false, failed: null, totalBytes: 0 });
    await openDialog();
    const dialog = screen.getByRole('dialog', { name: '设置' });
    expect(within(dialog).getByRole('heading', { level: 2 })).toHaveTextContent(/^设置$/);
    const accounts = within(dialog).getByRole('heading', { name: '账号' });
    const backups = within(dialog).getByRole('region', { name: '备份' });
    expect(accounts.compareDocumentPosition(backups) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await within(backups).findByText(/还没有备份/)).toBeInTheDocument();
  });

  it('shows the backups also when the models cannot be read', async () => {
    vi.mocked(api.modelStatus).mockRejectedValue(new Error('offline'));
    vi.mocked(api.getBackups).mockResolvedValue({ place: { where: 'local', dir: '/data/MaxResearch-备份' }, backups: [], busy: false, failed: null, totalBytes: 0 });
    render(<ModelSettingsModal open onClose={() => {}} />);
    expect(await screen.findByText(/读取模型状态失败/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '备份' })).toBeInTheDocument();
  });
});

describe('what the dialog leaves out', () => {
  it('shows no version numbers, no rows for accounts that are not set up, and no jargon', async () => {
    status();
    await openDialog();
    const text = screen.getByRole('dialog').textContent ?? '';
    for (const noise of ['2.1.341', 'codex-cli 0.172.0', '未配置 API Key', '未检测到', '本机订阅', '快慢模型分配', '旗舰模型', '可用，未选用', '保存分配']) {
      expect(text).not.toContain(noise);
    }
  });

  it('keeps the API keys folded away until asked for', async () => {
    status();
    await openDialog();
    expect(screen.queryByLabelText('OpenAI API Key')).toBeNull();
    const toggle = screen.getByRole('button', { name: 'API Key' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('OpenAI API Key')).toBeInTheDocument();
    expect(screen.getByLabelText('Ollama 地址')).toBeInTheDocument();
  });

  it('opens the API keys when one is saved, and offers that account’s models', async () => {
    status(
      providers({ openai: { available: true, configured: true, models: [{ id: 'gpt-6-sol', label: 'gpt-6-sol' }], defaultModels: { fast: 'gpt-5-mini', strong: 'gpt-5' } } }),
      settings({ providers: { openai: { apiKey: '****abcd' } } }),
    );
    const fast = await openDialog();
    expect(screen.getByLabelText('OpenAI API Key')).toBeInTheDocument();
    expect(optionTexts(fast)).toContain('OpenAI · gpt-6-sol');
  });

  it('says for each local app whether it was found', async () => {
    status(providers({ 'codex-cli': { available: false, configured: false, detail: 'codex not installed', models: undefined, defaultModels: undefined } }));
    await openDialog();
    const accounts = screen.getByRole('region', { name: '账号' });
    expect(within(accounts).getByText('Claude Code').closest('li')).toHaveTextContent('已安装');
    expect(within(accounts).getByText('Codex').closest('li')).toHaveTextContent('未找到');
    expect(within(accounts).getByRole('button', { name: '连接' })).toBeInTheDocument();
    expect(optionTexts(screen.getByRole('combobox', { name: '导入拆解用的模型' })).some((t) => t?.startsWith('Codex'))).toBe(false);
  });

  it('lists Gemini through Antigravity after Codex, with its models among the choices', async () => {
    const agy: ModelProviderStatus = {
      id: 'antigravity-cli',
      label: 'Gemini（Antigravity）',
      channel: 'local-subscription',
      available: true,
      configured: true,
      signedIn: true,
      detail: '1.6.1',
      models: [
        { id: '', label: '默认型号' },
        { id: 'gemini-3.7-pro', label: 'Gemini 3.7 Pro' },
      ],
      defaultModels: { fast: '', strong: '' },
    };
    const list = providers();
    list.splice(2, 0, agy);
    status(list);
    const fast = await openDialog();
    const rows = within(screen.getByRole('region', { name: '账号' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows.slice(0, 3)).toEqual(['Claude Code已安装', 'Codex已安装', 'Gemini（Antigravity）已安装']);
    expect(optionTexts(fast)).toContain('Gemini（Antigravity） · Gemini 3.7 Pro');
    expect(optionTexts(fast)).toContain('Gemini（Antigravity） · 默认型号');
  });

  it('says when Antigravity is there but not signed in, and offers none of its models', async () => {
    const list = providers();
    list.splice(2, 0, {
      id: 'antigravity-cli',
      label: 'Gemini（Antigravity）',
      channel: 'local-subscription',
      available: false,
      configured: false,
      signedIn: false,
      detail: 'not signed in',
    });
    status(list);
    const fast = await openDialog();
    const row = within(screen.getByRole('region', { name: '账号' })).getByText('Gemini（Antigravity）').closest('li')!;
    expect(row).toHaveTextContent('未登录');
    expect(within(row).getByText('未登录')).toHaveAttribute('title', expect.stringContaining('antigravity'));
    expect(optionTexts(fast).some((t) => t?.startsWith('Gemini（Antigravity）'))).toBe(false);
  });
});
