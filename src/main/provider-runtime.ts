import { existsSync } from 'node:fs';
import type { KeyEncryption } from './provider-key-store';
import { PlusVibeKeyStore } from './provider-key-store';
import { duckDuckGoSearch } from './providers/duckduckgo-search';
import { plusVibeSearch } from './providers/plusvibe-search';
import { join } from 'node:path';
import { createProviders } from './providers';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { PolzaStore } from './polza-store';
import { extraConnections } from './providers/extra';
import { serviceLabel, type CloudService } from '../shared/account-data';
import { endpointService } from './providers/connections';
import { OpenAIProfiles } from './openai-profiles';
import { CompatibleProfileStore } from './compatible-profile-store';

export async function createProviderRuntime(root: string, encryption: KeyEncryption) {
  const plusVibe = new PlusVibeKeyStore(root, encryption);
  // Keep the old profile and its encrypted key in place, preserving its UUID.
  const legacy = new CompatibleProfileStore(root, encryption);
  const existing = await legacy.load().catch(() => undefined);
  const customFirst = existsSync(join(root, 'lm-studio', 'compatible-provider.json')) || existing && existing.apiType !== 'lm-studio';
  const compatible = customFirst ? new CompatibleProfileStore(join(root, 'lm-studio'), encryption) : legacy;
  const openai = new OpenAIProfiles(root, encryption);
  await openai.initialize(customFirst ? legacy : new CompatibleProfileStore(join(root, 'openai'), encryption));
  const polza = new PolzaStore(root, encryption);
  const searchEngines = { duckduckgo: duckDuckGoSearch, plusvibe: plusVibeSearch(() => plusVibe.loadKey()) };
  const extras = extraConnections(root, encryption);
  const providers = createProviders(plusVibe, polza, compatible, extras.map(extra => extra.provider), openai);

  async function keyTarget(service: CloudService) {
    const label = serviceLabel(service);
    const extra = extras.find(x => x.slot === service);
    if (extra) return { label, extra, id: extra.provider.id };
    if (service === 'polza') return { label, store: polza, id: (await polza.profile()).id };
    if (service === 'plusvibe') return { label, store: plusVibe, id: PLUSVIBE_PROFILE.id };
    const entry = openai.all().find(e => endpointService(e.profile.baseURL) === service);
    const custom = entry?.profile;
    if (!custom || endpointService(custom.baseURL) !== service) throw new Error('Endpoint mismatch');
    return { label: custom.baseURL, custom, id: custom.id };
  }

  return { plusVibe, polza, compatible, extras, openai, customFirst: Boolean(customFirst), providers, searchEngines, keyTarget };
}

export type ProviderRuntime = Awaited<ReturnType<typeof createProviderRuntime>>;
