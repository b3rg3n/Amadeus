import { chatChange, type ChatChange } from '../../shared/account-data';

type SessionIdentity = Pick<import('../../shared/workspace').Session, 'id' | 'syncKey' | 'cacheOwner'>;

export function visibleSessions<T extends SessionIdentity>(sessions: T[], owner?: string, tracked?: Record<string, string>) {
  return sessions.filter(session => {
    if (session.cacheOwner) return session.cacheOwner === owner;
    if (!session.syncKey) return true; // Device-local chat.
    // Legacy downloads without cacheOwner require a link in this account.
    return !!owner && !!tracked?.[session.id];
  });
}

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
