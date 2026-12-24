import type { KeyStorage } from './connections';

export const PLUSVIBE_PROFILE = {
  id: 'plusvibe',
  name: 'PlusVibeAPI',
  kind: 'plusvibe',
  baseURL: 'https://plusvibeapi.ru/v1',
} as const;

export interface PlusVibeConnection {
  profile: typeof PLUSVIBE_PROFILE & { hasKey: boolean };
  keyStorage: KeyStorage;
}
