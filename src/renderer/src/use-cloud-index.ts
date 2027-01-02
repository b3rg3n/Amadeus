import { readFeed } from './feed-cache';
import { useCallback, useEffect, useState } from 'react';
import type { ChatChange } from '../../shared/account-data';
import type { Session } from '../../shared/workspace';

type Head = ChatChange & { revision: string; id: string; syncKey: string; title: string; lastRunId?: string | null };
type Index = NonNullable<import('../../shared/account').AccountState['sync']> & {
  checked?: number; rows: Map<string, Head>; deleted: Map<string, ChatChange>;
};

export function useCloudIndex(owner: string | undefined, sessions: Session[], signedInOwner = owner) {
  const [index, setIndex] = useState<Index>();
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [revision, refresh] = useState(0);
  const reload = useCallback(() => refresh(n => n + 1), []);
  const hiddenKey = (key: string) => `hidden-chat:${signedInOwner}:${key}`;
  function hide(session: Session) {
    if (!signedInOwner) return;
    localStorage.setItem(hiddenKey(session.syncKey ?? session.id), '1');
  }
  useEffect(() => {
    if (!owner) setIndex(undefined);
    setFailed(false);
    if (!owner) { setChecking(false); return; }
    const accountId = owner;
    let disposed = false, active = false, checked = 0;
    let cursor = '0', heads = new Map<string, Head>(), removed = new Map<string, ChatChange>();
    const key = `feed-v1:${owner}`;
    try {
      const cached = readFeed(localStorage.getItem(key));
      cursor = cached.cursor;
      for (const row of cached.changes.values()) {
        if (row.removed) removed.set(row.syncKey, row);
        else if (row.title) heads.set(row.syncKey, { ...row, title: row.title });
      }
    } catch { /* corrupt or unavailable cache: bootstrap */ }
    async function refresh() {
      if (active || document.hidden || Date.now() - checked < 10000) return;
      active = true;
      setChecking(true);
      try {
        const rows = new Map(heads), deleted = new Map(removed);
        let after = cursor; while (!disposed) {
          const result = await window.amadeus.account({ action: 'data', owner: accountId,
            request: { op: 'changes', owner: accountId, after } });
          if (disposed) return;
          if (!result.sync?.enabled || result.sync.owner !== accountId) {
            setIndex(undefined);
            return;
          }
          const items = result.data?.changes;
          if (!items) {
            // Queue state is local and still valid when the remote feed is unavailable.
            const sync = result.sync;
            setIndex(previous => ({ ...(previous?.owner === accountId ? previous : { rows: new Map(), deleted: new Map() }), ...sync }));
            throw new Error();
          }
          for (const item of items) {
            if (BigInt(item.revision) <= BigInt(after)) throw new Error();
            after = item.revision;
            rows.delete(item.syncKey);
            deleted.delete(item.syncKey);
            if (item.removed) deleted.set(item.syncKey, item);
            else if (item.title) rows.set(item.syncKey, { ...item, title: item.title });
          }
          if (items.length < 100) {
            if (cursor !== after) {
              try {
                const all = [...rows.values(), ...deleted.values()].sort((a,b) => BigInt(a.revision) < BigInt(b.revision) ? -1 : 1);
                localStorage.setItem(key, JSON.stringify(all));
              } catch { /* quota: keep in memory */ }
            }
            cursor = after;
            heads = rows;
            removed = deleted;
            setIndex({ ...result.sync, checked: Date.now(), rows, deleted });
            setFailed(false);
            break;
          }
        }
      } catch { if (!disposed) setFailed(true); }
      finally { if (!disposed) setChecking(false); active = false; checked = Date.now(); }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [owner, revision]);

  const current = index?.owner === owner ? index : undefined;
  const existing = new Set(sessions.map(s => s.syncKey ?? s.id));
  const available = current ? [...current.rows.values()].reverse().filter(row => !existing.has(row.syncKey)) : [];
  const hidden = available.filter(row => localStorage.getItem(hiddenKey(row.syncKey)));
  const missing = available.filter(row => !hidden.includes(row));
  function restore(key: string) {
    localStorage.removeItem(hiddenKey(key));
    reload();
  }
  function linked(session?: Session) {
    if (!session || !current?.tracked[session.id]) return;
    const head = current.rows.get(session.syncKey ?? session.id);
    return head && { owner: current.owner, id: head.id, expectedTitle: head.title, revision: head.revision, lastRunId: head.lastRunId };
  }
  function removed(s: Session) {
    return current?.tracked[s.id] ? current.deleted.get(s.syncKey ?? s.id) : undefined;
  }
  function status(s: Session) {
    const gone = removed(s);
    if (gone) return { error: true, label: gone.everywhere ? 'Удалено на другом устройстве. Локальная копия сохранена без синхронизации.' : 'Копия удалена из аккаунта' };
    const issue = current?.issues[s.id];
    if (issue?.error) return { error: true, label: issue.error };
    if (issue?.pending) return { waiting: true, label: 'Чат в очереди. Повторим отправку автоматически.' };
    const head = current?.rows.get(s.syncKey ?? s.id);
    if (!head || !current?.tracked[s.id]) return;
    if (s.turns.at(-1)?.status === 'running') return { waiting: true, generating: true, label: 'Ответ ещё формируется. Сверим историю после завершения.' };
    if (head.lastRunId && s.turns.at(-1)?.runId === head.lastRunId) return { label: 'Последний запуск совпадает с облаком.' };
    if (failed) return { error: true, label: 'Не удалось сверить историю с облаком. Проверь подключение.' };
    if (s.turns.some(t => t.runId === head.lastRunId) && current.tracked[s.id] !== s.turns.at(-1)?.runId)
      return { error: true, label: 'Локальная история новее, отправки в очереди нет. Нажми ⋯ → Сохранить в облаке.' };
    return { waiting: true, label: 'При открытии проверить продолжение в облаке', head };
  }
  const blocked = (s: Session) => !!current?.issues[s.id] || !!removed(s);
  return { blocked, hidden, restore, checking, checked: current?.checked, error: current?.error, catalog: [...(current?.rows.values() ?? [])], pending: current?.pending, removed, missing, status, failed, linked, hide, reload };
}
