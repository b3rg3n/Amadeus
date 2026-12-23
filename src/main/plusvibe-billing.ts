import { z } from 'zod';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import type { BillingMetric, PlusVibeBilling } from '../shared/plusvibe-billing';
import { requestPlusVibeBilling } from './plusvibe-billing-request';

const AUTO_REFRESH_INTERVAL = 15_000;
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
  private snapshot: PlusVibeBilling = { status: 'unavailable', readings: {} };
  private pending?: { controller: AbortController; promise: Promise<void> };
  private timer?: ReturnType<typeof setTimeout>;
  private lastStartedAt = -Infinity;

  constructor(
    private readonly loadKey: () => Promise<string | undefined>,
    private readonly publish: (billing: PlusVibeBilling) => void,
    private readonly fetchRequest = globalThis.fetch,
    private readonly customLoader?: (key: string, signal: AbortSignal, request: typeof fetch,
      previous: PlusVibeBilling) => Promise<PlusVibeBilling>,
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
    this.snapshot = { status: 'unavailable', readings: {} };
    this.lastStartedAt = -Infinity;
  }

  private async load(signal: AbortSignal): Promise<void> {
    let status: PlusVibeBilling['status'] = 'unavailable';
    let values: Partial<Record<BillingMetric, number>> = {};
    try {
      const key = await this.loadKey();
      if (signal.aborted) return;
      if (key && this.customLoader) {
        const snapshot = await this.customLoader(key, signal, this.fetchRequest, this.snapshot);
        if (signal.aborted) return;
        this.snapshot = snapshot;
        this.publish(snapshot);
        return;
      }
      if (key) {
        const summary = await requestPlusVibeBilling(this.fetchRequest, summaryUrl, key, signal, summarySchema);
        values = {
          balance: summary?.balanceRub,
          spendToday: summary?.spendTodayRub,
          spendMonth: summary?.spendMonthRub,
          requestsToday: summary?.requestsToday,
        };
        if (!signal.aborted && values.balance === undefined) {
          values.balance = (await requestPlusVibeBilling(this.fetchRequest, balanceUrl, key, signal, balanceSchema))?.balance_rub;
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
        const previous = this.snapshot.readings[metric];
        if (value !== undefined) readings[metric] = { value, updatedAt, stale: false };
        else if (previous) readings[metric] = { ...previous, stale: true };
      }
    }
    this.snapshot = { status, readings };
    this.publish(this.snapshot);
  }
}
