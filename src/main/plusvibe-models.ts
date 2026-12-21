import OpenAI, { APIConnectionError, APIError } from 'openai';
import { z } from 'zod';
import { PLUSVIBE_PROFILE, type PlusVibeModelsResult } from '../shared/plusvibe';

const catalogSchema = z.object({
  data: z.array(z.object({ id: z.string().min(1), type: z.string() })),
});

export async function listPlusVibeModels(apiKey: string | undefined, fetchRequest = globalThis.fetch): Promise<PlusVibeModelsResult> {
  if (!apiKey) return { ok: false, reason: 'no-key' };

  const client = new OpenAI({
    apiKey,
    baseURL: PLUSVIBE_PROFILE.baseURL,
    timeout: 15_000,
    maxRetries: 0,
    logLevel: 'off',
    fetch: (input, options) => fetchRequest(input, { ...options, redirect: 'error' }),
  });

  try {
    const catalog = catalogSchema.safeParse(await client.models.list());
    if (!catalog.success) return { ok: false, reason: 'unavailable' };

    const chatIds = catalog.data.data.filter((model) => model.type === 'chat').map((model) => model.id);
    return { ok: true, modelIds: [...new Set(chatIds)].sort((first, second) => first.localeCompare(second)) };
  } catch (error) {
    if (error instanceof APIConnectionError) return { ok: false, reason: 'network' };
    if (error instanceof APIError) {
      switch (error.status) {
        case 401: return { ok: false, reason: 'unauthorized' };
        case 403: return { ok: false, reason: 'forbidden' };
        case 429: return { ok: false, reason: 'rate-limited' };
      }
    }
    return { ok: false, reason: 'unavailable' };
  }
}
