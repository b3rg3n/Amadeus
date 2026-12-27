import type { ConnectionProfile } from '../../shared/connections';

export const filters = { all: 'Все', ready: 'Настроены', setup: 'Не настроены', cloud: 'Только в облаке' };
export type Filter = keyof typeof filters;
export function category(row: Pick<ConnectionProfile, 'fields' | 'storage' | 'unavailable' | 'id'>): 'ready' | 'setup' {
  if (row.unavailable || row.storage === 'unavailable') return 'setup';
  const configured = row.fields === 'key' ? row.storage !== 'none' : !!row.id;
  return configured ? 'ready' : 'setup';
}

export function searchList<T extends { name: string; terms: string[]; kind: Exclude<Filter, 'all'> }>(
  items: T[], search: string, filter: Filter, alphabetical: boolean,
) {
  const query = search.toLowerCase().trim();
  const counts = { all: 0, ready: 0, setup: 0, cloud: 0 };
  const cards = items.map(item => {
    const match = !query || [item.name, ...item.terms].some(value => value.toLowerCase().includes(query));
    if (match) { counts.all++; counts[item.kind]++; }
    return { ...item, visible: match && (filter === 'all' || filter === item.kind) };
  });
  if (alphabetical) cards.sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
  return { cards, counts };
}
