import { expect, it, vi } from 'vitest';
import { listPolzaGenerations, loadPolzaBilling } from './polza-billing';

const signal = new AbortController().signal;
it('keeps wallet and key totals separate and marks failed readings stale', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ amount: '20.00000000', available: '0', reservedAmount: '1' }))
    .mockResolvedValueOnce(Response.json({ usage: 10, usage_daily: 0, usage_weekly: 2, usage_monthly: 5,
      limit: 5, limit_remaining: 0, limit_reset: 'monthly' }))
    .mockResolvedValueOnce(Response.json({ amount: '30', available: '20' }))
    .mockRejectedValueOnce(new Error());
  const first = await loadPolzaBilling('fixture', signal, request, { status: 'unavailable', readings: {} });
  expect(request.mock.calls.map(([url]) => String(url))).toEqual([
    'https://polza.ai/api/v2/balance', 'https://polza.ai/api/v1/key',
  ]);
  expect(first).toMatchObject({ status: 'ready', limitReset: 'monthly', readings: {
    available: { value: 0 }, balance: { value: 20 }, spendToday: { value: 0 }, remaining: { value: 0 },
  } });
  const next = await loadPolzaBilling('fixture', signal, request, first);
  expect(next).toMatchObject({ status: 'partial', readings: { spendMonth: { stale: true }, available: { value: 20 } } });
  expect(next.readings.reserved).toBeUndefined();
});
it('maps generation costs, usage and pagination', async () => {
  const createdAt = '2026-01-01T00:00:00Z';
  const result = await listPolzaGenerations('fixture', { page: 1, dateFrom: createdAt, dateTo: createdAt }, signal,
    async () => Response.json({ meta: { page: 1, totalPages: 2 }, items: [
      { id: '1', createdAt, model: 'test', cost: '0.00015', usage: { prompt_tokens: 2 } },
    ] }));
  expect(result).toMatchObject({ ok: true, hasMore: true, entries: [{ costRub: 0.00015, inputTokens: 2 }] });
});
