import { modelIdSchema } from '../../shared/compatible-provider';

const key = (providerId: string) => `amadeus.defaultModel.v1:${providerId}`;

export function readDefault(providerId: string, storage?: Pick<Storage, 'getItem'>) {
  if (!providerId) return '';
  try {
    const saved = (storage ?? localStorage).getItem(key(providerId));
    return modelIdSchema.safeParse(saved).data ?? '';
  } catch { return ''; }
}

export function writeDefault(providerId: string, id: string, storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage) {
  if (!providerId) throw new Error('Нет подключения');
  if (id) storage.setItem(key(providerId), modelIdSchema.parse(id));
  else storage.removeItem(key(providerId));
}

const favoritesKey = (providerId: string) => `amadeus.favoriteModels.v1:${providerId}`;

export function readFavorites(providerId: string, storage?: Pick<Storage, 'getItem'>): string[] {
  if (!providerId) return [];
  try {
    const raw = (storage ?? localStorage).getItem(favoritesKey(providerId));
    if (raw !== null) return [...new Set(modelIdSchema.array().parse(JSON.parse(raw)))];
  } catch { /* Fall back to the old single star. */ }
  return [readDefault(providerId, storage)].filter(Boolean);
}

export function toggleFavorite(providerId: string, ids: string[], id: string, storage: Pick<Storage, 'setItem'> = localStorage) {
  const next = ids.includes(id) ? ids.filter(item => item !== id) : [...ids, modelIdSchema.parse(id)];
  storage.setItem(favoritesKey(providerId), JSON.stringify(next));
  return next;
}

export async function applyModelPreferences(providerId: string, favorites: string[], saveBackground: () => Promise<void>, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = localStorage) {
  const name = favoritesKey(providerId);
  const previous = storage.getItem(name);
  storage.setItem(name, JSON.stringify(modelIdSchema.array().parse(favorites)));
  try { await saveBackground(); }
  catch (error) {
    if (previous === null) storage.removeItem(name);
    else storage.setItem(name, previous);
    throw error;
  }
}

export function filterModels<T extends { id: string; name?: string }>(catalog: readonly T[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (!terms[0]) return catalog;
  return catalog.filter(({ id, name }) => {
    const text = `${id} ${name ?? ''}`.toLowerCase();
    return terms.every(term => text.includes(term));
  });
}

export function favoritesFirst<T extends { id: string }>(catalog: readonly T[], ids: string[]) {
  const rank = new Map(ids.map((id, i) => [id, i]));
  return [...catalog].sort((a, b) => (rank.get(a.id) ?? ids.length) - (rank.get(b.id) ?? ids.length));
}

export function resolveModel(catalog: readonly { id: string }[], remembered: string | undefined,
  preferred: string, local: boolean, manual: boolean) {
  // An explicitly cleared manual input must stay empty while the user types.
  if (!catalog.length) return manual && !local ? remembered ?? preferred : '';
  if (remembered && catalog.some(model => model.id === remembered)) return remembered;
  if (local) return catalog[0].id;
  return catalog.some(model => model.id === preferred) ? preferred : '';
}
