import { z } from 'zod';

export const PLUSVIBE_PROFILE = {
  id: 'plusvibe',
  name: 'PlusVibeAPI',
  kind: 'plusvibe',
  baseURL: 'https://plusvibeapi.ru/v1',
} as const;

export const MAX_API_KEY_LENGTH = 4096;
export const apiKeySchema = z.string().trim().min(1).max(MAX_API_KEY_LENGTH).regex(/^[!-~]+$/);

export interface PlusVibeConnection {
  profile: typeof PLUSVIBE_PROFILE & { hasKey: boolean };
  keyStorage: 'none' | 'encrypted' | 'memory' | 'unavailable';
}

export interface ModelTools {
  supported: string[];
  unsupported: string[];
  untrained?: string[];
}

export function allowsProjectTools(tools: ModelTools | undefined, id: string, lmStudio: boolean): boolean {
  return Boolean(id && !tools?.unsupported.includes(id) && (lmStudio || tools?.supported.includes(id)));
}

export type PlusVibeModelsResult =
  | { ok: true; modelIds: string[]; contextLimits?: Record<string, number>; toolCalling?: ModelTools }
  | { ok: false; reason: 'no-key' | 'unauthorized' | 'forbidden' | 'rate-limited' | 'network' | 'unavailable' };
