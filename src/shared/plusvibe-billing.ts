export type BillingMetric = 'balance' | 'spendToday' | 'spendMonth' | 'requestsToday'
  | 'available' | 'reserved' | 'spent' | 'spendWeek' | 'spendTotal' | 'limit' | 'remaining';

export interface BillingReading {
  value: number;
  updatedAt: number;
  stale: boolean;
}

export interface PlusVibeBilling {
  limitReset?: 'daily' | 'weekly' | 'monthly' | 'never' | null;
  status: 'no-key' | 'ready' | 'partial' | 'unavailable';
  readings: Partial<Record<BillingMetric, BillingReading>>;
}
