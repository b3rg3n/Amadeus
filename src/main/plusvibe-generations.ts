import { z } from 'zod';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import type { GenerationsQuery, GenerationsResult } from '../shared/plusvibe-generations';
import { requestPlusVibeBilling } from './plusvibe-billing-request';

const PAGE_SIZE = 20;
const tokens = z.int().nonnegative().optional().catch(undefined);
const date = z.iso.datetime({ offset: true });
const generationSchema = z.object({
  id: z.string().min(1),
  model: z.string().min(1),
  address_as: z.string().min(1).optional().catch(undefined),
  created_at: date.optional(),
  createdAt: date.optional(),
  prompt_tokens: tokens,
  completion_tokens: tokens,
  total_tokens: tokens,
  cost_rub: z.number().optional().catch(undefined),
}).transform((entry, ctx) => {
  const createdAt = entry.created_at ?? entry.createdAt;
  if (!createdAt) {
    ctx.addIssue({ code: 'custom', message: 'Missing generation date' });
    return z.NEVER;
  }
  return {
    id: entry.id, createdAt, model: entry.address_as ?? entry.model,
    inputTokens: entry.prompt_tokens, outputTokens: entry.completion_tokens,
    totalTokens: entry.total_tokens, costRub: entry.cost_rub,
  };
});
const pageSchema = z.object({
  data: z.array(generationSchema), page: z.int().positive(), limit: z.int().positive(), total: z.int().nonnegative(),
});

export async function listPlusVibeGenerations(
  key: string | undefined, query: GenerationsQuery, signal: AbortSignal, fetchRequest = globalThis.fetch,
): Promise<GenerationsResult> {
  if (!key) return { ok: false, reason: 'no-key' };
  const url = new URL(`${PLUSVIBE_PROFILE.baseURL}/generations`);
  url.search = new URLSearchParams({
    key: 'current', page: String(query.page), limit: String(PAGE_SIZE), dateFrom: query.dateFrom, dateTo: query.dateTo,
  }).toString();
  const result = await requestPlusVibeBilling(fetchRequest, url, key, signal, pageSchema);
  if (signal.aborted || !result || result.page !== query.page) return { ok: false, reason: 'unavailable' };
  return { ok: true, entries: result.data, hasMore: result.data.length > 0 && result.page * result.limit < result.total };
}
