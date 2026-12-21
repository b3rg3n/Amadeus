import { expect, it, vi } from 'vitest';
import { findModelPrice } from '../renderer/src/model-price';
import { listPlusVibePricing } from './plusvibe-pricing';

it('сохраняет ставки и валюту, различает основной и закреплённые варианты', async () => {
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ currency: 'RUB', data: [
    { model: 'example', variants: [
      { addressAs: 'example', pinAs: 'example:network', providerAlias: 'network', isDefault: true, inputRub: 0.0000123456789, outputRub: 12.3456789 },
      { addressAs: 'example:openrouter/host', providerAlias: 'openrouter/host', isDefault: false, inputRub: 3, outputRub: 0 },
      { addressAs: 'example:broken', inputRub: null, outputRub: 7 },
    ] },
    { model: 'another', variants: [{ addressAs: 'another:network', inputRub: 11, outputRub: 14 }] },
    { model: 'broken' },
  ] }));
  const pricing = await listPlusVibePricing('fixture-key', new AbortController().signal, fetchRequest);
  expect(fetchRequest).toHaveBeenCalledOnce();
  expect(fetchRequest.mock.calls[0][0]).toBe('https://plusvibeapi.ru/v1/pricing');
  expect(fetchRequest.mock.calls[0][1]).toMatchObject({ headers: { Authorization: 'Bearer fixture-key' }, redirect: 'error' });
  expect(pricing?.currency).toBe('RUB');
  expect(findModelPrice(pricing!, 'vendor/example')).toMatchObject({ inputPerMillion: 0.0000123456789, outputPerMillion: 12.3456789 });
  expect(findModelPrice(pricing!, 'vendor/example:network')?.isDefault).toBe(true);
  expect(findModelPrice(pricing!, 'vendor/example:openrouter/host')?.outputPerMillion).toBe(0);
  for (const id of ['vendor/example:broken', 'another', 'missing']) expect(findModelPrice(pricing!, id)).toBeUndefined();
});

it('не отправляет запрос без ключа и обрабатывает недоступность тарифов отдельно', async () => {
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
  const { signal } = new AbortController();
  await expect(listPlusVibePricing(undefined, signal, fetchRequest)).resolves.toBeUndefined();
  expect(fetchRequest).not.toHaveBeenCalled();
  await expect(listPlusVibePricing('fixture-key', signal, fetchRequest)).resolves.toBeUndefined();
});
