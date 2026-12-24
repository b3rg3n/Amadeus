import { expect, it, vi } from 'vitest';
import { BillingSession, type BillingAdapter } from './billing';
import type { BillingSnapshot } from '../../shared/plusvibe-billing';
import type { GenerationsResult } from '../../shared/plusvibe-generations';

const query = { page: 1, dateFrom: '2026-01-01T00:00:00Z', dateTo: '2026-01-02T00:00:00Z' };
const snapshot: BillingSnapshot = { status: 'ready', readings: { balance: { value: 4, updatedAt: 100, stale: false } } };
const adapter: BillingAdapter = {
  display: { name: 'Test', currency: 'USD', header: 'balance', description: '', rows: [['balance', 'Balance']] },
  load: async () => snapshot,
};

it('publishes currency and hides unsupported history without loading credentials again', async () => {
  const send = vi.fn();
  const key = vi.fn(async () => 'fixture');
  const session = new BillingSession('test', 2, adapter, key, send);
  await session.service.refresh();
  expect(send).toHaveBeenCalledWith({ providerId: 'test', revision: 2, display: adapter.display, snapshot, hasHistory: false });
  expect((await session.history(2, query)).ok).toBe(false);
  expect(key).toHaveBeenCalledTimes(1);
});

it('rejects history queries for previous keys before reading credentials', async () => {
  const key = vi.fn(async () => 'fixture');
  const session = new BillingSession('test', 3, { ...adapter, history: vi.fn() }, key, vi.fn());
  expect((await session.history(2, query)).ok).toBe(false);
  expect(key).not.toHaveBeenCalled();
});

it('discards late summary and history even if the adapter ignores cancellation', async () => {
  let finish!: (result: GenerationsResult) => void;
  let resolve!: (result: BillingSnapshot) => void;
  const send = vi.fn();
  const session = new BillingSession('test', 1, {
    ...adapter,
    history: () => new Promise(done => { finish = done; }),
    load: () => new Promise(done => { resolve = done; }),
  }, async () => 'fixture', send);
  const summary = session.service.refresh();
  const page = session.history(1, query);
  await Promise.resolve();
  session.close();
  finish({ ok: true, entries: [], hasMore: false });
  resolve(snapshot);
  await summary;
  expect(send).not.toHaveBeenCalled();
  expect((await page).ok).toBe(false);
});
