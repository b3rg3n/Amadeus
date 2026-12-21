import { z } from 'zod';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import type { BillingMetric, PlusVibeBilling } from '../shared/plusvibe-billing';

const AUTO_REFRESH_INTERVAL = 15_000;
const REQUEST_TIMEOUT = 5_000;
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

export class PlusVibeBillingService {
  private readings: PlusVibeBilling['readings'] = {};
  private pending?: { controller: AbortController; promise: Promise<void> };
  private timer?: ReturnType<typeof setTimeout>;
  private lastStartedAt = -Infinity;

  constructor(
    private readonly loadKey: () => Promise<string | undefined>,
    private readonly publish: (billing: PlusVibeBilling) => void,
    private readonly fetchRequest = globalThis.fetch,
  ) {}

  refresh(): Promise<void> {
    if (this.pending) return this.pending.promise;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.lastStartedAt = performance.now();
    const controller = new AbortController();
    const promise = this.load(controller.signal).finally(() => {
      if (this.pending?.controller === controller) this.pending = undefined;
    });
    this.pending = { controller, promise };
    return promise;
  }

  afterChat(): void {
    if (this.timer) return;
    const delay = Math.max(0, AUTO_REFRESH_INTERVAL - (performance.now() - this.lastStartedAt));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.refresh();
    }, delay);
  }

  reset(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending?.controller.abort();
    this.pending = undefined;
    this.readings = {};
    this.lastStartedAt = -Infinity;
  }

  private async load(signal: AbortSignal): Promise<void> {
    let status: PlusVibeBilling['status'] = 'unavailable';
    let values: Partial<Record<BillingMetric, number>> = {};
    try {
      const key = await this.loadKey();
      if (signal.aborted) return;
      if (key) {
        const summary = await this.request(summaryUrl, key, signal, summarySchema);
        values = {
          balance: summary?.balanceRub,
          spendToday: summary?.spendTodayRub,
          spendMonth: summary?.spendMonthRub,
          requestsToday: summary?.requestsToday,
        };
        if (!signal.aborted && values.balance === undefined) {
          values.balance = (await this.request(balanceUrl, key, signal, balanceSchema))?.balance_rub;
        }
        const count = metrics.filter((metric) => values[metric] !== undefined).length;
        status = count === metrics.length ? 'ready' : count ? 'partial' : 'unavailable';
      } else {
        status = 'no-key';
      }
    } catch {
      // A key storage failure is reported as unavailable without exposing its details.
    }
    if (signal.aborted) return;

    const readings: PlusVibeBilling['readings'] = {};
    const updatedAt = Date.now();
    if (status !== 'no-key') {
      for (const metric of metrics) {
        const value = values[metric];
        const previous = this.readings[metric];
        if (value !== undefined) readings[metric] = { value, updatedAt, stale: false };
        else if (previous) readings[metric] = { ...previous, stale: true };
      }
    }
    this.readings = readings;
    this.publish({ status, readings });
  }

  private async request<T>(url: string | URL, key: string, signal: AbortSignal, schema: z.ZodType<T>): Promise<T | undefined> {
    try {
      const response = await this.fetchRequest(url, {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT)]),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return;
      }
      const parsed = schema.safeParse(await response.json());
      if (parsed.success) return parsed.data;
    } catch {
      // Billing failures never affect the chat and the response is not logged.
    }
  }
}
