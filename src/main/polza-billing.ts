import { z } from 'zod';
import { POLZA_PROFILE } from '../shared/compatible-provider';
import type { PlusVibeBilling } from '../shared/plusvibe-billing';
import type { GenerationsQuery, GenerationsResult } from '../shared/plusvibe-generations';
import { requestPlusVibeBilling as request } from './plusvibe-billing-request';

const base = POLZA_PROFILE.baseURL;
const money = z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/).transform(Number)]).pipe(z.number());
const walletSchema = z.object({
  amount: money, available: money, reservedAmount: money.optional(), spentAmount: money.optional(),
});
const usageSchema = z.object({
  usage: money, usage_daily: money, usage_weekly: money, usage_monthly: money,
  limit: money.nullish(), limit_remaining: money.nullish(),
  limit_reset: z.enum(['daily', 'weekly', 'monthly', 'never']).nullish(),
});

export async function loadPolzaBilling(key: string, signal: AbortSignal, fetchRequest: typeof fetch,
  previous: PlusVibeBilling): Promise<PlusVibeBilling> {
  const [wallet, usage] = await Promise.all([
    request(fetchRequest, new URL('/api/v2/balance', base), key, signal, walletSchema),
    request(fetchRequest, `${base}/key`, key, signal, usageSchema),
  ]);
  const readings: PlusVibeBilling['readings'] = {};
  const updatedAt = Date.now();
  for (const [metric, reading] of Object.entries(previous.readings)) {
    const fromWallet = ['balance', 'available', 'reserved', 'spent'].includes(metric);
    if (!(fromWallet ? wallet : usage)) Object.assign(readings, { [metric]: { ...reading, stale: true } });
  }
  const values = {
    balance: wallet?.amount, available: wallet?.available, reserved: wallet?.reservedAmount, spent: wallet?.spentAmount,
    spendToday: usage?.usage_daily, spendWeek: usage?.usage_weekly, spendMonth: usage?.usage_monthly,
    spendTotal: usage?.usage, limit: usage?.limit, remaining: usage?.limit_remaining,
  };
  for (const [metric, value] of Object.entries(values)) {
    if (value != null) Object.assign(readings, { [metric]: { value, updatedAt, stale: false } });
  }
  return {
    status: wallet && usage ? 'ready' : wallet || usage ? 'partial' : 'unavailable', readings,
    limitReset: usage ? usage.limit_reset : previous.limitReset,
  };
}

const tokens = z.int().nonnegative().optional().catch(undefined);
const historySchema = z.object({
  items: z.array(z.object({
    id: z.string(), model: z.string(), createdAt: z.iso.datetime({ offset: true }), cost: money.nullish(),
    usage: z.object({ prompt_tokens: tokens, completion_tokens: tokens, total_tokens: tokens }).nullish(),
  })),
  meta: z.object({ page: z.int(), totalPages: z.int() }),
});

export async function listPolzaGenerations(key: string | undefined, query: GenerationsQuery,
  signal: AbortSignal, fetchRequest = globalThis.fetch): Promise<GenerationsResult> {
  if (!key) return { ok: false, reason: 'no-key' };
  const url = new URL(`${base}/history/generations`);
  url.search = new URLSearchParams({ ...query, page: String(query.page), limit: '20', status: 'completed' }).toString();
  const result = await request(fetchRequest, url, key, signal, historySchema);
  if (signal.aborted || !result || result.meta.page !== query.page) return { ok: false, reason: 'unavailable' };
  return {
    ok: true, hasMore: result.meta.page < result.meta.totalPages,
    entries: result.items.map(({ id, model, createdAt, cost, usage }) => ({
      id, model, createdAt, costRub: cost ?? undefined, inputTokens: usage?.prompt_tokens,
      outputTokens: usage?.completion_tokens, totalTokens: usage?.total_tokens,
    })),
  };
}
