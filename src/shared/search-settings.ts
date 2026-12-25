import { z } from 'zod';
import type { ConnectionProfile } from './connections';

export const searchEngineSchema = z.enum(['provider', 'plusvibe', 'duckduckgo']);
export type SearchEngine = z.infer<typeof searchEngineSchema>;
export type SearchPreferences = {
  engine: SearchEngine | 'off';
  permissions: Record<string, unknown>;
};

export function readSearchPreferences(storage: Pick<Storage, 'getItem'>): SearchPreferences {
  try {
    const engine = storage.getItem('amadeus.search.engine') ?? 'provider';
    const permissions = JSON.parse(storage.getItem('amadeus.search') ?? '{}');
    if (permissions && typeof permissions === 'object' && !Array.isArray(permissions)) {
      return { engine: searchEngineSchema.safeParse(engine).data ?? 'off', permissions };
    }
  } catch { /* No automatic requests when storage cannot be read. */ }
  return { engine: 'off', permissions: {} };
}

// Keep legacy keys only for the original route. Changing services requires fresh consent.
export function permissionKey(engine: SearchEngine, id: string) {
  return engine === 'provider' ? id : `${engine}:${id}`;
}

export function allowedSearch({ engine, permissions }: SearchPreferences, row?: ConnectionProfile): SearchEngine | undefined {
  if (!row?.id || row.unavailable || engine === 'off') return;
  if (engine === 'provider' && !row.search) return;
  const key = permissionKey(engine, row.id);
  const mode = Object.hasOwn(permissions, key) ? permissions[key] : engine === 'provider' ? row.search?.defaultMode : 'off';
  return mode === 'auto' ? engine : undefined;
}
