import { GO_CHAT as baseURL, GO_ROOT as root, GO_CLIENT } from '../opencode-endpoint';
import { z } from 'zod';
import { ProviderKeyStore, type KeyEncryption } from '../provider-key-store';
import type { ExtraConnection } from './extra';
import type { BillingAdapter } from './billing';
import { limit, label, mergeModel } from './catalog';
import type { ModelInfo } from '../../shared/model-catalog';
import { classifyResponse } from '../openai-client';

const id = 'edac11e9-b9a6-4041-9260-911bd1e11886';
const slot = 'opencode-go';
const name = 'OpenCode Go';
const flag = z.object({ supported: z.boolean() }).optional().catch(undefined);
const catalog = z.object({ data: z.array(z.object({
  id: z.string().trim().min(1).max(1024), type: z.string(), name: label,
  limit: z.object({ context: limit, output: limit }).optional(),
  capabilities: z.object({ tools: flag, vision: flag, reasoning: flag }).optional(),
})) });
const meter = z.object({ status: z.enum(['ok', 'rate-limited']), percent: z.number().min(0).max(100), resetsAt: z.iso.datetime({ offset: true }) });
const meters = z.object({ usage: z.object({ rolling: meter, weekly: meter, monthly: meter }) });

function get(path: 'usage' | 'models', key: string, request: typeof fetch, signal: AbortSignal) {
  return request(`${root}/v1/${path}`, {
    headers: { Authorization: `Bearer ${key}`, 'User-Agent': GO_CLIENT, Accept: 'application/json' },
    signal, redirect: 'error',
  });
}

const billing: BillingAdapter = {
  display: {
    name, currency: '%', header: 'rolling',
    description: 'Использовано из лимитов подписки. В панели показан расход за пятичасовое окно. При включённом Use balance сервис может списывать средства сверх лимита.',
    rows: [['rolling', '5 часов'], ['weekly', 'Неделя'], ['monthly', 'Месяц']],
  },
  async load(key, signal, request) {
    const response = await get('usage', key, request, AbortSignal.any([signal, AbortSignal.timeout(5000)]));
    if (!response.ok) throw new Error('Лимиты OpenCode Go недоступны');
    const { usage } = meters.parse(await response.json());
    const updatedAt = Date.now();
    const reading = (item: z.infer<typeof meter>) => ({
      value: item.percent / 100, resetsAt: Date.parse(item.resetsAt), updatedAt, stale: false,
    });
    return { status: 'ready', readings: { rolling: reading(usage.rolling), weekly: reading(usage.weekly), monthly: reading(usage.monthly) } };
  },
};

export function openCodeGo(directory: string, encryption: KeyEncryption): ExtraConnection {
  const store = new ProviderKeyStore(directory, encryption, id, baseURL);
  return {
    slot,
    restore: async (key, confirm) => await store.save(key, { confirm }) === 'encrypted',
    provider: {
      id, billing, search: () => false,
      connect: async () => ({ baseURL, key: await store.loadKey() }),
      async listModels({ key }) {
        if (!key) return { ok: false, reason: 'no-key' };
        try {
          const response = await get('models', key, globalThis.fetch, AbortSignal.timeout(15000));
          if (!response.ok) return { ok: false, reason: classifyResponse(response.status) };
          const models = new Map<string, ModelInfo>();
          for (const item of catalog.parse(await response.json()).data) {
            if (item.type !== 'chat') continue;
            mergeModel(models, {
              id: item.id, name: item.name ?? item.id, contextWindow: item.limit?.context, maxOutputTokens: item.limit?.output,
              capabilities: { tools: item.capabilities?.tools?.supported, vision: item.capabilities?.vision?.supported,
                reasoning: item.capabilities?.reasoning?.supported, streaming: true },
            });
          }
          return { ok: true, models: [...models.values()] };
        } catch { return { ok: false, reason: 'unavailable' }; }
      },
    },
    async row() {
      const storage = await store.loadStorage().catch(() => undefined);
      return { slot, id, name, baseURL, fields: 'key', billing: true, manualModel: false, activateOnSave: true,
        storage: storage ?? 'unavailable', unavailable: !storage };
    },
    async write({ key, baseURL, name, previousId }) {
      if (baseURL !== undefined || name !== undefined || previousId !== undefined) throw new Error('Ожидался только ключ');
      if (key === null) await store.remove(); else await store.save(key);
    },
  };
}
