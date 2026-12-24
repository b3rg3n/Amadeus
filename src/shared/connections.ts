import type { PlusVibeConnection } from './plusvibe';

export interface ConnectionProfile {
  slot: string; // stable preference key, independent of the endpoint UUID
  id?: string;
  name: string;
  baseURL: string;
  fields: 'key' | 'local';
  storage: PlusVibeConnection['keyStorage'];
  manualModel: boolean;
  billing: boolean;
  activateOnSave: boolean;
  search?: { name: string; defaultMode: 'auto' | 'off'; hint?: string };
  replace?: string;
  unavailable?: boolean;
}

export type ConnectionChange = { slot: string; key: string | null; name?: string; baseURL?: string; previousId?: string };

export function restoreConnection(rows: ConnectionProfile[], saved: string | null) {
  if (!saved) return rows.find(row => row.id);
  return rows.find(row => row.id && (row.slot === saved || row.id === saved));
}
