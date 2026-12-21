import { z } from 'zod';
import type { PlusVibeModelsResult } from '../shared/plusvibe';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { createOpenAIClient, plusVibeErrorReason } from './plusvibe-client';

const catalogSchema = z.object({
  data: z.array(z.object({ id: z.string().min(1), type: z.string() })),
});

export async function listPlusVibeModels(apiKey: string | undefined, fetchRequest = globalThis.fetch): Promise<PlusVibeModelsResult> {
  return listOpenAIModels(PLUSVIBE_PROFILE.baseURL, apiKey, true, fetchRequest);
}

export async function listOpenAIModels(baseURL: string, key: string | null | undefined, plusVibe = false, fetchRequest = globalThis.fetch): Promise<PlusVibeModelsResult> {
  if (key === undefined) return { ok: false, reason: 'no-key' };
  const client = createOpenAIClient(baseURL, key, 15_000, fetchRequest);

  try {
    const response = await client.models.list(plusVibe ? { query: { variants: '1' } } : undefined);
    const schema = plusVibe ? catalogSchema : z.object({ data: z.array(z.object({ id: z.string().min(1) })) });
    const catalog = schema.safeParse(response);
    if (!catalog.success) return { ok: false, reason: 'unavailable' };

    const chatIds = catalog.data.data.filter((model) => !plusVibe || ('type' in model && model.type === 'chat')).map((model) => model.id);
    return { ok: true, modelIds: [...new Set(chatIds)].sort((first, second) => first.localeCompare(second)) };
  } catch (error) {
    return { ok: false, reason: plusVibeErrorReason(error) };
  }
}
