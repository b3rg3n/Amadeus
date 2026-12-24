import { z } from 'zod';
import type { PlusVibeModelsResult } from '../shared/plusvibe';

const catalogSchema = z.object({ models: z.array(z.object({
  type: z.string(),
  capabilities: z.object({
    trained_for_tool_use: z.boolean().optional(),
    tool_calling: z.boolean().optional().catch(undefined),
  }).optional().catch(undefined),
  loaded_instances: z.array(z.object({ id: z.string().min(1),
    config: z.object({ context_length: z.number().int().positive() }).optional().catch(undefined),
  })),
})) });

/** Read server metadata only. Unloaded models and embedding models are not selectable. */
export async function listLMStudioModels(baseURL: string, key: string | null | undefined, fetchRequest = globalThis.fetch): Promise<PlusVibeModelsResult> {
  if (key === undefined) return { ok: false, reason: 'no-key' };
  const url = new URL(baseURL);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/v1') return { ok: false, reason: 'unavailable' };
  let response: Response;
  try {
    response = await fetchRequest(new URL('/api/v1/models', url), {
      headers: key === null ? {} : { Authorization: `Bearer ${key}` },
      redirect: 'error', signal: AbortSignal.timeout(5000),
    });
  } catch {
    return { ok: false, reason: 'network' };
  }
  if (!response.ok) {
    await response.body?.cancel();
    return { ok: false, reason: response.status === 401 ? 'unauthorized' : response.status === 403 ? 'forbidden' : 'unavailable' };
  }
  const parsed = catalogSchema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) return { ok: false, reason: 'unavailable' };
  const limits = new Map<string, number>();
  const modelIds = new Set<string>();
  const supported: string[] = [], unsupported: string[] = [], untrained: string[] = [];
  for (const model of parsed.data.models) {
    if (model.type !== 'llm') continue;
    const caps = model.capabilities;
    for (const instance of model.loaded_instances) {
      modelIds.add(instance.id);
      if (instance.config) limits.set(instance.id, instance.config.context_length);
      // LM Studio can adapt tool calls even without native model training.
      if (caps?.tool_calling === false) unsupported.push(instance.id);
      else if (caps?.trained_for_tool_use === false) untrained.push(instance.id);
      else if (caps?.trained_for_tool_use || caps?.tool_calling) supported.push(instance.id);
    }
  }
  const toolCalling = { supported, unsupported, ...(untrained.length && { untrained }) };
  return { ok: true, modelIds: [...modelIds], ...(limits.size && { contextLimits: Object.fromEntries(limits) }),
    ...((supported.length || unsupported.length || untrained.length) && { toolCalling }) };
}
