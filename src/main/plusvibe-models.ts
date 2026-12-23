import { POLZA_PROFILE } from '../shared/compatible-provider';
import { z } from 'zod';
import type { PlusVibeModelsResult } from '../shared/plusvibe';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { createOpenAIClient, plusVibeErrorReason } from './plusvibe-client';

const limit = z.number().int().positive().optional().catch(undefined);
const capability = z.boolean().optional().catch(undefined);
const catalogSchema = z.object({
  data: z.array(z.object({
    id: z.string().min(1), type: z.string().optional(),
    context_length: limit, context_window: limit, max_context: limit,
    supported_parameters: z.array(z.string()).optional().catch(undefined),
    capabilities: z.object({ tool_calling: capability, tools: capability }).optional().catch(undefined),
  })),
});

const publicCatalogSchema = z.array(z.object({
  model: z.string(), apiModel: z.string().optional(),
  caps: z.object({ toolCalling: capability, contextWindow: limit }).optional().catch(undefined),
  variants: z.array(z.object({ maxContext: limit, addressAs: z.string().nullish(), pinAs: z.string().nullish(), numericAddress: z.string().nullish() })).optional().catch(undefined),
}).optional().catch(undefined));

async function publicCapabilities(fetchRequest: typeof fetch, limits: Map<string, number>): Promise<Map<string, boolean>> {
  const support = new Map<string, boolean>();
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
      const window = entry.caps?.contextWindow;
      for (const id of [entry.model, entry.apiModel]) if (id && window) limits.set(id, window);
      for (const variant of entry.variants ?? []) {
        const size = variant.maxContext ?? window;
        for (const id of [variant.addressAs, variant.pinAs, variant.numericAddress]) {
          if (id && size) limits.set(id, size);
        }
      }
      if (entry.caps?.toolCalling === undefined) continue;
      const ids = [entry.model, entry.apiModel, ...(entry.variants ?? []).flatMap((variant) => [variant.addressAs, variant.pinAs, variant.numericAddress])];
      for (const id of ids) if (id) support.set(id, entry.caps.toolCalling && (support.get(id) ?? true));
    }
  } catch {
    // An unavailable capability catalog does not prevent regular chat.
  }
  return support;
}

export async function listPlusVibeModels(apiKey: string | undefined, fetchRequest = globalThis.fetch, includePublicCapabilities = false): Promise<PlusVibeModelsResult> {
  return listOpenAIModels(PLUSVIBE_PROFILE.baseURL, apiKey, true, fetchRequest, includePublicCapabilities);
}

export async function listOpenAIModels(baseURL: string, key: string | null | undefined, plusVibe = false, fetchRequest = globalThis.fetch, includePublicCapabilities = false): Promise<PlusVibeModelsResult> {
  if (key === undefined) return { ok: false, reason: 'no-key' };
  const client = createOpenAIClient(baseURL, key, 15_000, fetchRequest);

  try {
    const response = await client.models.list(plusVibe ? { query: { variants: '1' } } : undefined);
    const catalog = catalogSchema.safeParse(response);
    if (!catalog.success || (plusVibe && catalog.data.data.some((model) => model.type === undefined))) {
      return { ok: false, reason: 'unavailable' };
    }

    const models = catalog.data.data.filter((model) => (!plusVibe && baseURL !== POLZA_PROFILE.baseURL) || model.type === 'chat');
    const modelIds = [...new Set(models.map((model) => model.id))].sort((first, second) => first.localeCompare(second));
    const support = new Map<string, boolean>();
    const limits = new Map<string, number>();
    for (const model of models) {
      const size = model.context_length ?? model.context_window ?? model.max_context;
      if (size) limits.set(model.id, size);
      const flag = model.capabilities?.tool_calling ?? model.capabilities?.tools ?? model.supported_parameters?.includes('tools');
      if (flag !== undefined) support.set(model.id, flag && (support.get(model.id) ?? true));
    }
    if (includePublicCapabilities && modelIds.some((id) => !support.has(id) || !limits.has(id))) {
      const sizes = new Map<string, number>();
      const fallback = await publicCapabilities(fetchRequest, sizes);
      for (const id of modelIds) if (!limits.has(id) && sizes.has(id)) limits.set(id, sizes.get(id)!);
      for (const id of modelIds) if (!support.has(id) && fallback.has(id)) support.set(id, fallback.get(id)!);
    }
    const toolCalling = {
      supported: modelIds.filter((id) => support.get(id) === true),
      unsupported: modelIds.filter((id) => support.get(id) === false),
    };
    return { ok: true, modelIds, ...(limits.size && { contextLimits: Object.fromEntries(limits) }), ...(support.size > 0 && { toolCalling }) };
  } catch (error) {
    return { ok: false, reason: plusVibeErrorReason(error) };
  }
}
