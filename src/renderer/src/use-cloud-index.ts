import { useEffect, useState } from 'react';
import { pageSize } from '../../shared/account-data';
import type { Session } from '../../shared/workspace';

type Head = { id: string; syncKey: string; title: string; lastRunId?: string | null };
type Index = { owner: string; rows: Map<string, Head>; tracked: Record<string, string> };

export function useCloudIndex(owner: string | undefined, sessions: Session[], signedInOwner = owner) {
  const [index, setIndex] = useState<Index>();
  const [failed, setFailed] = useState(false);
  const [revision, refresh] = useState(0);
  const reload = () => refresh(n => n + 1);
  const hiddenKey = (key: string) => `hidden-chat:${signedInOwner}:${key}`;
  function hide(session: Session) {
    if (!signedInOwner) return;
    localStorage.setItem(hiddenKey(session.syncKey ?? session.id), '1');
  }
  useEffect(() => {
    setIndex(undefined);
    setFailed(false);
    if (!owner) return;
    const accountId = owner;
    let disposed = false, active = false, checked = 0;
    async function refresh() {
      if (active || document.hidden || Date.now() - checked < 10000) return;
      active = true;
      try {
        const rows = new Map<string, Head>();
        for (let offset = 0; !disposed; offset += pageSize) {
          const result = await window.amadeus.account({ action: 'data', owner: accountId,
            request: { op: 'list', target: { kind: 'sessions' }, offset } });
          if (disposed) return;
          if (!result.sync?.enabled || result.sync.owner !== accountId) {
            setIndex(undefined);
            return;
          }
          const items = result.data?.items;
          if (!items) throw new Error();
          for (const item of items) if ('syncKey' in item && item.syncKey) {
            rows.set(item.syncKey, { ...item, syncKey: item.syncKey });
          }
          if (items.length < pageSize) {
            setIndex({ owner: accountId, rows, tracked: result.sync.tracked });
            setFailed(false);
            break;
          }
        }
      } catch { if (!disposed) setFailed(true); }
      finally { active = false; checked = Date.now(); }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    return () => { disposed = true; window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [owner, revision]);

  const current = index?.owner === owner ? index : undefined;
  const existing = new Set(sessions.map(s => s.syncKey ?? s.id));
  const missing = current ? [...current.rows.values()].filter(row => !existing.has(row.syncKey) && !localStorage.getItem(hiddenKey(row.syncKey))) : [];
  function linked(session?: Session) {
    if (!session || !current?.tracked[session.id]) return;
    const head = current.rows.get(session.syncKey ?? session.id);
    return head && { owner: current.owner, id: head.id, expectedTitle: head.title };
  }
  function status(s: Session) {
    const head = current?.rows.get(s.syncKey ?? s.id);
    if (!head || !current?.tracked[s.id]) return;
    let i = s.turns.length - 1;
    while (i >= 0 && s.turns[i].status !== 'done') i--;
    if (head.lastRunId && s.turns[i]?.runId === head.lastRunId) return { icon: '☁', label: 'Синхронизировано' };
    if (s.turns.some(t => t.runId === head.lastRunId)) return { icon: '↑', label: 'Локальная история новее' };
    return { icon: '↓', label: 'При открытии проверить продолжение в облаке', head };
  }
  return { missing, status, failed, linked, hide, reload };
}
