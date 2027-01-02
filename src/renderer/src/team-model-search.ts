export interface SearchableModel {
  id: string;
  name?: string;
}

export function filterTeamModels<T extends SearchableModel>(options: T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return options;
  return options.filter(item => item.id.toLowerCase().includes(needle) || Boolean(item.name?.toLowerCase().includes(needle)));
}
