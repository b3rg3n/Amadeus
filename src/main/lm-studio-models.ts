import { classifyProviderError, classifyResponse } from './openai-client';
import { z } from 'zod';
import { type ModelCatalogResult, type ModelInfo } from '../shared/model-catalog';

import { commonCapabilities, capability, label, limit, mergeModel } from './providers/catalog';

const catalogSchema = z.object({ models: z.array(z.object({
  type: z.string(), display_name: label, max_output_tokens: limit,
  capabilities: z.object({
    ...commonCapabilities, trained_for_tool_use: capability,
  }).optional().catch(undefined),
  loaded_instances: z.array(z.object({ id: z.string().min(1),
    config: z.object({ context_length: z.number().int().positive() }).optional().catch(undefined),
  })),
})) });

/** Read server metadata only. Unloaded models and embedding models are not selectable. */
export async function listLMStudioModels(baseURL: string, key: string | null | undefined, fetchRequest = globalThis.fetch): Promise<ModelCatalogResult> {
  if (key === undefined) return { ok: false, reason: 'no-key' };
  const url = new URL(baseURL);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/v1') return { ok: false, reason: 'unavailable' };
  let response: Response;
  try {
    response = await fetchRequest(new URL('/api/v1/models', url), {
      headers: key === null ? {} : { Authorization: `Bearer ${key}` },
      redirect: 'error', signal: AbortSignal.timeout(5000),
    });
  } catch (e) {
    return { ok: false, reason: classifyProviderError(e) === 'timeout' ? 'timeout' : 'network' };
  }
  if (!response.ok) {
    await response.body?.cancel();
    return { ok: false, reason: classifyResponse(response.status) };
  }
  const parsed = catalogSchema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) return { ok: false, reason: 'unavailable' };
  const models = new Map<string, ModelInfo>();
  for (const model of parsed.data.models) {
    if (model.type !== 'llm') continue;
    const caps = model.capabilities;
    for (const instance of model.loaded_instances) {
      mergeModel(models, {
        id: instance.id, name: model.display_name ?? instance.id,
        contextWindow: instance.config?.context_length,
        maxOutputTokens: model.max_output_tokens,
        capabilities: {
          // Lack of native training does not preclude LM Studio's tool adapter.
          tools: caps?.tool_calling ?? (caps?.trained_for_tool_use || undefined),
          trainedForTools: caps?.trained_for_tool_use,
          vision: caps?.vision, reasoning: caps?.reasoning,
          streaming: caps?.streaming, webSearch: caps?.web_search,
        },
      });
    }
  }
  return { ok: true, models: [...models.values()] };
}
