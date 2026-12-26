import { afterEach, expect, it, vi } from 'vitest';
import { BillingService } from './providers/billing';
import { loadPlusVibeBilling } from './plusvibe-billing';

afterEach(() => vi.useRealTimers());

it('uses the documented URL and fields, including zero, and preserves stale readings on failure', async () => {
  const fetchRequest = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ balanceRub: 0, spendTodayRub: 0, spendMonthRub: 18.305, requestsToday: 0 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ balance_rub: 42, currency: 'RUB' }))
    .mockRejectedValue(new Error('offline'));
  const publish = vi.fn();
  const service = new BillingService(async () => 'fixture-key', publish, loadPlusVibeBilling, fetchRequest);
  await service.refresh();
  expect(String(fetchRequest.mock.calls[0][0])).toBe('https://plusvibeapi.ru/api/key/usage');
  expect(fetchRequest.mock.calls[0][1]).toMatchObject({ headers: { Authorization: 'Bearer fixture-key' }, redirect: 'error' });
  const [initial] = publish.mock.lastCall!;
  expect(initial).toMatchObject({ status: 'ready', readings: {
    balance: { value: 0, stale: false }, spendToday: { value: 0 }, spendMonth: { value: 18.305 }, requestsToday: { value: 0 },
  } });
  await service.refresh();
  expect(fetchRequest.mock.calls[2][0]).toBe('https://plusvibeapi.ru/v1/balance');
  expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'partial', readings: {
    ...initial.readings,
    balance: expect.objectContaining({ value: 42, stale: false }),
    spendToday: { ...initial.readings.spendToday, stale: true },
    spendMonth: { ...initial.readings.spendMonth, stale: true },
    requestsToday: { ...initial.readings.requestsToday, stale: true },
  } }));
  await service.refresh();
  expect(publish.mock.lastCall![0]).toMatchObject({ status: 'unavailable', readings: { balance: { value: 42, stale: true } } });
});

it('deduplicates in-flight requests and coalesces chat completions into a delayed refresh', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const fetchRequest = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ balanceRub: 5 }));
  const publish = vi.fn();
  const service = new BillingService(async () => 'fixture-key', publish, loadPlusVibeBilling, fetchRequest);
  const refresh = service.refresh();
  expect(service.refresh()).toBe(refresh);
  await refresh;
  service.afterChat();
  service.afterChat();
  await vi.advanceTimersByTimeAsync(14_999);
  expect(fetchRequest).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchRequest).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenLastCalledWith({ status: 'partial', readings: { balance: expect.objectContaining({ value: 5 }) } });
});

it('rechecks after a slow summary that started before the completion', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  let finish!: () => void;
  const slow = new Promise<void>(resolve => { finish = resolve; });
  const load = vi.fn(async () => { await slow; return { status: 'partial' as const, readings: {} }; });
  const service = new BillingService(async () => 'fixture', vi.fn(), load);
  const first = service.refresh();
  service.afterChat();
  await vi.advanceTimersByTimeAsync(16_000);
  expect(load).toHaveBeenCalledTimes(1);
  finish();
  await first;
  await vi.advanceTimersByTimeAsync(2_001);
  expect(load).toHaveBeenCalledTimes(2);
});

it('cancels a scheduled balance check on reset', async () => {
  vi.useFakeTimers();
  const load = vi.fn();
  const service = new BillingService(async () => 'fixture', vi.fn(), load);
  service.afterChat();
  service.reset();
  await vi.advanceTimersByTimeAsync(90_000);
  expect(load).not.toHaveBeenCalled();
});

it('discards old-key results and makes no request after key removal', async () => {
  let key: string | undefined = 'old-key';
  let finish!: (response: Response) => void;
  const fetchRequest = vi.fn<typeof fetch>().mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const publish = vi.fn();
  const service = new BillingService(async () => key, publish, loadPlusVibeBilling, fetchRequest);
  const oldRefresh = service.refresh();
  await Promise.resolve();
  service.reset();
  key = undefined;
  await service.refresh();
  finish(Response.json({ balanceRub: 99 }));
  await oldRefresh;
  expect(fetchRequest).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledExactlyOnceWith({ status: 'no-key', readings: {} });
});

it('recovers stale readings once after the latest charge even after manual refresh', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const fetchRequest = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ balanceRub: 10 }))
    .mockRejectedValueOnce(new Error('summary offline'))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ balanceRub: 9 }));
  const publish = vi.fn();
  const service = new BillingService(async () => 'fixture', publish, loadPlusVibeBilling, fetchRequest);
  await service.refresh();
  service.afterChat();
  await vi.advanceTimersByTimeAsync(5_000);
  service.afterChat();
  await service.refresh();
  expect(publish.mock.calls.at(-1)?.[0].readings.balance).toMatchObject({ value: 10, stale: true });
  await vi.advanceTimersByTimeAsync(59_999);
  expect(fetchRequest).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(2);
  expect(publish.mock.calls.at(-1)?.[0].readings.balance.value).toBe(9);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(fetchRequest).toHaveBeenCalledTimes(4);
});
