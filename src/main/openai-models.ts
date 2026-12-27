import { commonCapabilities, capability, label, limit, mergeModel } from './providers/catalog';
import { z } from 'zod';
import { type ModelCatalogResult, type ModelInfo } from '../shared/model-catalog';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { createOpenAIClient, classifyProviderError } from './openai-client';

const catalogSchema = z.object({
  data: z.array(z.object({
    id: z.string().min(1), type: z.string().optional(),
    name: label, max_output_tokens: limit, max_completion_tokens: limit,
    top_provider: z.object({ max_completion_tokens: limit }).optional().catch(undefined),
    architecture: z.object({ input_modalities: z.array(z.string()) }).optional().catch(undefined),
    context_length: limit, context_window: limit, max_context: limit,
    supported_parameters: z.array(z.string()).optional().catch(undefined),
    vision: capability,
    reasoning_efforts: z.array(z.string()).optional().catch(undefined),
    capabilities: z.object({ ...commonCapabilities, tools: capability }).optional().catch(undefined),
  })),
});

function compatibleCatalog(body: unknown) {
  const response = z.object({ data: z.array(z.unknown()).optional(), models: z.array(z.unknown()).optional() }).safeParse(body);
  const entries = Array.isArray(body) ? body : response.data?.data ?? response.data?.models;
  if (!entries) return body;
  const data = entries.flatMap(item => {
    const row = catalogSchema.shape.data.element.safeParse(typeof item === 'string' ? { id: item } : item);
    if (!row.success || !row.data.id.trim() || row.data.id.length > 1024) return [];
    return [{ ...row.data, id: row.data.id.trim() }];
  });
  return entries.length && !data.length ? undefined : { data };
}

const publicCatalogSchema = z.array(z.object({
  model: z.string(), apiModel: z.string().optional(),
  caps: z.object({ toolCalling: capability, contextWindow: limit, maxOutputTokens: limit,
    vision: capability, reasoning: capability, streaming: capability, webSearch: capability }).optional().catch(undefined),
  variants: z.array(z.object({ maxContext: limit, addressAs: z.string().nullish(), pinAs: z.string().nullish(), numericAddress: z.string().nullish() })).optional().catch(undefined),
}).optional().catch(undefined));

async function publicCapabilities(fetchRequest: typeof fetch) {
  const support = new Map<string, ModelInfo>();
  try {
    const response = await fetchRequest(new URL('/api/catalog', PLUSVIBE_PROFILE.baseURL), {
      redirect: 'error', signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return support;
    }
    const catalog = publicCatalogSchema.safeParse(await response.json());
    if (!catalog.success) return support;
    for (const entry of catalog.data) {
      if (!entry) continue;
      const caps = entry.caps;
      function add(id?: string | null, contextWindow = caps?.contextWindow) {
        if (id) mergeModel(support, {
          id, name: id, contextWindow, maxOutputTokens: caps?.maxOutputTokens,
          capabilities: {
            tools: caps?.toolCalling, vision: caps?.vision, reasoning: caps?.reasoning,
            streaming: caps?.streaming, webSearch: caps?.webSearch,
          },
        });
      }
      add(entry.model);
      add(entry.apiModel);
      for (const variant of entry.variants ?? []) {
        for (const id of [variant.addressAs, variant.pinAs, variant.numericAddress]) add(id, variant.maxContext);
      }
    }
  } catch {
    // An unavailable capability catalog does not prevent regular chat.
  }
  return support;
}

export async function listPlusVibeModels(apiKey: string | undefined, fetchRequest = globalThis.fetch, includePublicCapabilities = false): Promise<ModelCatalogResult> {
  return listOpenAIModels(PLUSVIBE_PROFILE.baseURL, apiKey, 'plusvibe', fetchRequest, includePublicCapabilities);
}

export async function listOpenAIModels(baseURL: string, key: string | null | undefined, format: 'compatible' | 'plusvibe' | 'polza' | 'refuseless' = 'compatible', fetchRequest = globalThis.fetch, includePublicCapabilities = false): Promise<ModelCatalogResult> {
  if (key === undefined) return { ok: false, reason: 'no-key' };
  const plusVibe = format === 'plusvibe';
  const client = createOpenAIClient(baseURL, key, 15_000, fetchRequest);

  try {
    const response = format === 'compatible' ? compatibleCatalog(await client.get<unknown>('/models'))
      : await client.models.list(plusVibe ? { query: { variants: '1' } } : undefined);
    const catalog = catalogSchema.safeParse(response);
    if (!catalog.success || (plusVibe && catalog.data.data.some((model) => model.type === undefined))) {
      return { ok: false, reason: 'unavailable' };
    }

    const refuseless = format === 'refuseless';
    const models = catalog.data.data.filter((model) => refuseless || format === 'compatible' || model.type === 'chat');
    const byId = new Map<string, ModelInfo>();
    for (const model of models) {
      const caps = model.capabilities;
      const params = model.supported_parameters;
      mergeModel(byId, {
        id: model.id, name: model.name ?? model.id,
        contextWindow: model.context_length ?? model.context_window ?? model.max_context,
        maxOutputTokens: model.max_output_tokens ?? model.max_completion_tokens ?? model.top_provider?.max_completion_tokens,
        capabilities: refuseless ? {
          tools: true, streaming: true, vision: model.vision,
          reasoning: model.reasoning_efforts?.some(level => level !== 'off'),
        } : {
          tools: caps?.tool_calling ?? caps?.tools ?? params?.includes('tools'),
          vision: caps?.vision ?? model.architecture?.input_modalities.includes('image'),
          reasoning: caps?.reasoning ?? (params?.some(p => p === 'reasoning' || p === 'reasoning_effort') || undefined),
          streaming: caps?.streaming, webSearch: caps?.web_search,
        },
      });
    }
    const sorted = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
    if (plusVibe && includePublicCapabilities && sorted.some(m => m.capabilities.tools === undefined || !m.contextWindow)) {
      const fallback = await publicCapabilities(fetchRequest);
      for (const model of sorted) {
        const extra = fallback.get(model.id);
        if (!extra) continue;
        model.contextWindow ??= extra.contextWindow;
        model.maxOutputTokens ??= extra.maxOutputTokens;
        for (const key of Object.keys(extra.capabilities) as (keyof ModelInfo['capabilities'])[]) {
          model.capabilities[key] ??= extra.capabilities[key];
        }
      }
    }
    return { ok: true, models: sorted };
  } catch (error) {
    return { ok: false, reason: classifyProviderError(error) };
  }
}
