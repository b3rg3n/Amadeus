export type BillingMetric = 'balance' | 'spendToday' | 'spendMonth' | 'requestsToday'
  | 'available' | 'reserved' | 'spent' | 'spendWeek' | 'spendTotal' | 'limit' | 'remaining' | 'rolling' | 'weekly' | 'monthly';

export interface BillingReading {
  value: number;
  updatedAt: number;
  stale: boolean;
  resetsAt?: number;
}

export interface BillingSnapshot {
  limitReset?: 'daily' | 'weekly' | 'monthly' | 'never' | null;
  status: 'no-key' | 'ready' | 'partial' | 'unavailable';
  readings: Partial<Record<BillingMetric, BillingReading>>;
}
export interface BillingDisplay {
  name: string;
  currency: string;
  header: 'balance' | 'available' | 'rolling';
  description: string;
  rows: [BillingMetric, string][];
}

export interface BillingUpdate {
  providerId: string;
  revision: number;
  display: BillingDisplay;
  hasHistory: boolean;
  snapshot?: BillingSnapshot;
}
