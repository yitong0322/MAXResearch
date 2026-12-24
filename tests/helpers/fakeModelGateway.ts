// Programmable ModelGatewayAdapter for tests. Never touches the network.
//
//   const gw = new FakeModelGateway();
//   gw.enqueue('```json\n{...}\n```');          // next call returns this text
//   gw.enqueue(new Error('boom'));               // next call throws
//   gw.respondWith((req, n) => `answer ${n}`);   // fallback when the queue is empty
//   gw.calls                                     // every request received, in order
import type { ModelGatewayAdapter, ModelSettingsPatch } from '../../src/shared/adapters';
import type {
  GenerateTextRequest,
  GenerateTextResult,
  ModelProviderStatus,
  ModelSettings,
} from '../../src/shared/types';

export type FakeResponse = string | Error | ((req: GenerateTextRequest, callIndex: number) => string | Promise<string>);

export class FakeModelGateway implements ModelGatewayAdapter {
  readonly calls: GenerateTextRequest[] = [];
  private queue: FakeResponse[] = [];
  private fallback: FakeResponse = 'ok';
  /** Characters per streamed chunk. */
  chunkSize = 4;
  providers: ModelProviderStatus[] = [
    { id: 'claude-cli', channel: 'local-subscription', label: 'Claude Code', available: true, configured: true },
  ];
  settings: ModelSettings = {
    tiers: { fast: { provider: 'claude-cli', model: '' }, strong: { provider: 'claude-cli', model: '' } },
    providers: {},
  };

  enqueue(...responses: FakeResponse[]): this {
    this.queue.push(...responses);
    return this;
  }

  respondWith(fallback: FakeResponse): this {
    this.fallback = fallback;
    return this;
  }

  private async resolve(req: GenerateTextRequest): Promise<string> {
    const index = this.calls.length;
    this.calls.push(req);
    const r = this.queue.length ? this.queue.shift()! : this.fallback;
    if (r instanceof Error) throw r;
    if (typeof r === 'function') return r(req, index);
    return r;
  }

  async detectAvailableProviders(): Promise<ModelProviderStatus[]> {
    return structuredClone(this.providers);
  }

  async getSettingsRedacted(): Promise<ModelSettings> {
    return structuredClone(this.settings);
  }

  async updateSettings(patch: ModelSettingsPatch): Promise<ModelSettings> {
    if (patch.tiers) this.settings.tiers = { ...this.settings.tiers, ...patch.tiers } as ModelSettings['tiers'];
    return structuredClone(this.settings);
  }

  async generateText(req: GenerateTextRequest): Promise<GenerateTextResult> {
    const text = await this.resolve(req);
    return { text, provider: 'claude-cli', model: `fake-${req.tier}` };
  }

  async *streamText(req: GenerateTextRequest): AsyncIterable<string> {
    const text = await this.resolve(req);
    for (let i = 0; i < text.length; i += this.chunkSize) {
      yield text.slice(i, i + this.chunkSize);
      await Promise.resolve();
    }
  }
}
