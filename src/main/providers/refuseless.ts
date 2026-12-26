import { z } from 'zod';
import { requestBilling } from '../billing-request';
import type { BillingAdapter } from './billing';

export const REFUSELESS_URL = 'https://api.refuseless.com/v1';
const credits = z.object({
  object: z.literal('credits'), unit: z.literal('usd'), updated_at: z.int().positive(),
  balance: z.number(), available: z.number(), reserved: z.number(),
  key_spent: z.number(), key_limit: z.number().nullable(),
});

export const refuselessBilling: BillingAdapter = {
  display: {
    name: 'Refuseless', currency: 'USD', header: 'available',
    description: 'Доступная сумма учитывает резерв и лимиты. Подписка и промокредиты не входят в баланс.',
    rows: [
      ['available', 'Доступно по ключу'], ['balance', 'Баланс аккаунта'], ['reserved', 'В резерве'],
      ['spendTotal', 'Списано по ключу за всё время'], ['limit', 'Остаток лимита ключа или рабочей области'],
    ],
  },
  async load(key, signal, request) {
    const data = await requestBilling(request, `${REFUSELESS_URL}/credits`, key, signal, credits);
    // BillingService keeps the last readings marked stale on failure.
    if (!data) throw new Error('Refuseless: баланс недоступен');
    const reading = (value: number) => ({ value, updatedAt: data.updated_at * 1000, stale: false });
    return { status: 'ready', readings: {
      available: reading(data.available), balance: reading(data.balance), reserved: reading(data.reserved),
      spendTotal: reading(data.key_spent), ...(data.key_limit === null ? {} : { limit: reading(data.key_limit) }),
    } };
  },
};
