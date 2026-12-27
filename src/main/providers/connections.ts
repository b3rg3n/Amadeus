import { createHash } from 'node:crypto';
import { apiKeySchema } from '../../shared/connections';
import { z } from 'zod';
import { PLUSVIBE_PROFILE } from '../../shared/plusvibe';
import { POLZA_PROFILE, LM_STUDIO_BASE_URL, saveCompatibleSchema, type CompatibleProfile } from '../../shared/compatible-provider';
import type { ConnectionProfile } from '../../shared/connections';
import type { CompatibleProfileStore } from '../compatible-profile-store';
import type { PolzaStore } from '../polza-store';
import type { PlusVibeKeyStore } from '../provider-key-store';

const change = z.strictObject({
  slot: z.string(), key: apiKeySchema.nullable().or(z.literal('')),
  deleteProfile: z.boolean().optional(), previousId: z.uuid().optional(), name: z.string().optional(), baseURL: z.string().optional(),
});

export function endpointService(url: string): `openai:${string}` {
  return `openai:${createHash('sha256').update(url).digest('hex')}`;
}

export function localRow(profile?: CompatibleProfile, local = profile ? profile.apiType === 'lm-studio' : true): ConnectionProfile {
  return {
    slot: local ? 'lm-studio' : 'openai', id: profile?.id, name: profile?.name ?? (local ? 'LM Studio' : 'OpenAI API'),
    baseURL: profile?.baseURL ?? (local ? LM_STUDIO_BASE_URL : ''), fields: local ? 'local' : 'openai',
    storage: local || !profile?.useKey ? 'none' : profile.temporaryKey ? 'memory' : profile.hasKey ? 'encrypted' : 'unavailable',
    billing: false, manualModel: !local, activateOnSave: true,
    cloudId: !local && profile ? endpointService(profile.baseURL) : undefined,
    search: local ? { name: PLUSVIBE_PROFILE.name, defaultMode: 'off',
      hint: 'Поисковая фраза уйдёт во внешний сервис PlusVibeAPI. Нужен его ключ.' } : undefined,
  };
}

export function connectionSettings(
  plus: Pick<PlusVibeKeyStore, 'loadConnection' | 'saveKey' | 'removeKey'>,
  polza: Pick<PolzaStore, 'loadStorage' | 'save' | 'remove'>,
  compatible: Pick<CompatibleProfileStore, 'load' | 'save'>,
  changed: (id?: string) => void,
  extras: import('./extra').ExtraConnection[] = [],
  openai?: import('../openai-profiles').OpenAIProfiles,
  customFirst = false,
) {
  const fixed = [
    {
      slot: 'plusvibe', profile: PLUSVIBE_PROFILE, manualModel: false, activateOnSave: false,
      storage: async () => (await plus.loadConnection()).keyStorage,
      write: (key: string | null) => key === null ? plus.removeKey() : plus.saveKey(key),
    },
    {
      slot: 'polza', profile: POLZA_PROFILE, manualModel: true, activateOnSave: true,
      hint: 'Только для моделей с подтверждённой поддержкой инструментов.',
      storage: () => polza.loadStorage(),
      write: (key: string | null) => key === null ? polza.remove() : polza.save(key),
    },
  ];
  async function cloudRow(adapter: typeof fixed[number]): Promise<ConnectionProfile> {
    const { id, name, baseURL } = adapter.profile;
    const storage = await adapter.storage().catch(() => undefined);
    return {
      slot: adapter.slot, id, name, baseURL, fields: 'key', billing: true,
      storage: storage ?? 'unavailable', unavailable: !storage,
      manualModel: adapter.manualModel, activateOnSave: adapter.activateOnSave,
      search: { name, defaultMode: 'auto', hint: adapter.hint },
    };
  }
  return {
    async list(): Promise<ConnectionProfile[]> {
      const rows = await Promise.all([...fixed.map(cloudRow), ...extras.map(extra => extra.row()),
      compatible.load().then(p => ({ ...localRow(p), legacySlot: customFirst ? undefined : 'compatible' }), () => ({ ...localRow(), unavailable: true })),
      ]);
      if (!openai) return rows;
      const custom = (await openai.list()).map(({ slot, profile }) => ({ ...localRow(profile, false), slot,
        legacySlot: customFirst && slot === 'openai' ? 'compatible' : undefined }));
      return [...rows, ...custom, { ...localRow(undefined, false), slot: 'openai-new' }];
    },
    async save(input: unknown): Promise<ConnectionProfile> {
      const result = change.safeParse(input);
      if (!result.success) throw new Error('Некорректные настройки подключения');
      const { slot, key, previousId, name, baseURL } = result.data;
      const extra = extras.find(item => item.slot === slot);
      if (extra) {
        await extra.write(result.data);
        changed(extra.provider.id);
        return extra.row();
      }
      const adapter = fixed.find(item => item.slot === slot);
      if (adapter) {
        if (key === '' || name !== undefined || baseURL !== undefined || previousId !== undefined) throw new Error('Ожидался только ключ');
        await adapter.write(key);
        changed(adapter.profile.id);
        return cloudRow(adapter);
      }
      const local = slot === 'lm-studio';
      if (!local && openai) {
        const saved = await openai.change(result.data);
        changed();
        return { ...localRow(saved.profile, false), slot: saved.slot };
      }
      const store = local ? compatible : undefined;
      if (!store || (local && key !== '')) throw new Error('Недопустимое подключение');
      const old = await store.load();
      if (old?.id !== previousId || (key === null && !old)) throw new Error('Профиль изменился');
      const parsed = saveCompatibleSchema.safeParse({
        name: key === null ? old?.name : name, baseURL: key === null ? old?.baseURL : baseURL,
        apiType: local ? 'lm-studio' : 'openai', key: key || undefined,
        useKey: !local && key !== null && Boolean(key || old?.useKey),
      });
      if (!parsed.success) throw new Error('Некорректный профиль API');
      const profile = await store.save(parsed.data);
      changed();
      return localRow(profile);
    },
  };
}
