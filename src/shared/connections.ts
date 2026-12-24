import { z } from 'zod';

export type KeyStorage = 'none' | 'encrypted' | 'memory' | 'unavailable';
export const apiKeySchema = z.string().trim().min(1).max(4096).regex(/^[!-~]+$/);

export interface ConnectionProfile {
  slot: string; // stable preference key, independent of the endpoint UUID
  id?: string;
  name: string;
  baseURL: string;
  fields: 'key' | 'local';
  storage: KeyStorage;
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
