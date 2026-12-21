export type BillingMetric = 'balance' | 'spendToday' | 'spendMonth' | 'requestsToday';

export interface BillingReading {
  value: number;
  updatedAt: number;
  stale: boolean;
}

export interface PlusVibeBilling {
  status: 'no-key' | 'ready' | 'partial' | 'unavailable';
  readings: Partial<Record<BillingMetric, BillingReading>>;
}
