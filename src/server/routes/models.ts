// Model gateway endpoints: status, settings (keys are always redacted), OpenRouter PKCE exchange, test call.
import type { FastifyInstance } from 'fastify';
import type { ModelGatewayAdapter } from '../../shared/adapters';
import {
  routePatterns,
  type ModelStatusResponse,
  type ModelTestResponse,
  type OpenRouterExchangeResponse,
  type UpdateModelSettingsResponse,
} from '../../shared/api';
import { ModelTestBodySchema, OpenRouterExchangeBodySchema, UpdateModelSettingsBodySchema } from '../../shared/schemas';
import type { ModelSettings } from '../../shared/types';
import type { ServerDeps } from '../deps';
import { exchangeOpenRouterCode } from '../gateway/httpProviders';
import { ApiError, parseBody } from '../http';

export function requireGateway(deps: ServerDeps): ModelGatewayAdapter {
  if (!deps.gateway) throw new ApiError('NO_MODEL_CONFIGURED', 'The model gateway is not available');
  return deps.gateway;
}

type WithExchange = { exchangeOpenRouter(code: string, codeVerifier: string): Promise<ModelSettings> };
const hasExchange = (g: ModelGatewayAdapter): g is ModelGatewayAdapter & WithExchange =>
  typeof (g as Partial<WithExchange>).exchangeOpenRouter === 'function';

export default async function modelsRoutes(app: FastifyInstance, deps: ServerDeps) {
  app.get(routePatterns.modelStatus, async (): Promise<ModelStatusResponse> => {
    const gateway = requireGateway(deps);
    const [providers, settings] = await Promise.all([
      gateway.describeProviders ? gateway.describeProviders() : gateway.detectAvailableProviders(),
      gateway.getSettingsRedacted(),
    ]);
    return { providers, settings };
  });

  app.put(routePatterns.modelSettings, async (req): Promise<UpdateModelSettingsResponse> => {
    const gateway = requireGateway(deps);
    const body = parseBody(UpdateModelSettingsBodySchema, req.body ?? {});
    return { settings: await gateway.updateSettings(body) };
  });

  app.post(routePatterns.openRouterExchange, async (req): Promise<OpenRouterExchangeResponse> => {
    const gateway = requireGateway(deps);
    const { code, codeVerifier } = parseBody(OpenRouterExchangeBodySchema, req.body);
    if (hasExchange(gateway)) return { settings: await gateway.exchangeOpenRouter(code, codeVerifier) };
    const key = await exchangeOpenRouterCode(code, codeVerifier);
    return { settings: await gateway.updateSettings({ providers: { openrouter: { apiKey: key } } }) };
  });

  app.post(routePatterns.modelTest, async (req): Promise<ModelTestResponse> => {
    const gateway = requireGateway(deps);
    const { tier, route, prompt } = parseBody(ModelTestBodySchema, req.body ?? {});
    const res = await gateway.generateText({
      tier,
      ...(route ? { route } : {}),
      messages: [{ role: 'user', content: prompt ?? 'Reply with one short sentence confirming you are connected.' }],
      maxTokens: 200,
    });
    return { ok: true, text: res.text, provider: res.provider, model: res.model, tier };
  });
}
