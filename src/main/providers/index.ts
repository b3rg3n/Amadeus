import { plusVibeGeneration } from './generation';
import { PLUSVIBE_PROFILE } from '../../shared/plusvibe';
import { POLZA_PROFILE } from '../../shared/compatible-provider';
import type { CompatibleProfileStore } from '../compatible-profile-store';
import type { PlusVibeKeyStore } from '../plusvibe-key-store';
import type { PolzaStore } from '../polza-store';
import { listLMStudioModels } from '../lm-studio-models';
import { listOpenAIModels, listPlusVibeModels } from '../plusvibe-models';
import { ProviderRegistry, type AIProvider } from './registry';

import { polzaSearch } from './polza-search';
import { plusVibeSearch } from './plusvibe-search';

export function createProviders(
  plusVibe: Pick<PlusVibeKeyStore, 'loadKey'>,
  polza: Pick<PolzaStore, 'credentials'>,
  compatible: Pick<CompatibleProfileStore, 'load' | 'credentials'>,
) {
  const external = plusVibeSearch(() => plusVibe.loadKey());
  const fixed: AIProvider[] = [
    {
      id: PLUSVIBE_PROFILE.id,
      generation: plusVibeGeneration, billing: 'plusvibe',
      search: () => external,
      connect: async () => ({ baseURL: PLUSVIBE_PROFILE.baseURL, key: await plusVibe.loadKey() }),
      listModels: ({ key }) => listPlusVibeModels(key ?? undefined, globalThis.fetch, true),
    },
    {
      id: POLZA_PROFILE.id,
      billing: 'polza',
      search: confirmed => confirmed ? polzaSearch : false,
      connect: () => polza.credentials(),
      listModels: ({ baseURL, key }) => listOpenAIModels(baseURL, key, 'polza'),
    },
  ];
  return new ProviderRegistry(fixed, async () => {
    const profile = await compatible.load();
    if (!profile) return undefined;
    const { id, apiType } = profile;
    const local = apiType === 'lm-studio';
    return {
      id, local,
      search: () => local ? external : false,
      connect: async () => {
        const connection = await compatible.credentials(id);
        if (connection.baseURL !== profile.baseURL || connection.apiType !== apiType) {
          throw new Error('Настройки подключения изменились. Повторите запрос.');
        }
        return connection;
      },
      listModels: ({ baseURL, key }) => local ? listLMStudioModels(baseURL, key) : listOpenAIModels(baseURL, key),
    };
  });
}
