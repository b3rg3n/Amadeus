import { chatChange, type ChatChange } from '../../shared/account-data';

export function readFeed(raw: string | null) {
  const changes = new Map<string, ChatChange>();
  let cursor = '0';
  if (raw) {
    const rows = chatChange.array().parse(JSON.parse(raw));
    for (const row of rows) {
      if (BigInt(row.revision) <= BigInt(cursor) || changes.has(row.syncKey)) throw Error('Invalid index');
      cursor = row.revision;
      changes.set(row.syncKey, row);
    }
  }
  return { changes, cursor };
}
