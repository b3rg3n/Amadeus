import type { BillingSnapshot, BillingUpdate, BillingDisplay } from '../../shared/billing';
import type { GenerationsQuery, GenerationsResult } from '../../shared/generations';

const AUTO_REFRESH_INTERVAL = 15_000;
export interface BillingAdapter {
  display: BillingDisplay;
  load(key: string, signal: AbortSignal, request: typeof fetch, previous: BillingSnapshot): Promise<BillingSnapshot>;
  history?(key: string | undefined, query: GenerationsQuery, signal: AbortSignal): Promise<GenerationsResult>;
}

export class BillingService {
  private snapshot: BillingSnapshot = { status: 'unavailable', readings: {} };
  private pending?: { controller: AbortController; promise: Promise<void> };
  private timer?: ReturnType<typeof setTimeout>;
  private settlement?: ReturnType<typeof setTimeout>;
  private lastStartedAt = -Infinity;

  constructor(
    private readonly loadKey: () => Promise<string | undefined>,
    private readonly publish: (billing: BillingSnapshot) => void,
    private readonly loader: BillingAdapter["load"],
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
    this.scheduleCheck(2_000);
    // A manual refresh can precede settlement. Keep one final check for the latest charge.
    clearTimeout(this.settlement);
    this.settlement = setTimeout(() => {
      this.settlement = undefined;
      this.scheduleCheck(0);
    }, 60_000);
  }

  private scheduleCheck(minDelay: number): void {
    if (this.timer) return;
    const delay = Math.max(minDelay, AUTO_REFRESH_INTERVAL - (performance.now() - this.lastStartedAt));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      // A summary started before the charge may still be in flight.
      const active = this.pending;
      if (!active) void this.refresh();
      else void active.promise.then(() => {
        if (!active.controller.signal.aborted && !this.pending) this.scheduleCheck(2_000);
      });
    }, delay);
  }

  reset(): void {
    clearTimeout(this.settlement);
    this.settlement = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending?.controller.abort();
    this.pending = undefined;
    this.snapshot = { status: 'unavailable', readings: {} };
    this.lastStartedAt = -Infinity;
  }

  private async load(signal: AbortSignal): Promise<void> {
    let next: BillingSnapshot;
    try {
      const key = await this.loadKey();
      if (signal.aborted) return;
      next = key ? await this.loader(key, signal, this.fetchRequest, this.snapshot)
        : { status: 'no-key', readings: {} };
    } catch {
      const readings = Object.fromEntries(Object.entries(this.snapshot.readings)
        .map(([metric, reading]) => [metric, { ...reading, stale: true }]));
      next = { ...this.snapshot, readings, status: 'unavailable' };
    }
    if (signal.aborted) return;
    this.snapshot = next;
    this.publish(next);
  }
}

export class BillingSession {
  private readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  readonly service: BillingService;

  constructor(readonly providerId: string, readonly revision: number, private readonly adapter: BillingAdapter,
    private readonly key: () => Promise<string | undefined>, private readonly send: (update: BillingUpdate) => void) {
    this.service = new BillingService(key, snapshot => this.publish(snapshot), adapter.load);
  }

  publish(snapshot?: BillingSnapshot) {
    if (!this.signal.aborted) this.send({ providerId: this.providerId, revision: this.revision,
      display: this.adapter.display, hasHistory: !!this.adapter.history, snapshot });
  }

  close() {
    this.controller.abort();
    this.service.reset();
  }

  async history(revision: number, query: GenerationsQuery): Promise<GenerationsResult> {
    const unavailable = { ok: false, reason: 'unavailable' } as const;
    if (this.signal.aborted || revision !== this.revision || !this.adapter.history) return unavailable;
    try {
      const key = await this.key();
      if (this.signal.aborted) return unavailable;
      const result = await this.adapter.history(key, query, this.signal);
      return this.signal.aborted ? unavailable : result;
    } catch { return unavailable; }
  }
}
