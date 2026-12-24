import { POLZA_PROFILE, type CompatibleProfile } from '../shared/compatible-provider';
import { ProviderKeyStore, type KeyEncryption } from './provider-key-store';

export class PolzaStore extends ProviderKeyStore {
  constructor(directory: string, encryption: KeyEncryption) {
    super(directory, encryption, POLZA_PROFILE.id, POLZA_PROFILE.baseURL);
  }

  async profile(): Promise<CompatibleProfile> {
    const storage = await this.loadStorage();
    return { ...POLZA_PROFILE, hasKey: storage === 'encrypted' || storage === 'memory', temporaryKey: storage === 'memory' };
  }

  async credentials() {
    return { baseURL: POLZA_PROFILE.baseURL, apiType: POLZA_PROFILE.apiType, key: await this.loadKey() };
  }
}
