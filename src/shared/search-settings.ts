import { z } from 'zod';
import type { ConnectionProfile } from './connections';

export const searchEngineSchema = z.enum(['provider', 'plusvibe', 'duckduckgo', 'amadeus']);
export type SearchEngine = z.infer<typeof searchEngineSchema>;
export const SEARCH_MAX = { queries: 5, results: 10 };
export const searchLimitsSchema = z.strictObject({
  queries: z.number().int().min(1).max(SEARCH_MAX.queries),
  results: z.number().int().min(1).max(SEARCH_MAX.results),
});
export type SearchLimits = z.infer<typeof searchLimitsSchema>;
export const DEFAULT_SEARCH: SearchLimits = { queries: 1, results: 5 };
export const limitsKey = (engine: SearchEngine) => 'amadeus.search.limits.' + engine;

function readLimits(storage: Pick<Storage, 'getItem'>, engine: SearchEngine) {
  try {
    return searchLimitsSchema.safeParse(JSON.parse(storage.getItem(limitsKey(engine)) ?? 'null')).data;
  } catch { return undefined; }
}

export type SearchPreferences = {
  limits: Partial<Record<SearchEngine, SearchLimits>>;
  engine: SearchEngine | 'off';
  permissions: Record<string, unknown>;
};

export function readSearchPreferences(storage: Pick<Storage, 'getItem'>): SearchPreferences {
  try {
    const engine = storage.getItem('amadeus.search.engine') ?? 'provider';
    const permissions = JSON.parse(storage.getItem('amadeus.search') ?? '{}');
    if (permissions && typeof permissions === 'object' && !Array.isArray(permissions)) {
      return { engine: searchEngineSchema.safeParse(engine).data ?? 'off', permissions,
        limits: Object.fromEntries(searchEngineSchema.options.map(id => [id, readLimits(storage, id)])) };
    }
  } catch { /* No automatic requests when storage cannot be read. */ }
  return { engine: 'off', permissions: {}, limits: {} };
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
