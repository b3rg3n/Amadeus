import { z } from 'zod';
import type { PlusVibeModelsResult } from '../shared/plusvibe';
import { createPlusVibeClient, plusVibeErrorReason } from './plusvibe-client';

const catalogSchema = z.object({
  data: z.array(z.object({ id: z.string().min(1), type: z.string() })),
});

export async function listPlusVibeModels(apiKey: string | undefined, fetchRequest = globalThis.fetch): Promise<PlusVibeModelsResult> {
  if (!apiKey) return { ok: false, reason: 'no-key' };

  const client = createPlusVibeClient(apiKey, 15_000, fetchRequest);

  try {
    const catalog = catalogSchema.safeParse(await client.models.list({ query: { variants: '1' } }));
    if (!catalog.success) return { ok: false, reason: 'unavailable' };

    const chatIds = catalog.data.data.filter((model) => model.type === 'chat').map((model) => model.id);
    return { ok: true, modelIds: [...new Set(chatIds)].sort((first, second) => first.localeCompare(second)) };
  } catch (error) {
    return { ok: false, reason: plusVibeErrorReason(error) };
  }
}
