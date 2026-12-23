import { POLZA_PROFILE } from '../shared/compatible-provider';
import { z } from 'zod';
import type { PlusVibeModelsResult } from '../shared/plusvibe';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { createOpenAIClient, plusVibeErrorReason } from './plusvibe-client';

const capability = z.boolean().optional().catch(undefined);
const catalogSchema = z.object({
  data: z.array(z.object({
    id: z.string().min(1), type: z.string().optional(),
    supported_parameters: z.array(z.string()).optional().catch(undefined),
    capabilities: z.object({ tool_calling: capability, tools: capability }).optional().catch(undefined),
  })),
});

const publicCatalogSchema = z.array(z.object({
  model: z.string(), apiModel: z.string().optional(),
  caps: z.object({ toolCalling: capability }).optional().catch(undefined),
  variants: z.array(z.object({ addressAs: z.string().nullish(), pinAs: z.string().nullish(), numericAddress: z.string().nullish() })).optional().catch(undefined),
}).optional().catch(undefined));

async function publicToolSupport(fetchRequest: typeof fetch): Promise<Map<string, boolean>> {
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
      if (entry?.caps?.toolCalling === undefined) continue;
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
    for (const model of models) {
      const flag = model.capabilities?.tool_calling ?? model.capabilities?.tools ?? model.supported_parameters?.includes('tools');
      if (flag !== undefined) support.set(model.id, flag && (support.get(model.id) ?? true));
    }
    if (includePublicCapabilities && modelIds.some((id) => !support.has(id))) {
      const fallback = await publicToolSupport(fetchRequest);
      for (const id of modelIds) if (!support.has(id) && fallback.has(id)) support.set(id, fallback.get(id)!);
    }
    const toolCalling = {
      supported: modelIds.filter((id) => support.get(id) === true),
      unsupported: modelIds.filter((id) => support.get(id) === false),
    };
    return { ok: true, modelIds, ...(support.size > 0 && { toolCalling }) };
  } catch (error) {
    return { ok: false, reason: plusVibeErrorReason(error) };
  }
}
