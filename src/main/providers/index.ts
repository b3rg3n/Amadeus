import { loadPlusVibeBilling } from '../plusvibe-billing';
import { listPlusVibeGenerations } from '../plusvibe-generations';
import { listPolzaGenerations, loadPolzaBilling } from '../polza-billing';
import { plusVibeGeneration } from './generation';
import { PLUSVIBE_PROFILE } from '../../shared/plusvibe';
import { POLZA_PROFILE } from '../../shared/compatible-provider';
import type { CompatibleProfileStore } from '../compatible-profile-store';
import type { PlusVibeKeyStore } from '../provider-key-store';
import type { PolzaStore } from '../polza-store';
import { listLMStudioModels } from '../lm-studio-models';
import { listOpenAIModels, listPlusVibeModels } from '../openai-models';
import { ProviderRegistry, type AIProvider } from './registry';

import { polzaSearch } from './polza-search';
import { plusVibeSearch } from './plusvibe-search';

export function createProviders(
  plusVibe: Pick<PlusVibeKeyStore, 'loadKey'>,
  polza: Pick<PolzaStore, 'credentials'>,
  compatible: Pick<CompatibleProfileStore, 'load' | 'credentials'>,
  extras: AIProvider[] = [],
  profiles?: import('../openai-profiles').OpenAIProfiles,
) {
  const external = plusVibeSearch(() => plusVibe.loadKey());
  const fixed: AIProvider[] = [
    {
      id: PLUSVIBE_PROFILE.id,
      generation: plusVibeGeneration,
      billing: {
        load: loadPlusVibeBilling, history: listPlusVibeGenerations,
        display: {
          name: PLUSVIBE_PROFILE.name, currency: 'RUB', header: 'balance',
          description: 'Статистика по подключённому ключу.',
          rows: [
            ['balance', 'Баланс аккаунта'],
            ['spendToday', 'Траты сегодня'],
            ['spendMonth', 'Траты за текущий месяц'],
            ['requestsToday', 'Запросы сегодня'],
          ],
        },
      },
      search: () => external,
      connect: async () => ({ baseURL: PLUSVIBE_PROFILE.baseURL, key: await plusVibe.loadKey() }),
      listModels: ({ key }) => listPlusVibeModels(key ?? undefined, globalThis.fetch, true),
    },
    {
      id: POLZA_PROFILE.id,
      billing: {
        load: loadPolzaBilling, history: listPolzaGenerations,
        display: {
          name: POLZA_PROFILE.name, currency: 'RUB', header: 'available',
          description: 'Доступная сумма учитывает резерв и лимиты. Начало расчётного дня — 01:00 МСК.',
          rows: [
            ['available', 'Доступно к трате'], ['balance', 'Баланс организации'],
            ['reserved', 'В резерве'], ['spent', 'Расход организации за всё время'],
            ['spendToday', 'По ключу сегодня'], ['spendWeek', 'По ключу за текущую неделю'],
            ['spendMonth', 'По ключу за текущий месяц'], ['spendTotal', 'По ключу за всё время'],
            ['limit', 'Лимит ключа'], ['remaining', 'Остаток лимита'],
          ],
        },
      },
      search: confirmed => confirmed ? polzaSearch : false,
      connect: () => polza.credentials(),
      listModels: ({ baseURL, key }) => listOpenAIModels(baseURL, key, 'polza'),
    },
  ];
  return new ProviderRegistry([...fixed, ...extras], async requested => {
    const entry = profiles?.find(requested);
    const store = entry?.store ?? compatible;
    const profile = entry?.profile ?? await compatible.load();
    if (!profile) return undefined;
    const { id, apiType } = profile;
    const local = apiType === 'lm-studio';
    return {
      id, local, generic: !local,
      search: () => local ? external : false,
      connect: async () => {
        const connection = await store.credentials(id);
        if (connection.baseURL !== profile.baseURL || connection.apiType !== apiType) {
          throw new Error('РќР°СЃС‚СЂРѕР№РєРё РїРѕРґРєР»СЋС‡РµРЅРёСЏ РёР·РјРµРЅРёР»РёСЃСЊ. РџРѕРІС‚РѕСЂРёС‚Рµ Р·Р°РїСЂРѕСЃ.');
        }
        return local ? { ...connection, key: null } : connection;
      },
      listModels: ({ baseURL, key }) => local ? listLMStudioModels(baseURL, key) : listOpenAIModels(baseURL, key),
    };
  });
}
