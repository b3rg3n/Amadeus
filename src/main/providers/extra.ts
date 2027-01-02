import { openCodeGo } from './opencode-go';
import { join } from 'node:path';
import type { ConnectionChange, ConnectionProfile } from '../../shared/connections';
import { saveCompatibleSchema } from '../../shared/compatible-provider';
import { CompatibleProfileStore } from '../compatible-profile-store';
import { ProviderKeyStore, type KeyEncryption } from '../provider-key-store';
import { listOpenAIModels } from '../openai-models';
import type { AIProvider } from './registry';
import { REFUSELESS_URL, refuselessBilling } from './refuseless';

export interface ExtraConnection {
  slot: string;
  provider: AIProvider;
  row(): Promise<ConnectionProfile>;
  restore(key: string, confirm: (replace: boolean) => Promise<boolean>): Promise<boolean>;
  write(change: ConnectionChange): Promise<void>;
}

const defaults = { fields: 'key', billing: false, manualModel: true, activateOnSave: true } as const;

// Local catalog: the subscription and metered endpoints must never fall back to each other.
function zai(directory: string, encryption: KeyEncryption, coding: boolean): ExtraConnection {
  const slot = coding ? 'zai-coding' : 'zai';
  const id = coding ? '91ab2c69-d53a-401b-b71e-e40483e738ad' : '8472d243-9bd9-424a-ab5a-4df72fe01e58';
  const name = coding ? 'Z.AI Coding Plan' : 'Z.AI API';
  const baseURL = coding ? 'https://api.z.ai/api/coding/paas/v4' : 'https://api.z.ai/api/paas/v4';
  const store = new ProviderKeyStore(directory, encryption, id, baseURL);
  const models = ['glm-5.4', 'glm-5.3', 'glm-5.2', 'glm-5.1', 'glm-5', 'glm-4.7', 'glm-4.6'];
  if (!coding) models.push('glm-5.3-flash', 'glm-5.3-flashx');
  return {
    slot,
    restore: async (key, confirm) => await store.save(key, { confirm }) === 'encrypted',
    provider: {
      id, search: () => false,
      connect: async () => ({ baseURL, key: await store.loadKey() }),
      listModels: async ({ key }) => !key ? { ok: false, reason: 'no-key' } : {
        ok: true, models: models.map(model => ({ id: model, name: model,
          contextWindow: ['glm-5.4', 'glm-5.3', 'glm-5.2'].includes(model) || model.includes('flash') ? 1000000 : 200000,
          capabilities: { tools: true, streaming: true, vision: model.includes('flash') },
        })),
      },
    },
    async row() {
      const storage = await store.loadStorage().catch(() => undefined);
      return { ...defaults, slot, id, name, baseURL, storage: storage ?? 'unavailable', unavailable: !storage };
    },
    async write({ key, baseURL, name, previousId }) {
      if (baseURL !== undefined || name !== undefined || previousId !== undefined) throw new Error('Ожидался только ключ');
      if (key === null) await store.remove(); else await store.save(key);
    },
  };
}

function refuseless(directory: string, encryption: KeyEncryption): ExtraConnection {
  const slot = 'refuseless';
  const name = 'Refuseless';
  const id = 'c6b5adce-f871-4a77-9b15-8c7a6ba65a45';
  const baseURL = REFUSELESS_URL;
  const store = new CompatibleProfileStore(join(directory, slot), encryption);
  return {
    slot,
    restore: async (key, confirm) => (await store.save({ baseURL, name, apiType: 'openai', useKey: true, key }, { confirm })).hasKey,
    provider: {
      id, search: () => false,
      async connect() {
        const profile = await store.load();
        if (!profile?.useKey || profile.baseURL !== baseURL) throw new Error('Настройте Refuseless');
        return store.credentials(profile.id);
      },
      billing: refuselessBilling,
      listModels: ({ key }) => listOpenAIModels(baseURL, key, 'refuseless'),
    },
    async row() {
      const row = { ...defaults, slot, name, id, baseURL, billing: true };
      try {
        const p = await store.load();
        return { ...row, storage: !p?.useKey ? 'none' : p.baseURL !== baseURL ? 'unavailable' : p.temporaryKey ? 'memory' : p.hasKey ? 'encrypted' : 'unavailable' };
      } catch { return { ...row, storage: 'unavailable', unavailable: true }; }
    },
    async write({ key, baseURL: override, name: customName, previousId }) {
      if (override !== undefined || customName !== undefined || previousId !== undefined) throw new Error('Ожидался только ключ');
      await store.save(saveCompatibleSchema.parse({ baseURL, name, apiType: 'openai', useKey: key !== null, key: key ?? undefined }));
    },
  };
}

export function extraConnections(directory: string, encryption: KeyEncryption) {
  return [refuseless(directory, encryption), zai(directory, encryption, false), zai(directory, encryption, true), openCodeGo(directory, encryption)];
}
