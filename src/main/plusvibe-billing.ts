import { z } from 'zod';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import type { BillingMetric, BillingSnapshot } from '../shared/plusvibe-billing';
import { requestPlusVibeBilling } from './plusvibe-billing-request';

const summaryUrl = new URL('/api/key/usage', PLUSVIBE_PROFILE.baseURL);
const balanceUrl = `${PLUSVIBE_PROFILE.baseURL}/balance`;
const amount = z.number().optional().catch(undefined);
const summarySchema = z.object({
  balanceRub: amount,
  spendTodayRub: amount,
  spendMonthRub: amount,
  requestsToday: z.int().nonnegative().optional().catch(undefined),
});
const balanceSchema = z.object({ balance_rub: z.number(), currency: z.literal('RUB').optional() });
const metrics: BillingMetric[] = ['balance', 'spendToday', 'spendMonth', 'requestsToday'];

export async function loadPlusVibeBilling(key: string, signal: AbortSignal, request: typeof fetch,
  snapshot: BillingSnapshot): Promise<BillingSnapshot> {
  let values: Partial<Record<BillingMetric, number>>;
  const summary = await requestPlusVibeBilling(request, summaryUrl, key, signal, summarySchema);
  values = {
    balance: summary?.balanceRub,
    spendToday: summary?.spendTodayRub,
    spendMonth: summary?.spendMonthRub,
    requestsToday: summary?.requestsToday,
  };
  if (!signal.aborted && values.balance === undefined) {
    values.balance = (await requestPlusVibeBilling(request, balanceUrl, key, signal, balanceSchema))?.balance_rub;
  }
  const count = metrics.filter((metric) => values[metric] !== undefined).length;
  const status = count === metrics.length ? 'ready' : count ? 'partial' : 'unavailable';
  const readings: BillingSnapshot['readings'] = {};
  const updatedAt = Date.now();
  for (const metric of metrics) {
    const value = values[metric];
    const previous = snapshot.readings[metric];
    if (value !== undefined) readings[metric] = { value, updatedAt, stale: false };
    else if (previous) readings[metric] = { ...previous, stale: true };
  }
  return { status, readings };
}
