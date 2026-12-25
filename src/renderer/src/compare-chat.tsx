import { useEffect, useState } from 'react';
import type { Session } from '../../shared/workspace';
import type { Snapshot } from '../../shared/account-data';
import { Dialog } from './dialog';

export function CompareChat({ local, owner, id, close, open }: {
  local: Session; owner: string; id: string; close: () => void; open: (s: Session) => Promise<unknown>;
}) {
  const [remote, setRemote] = useState<Snapshot>();
  const [message, setMessage] = useState('Загрузка…');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void window.amadeus.account({ action: 'data', owner, request: { op: 'compare', owner, id } }).then(r => {
      if (cancelled) return;
      if (!r.data?.comparison || r.sync?.owner !== owner) return setMessage('Не удалось получить историю.');
      setRemote(r.data.comparison); setMessage('');
    }).catch(() => setMessage('Нет связи с сервером.'));
    return () => { cancelled = true; };
  }, [owner, id]);
  const turns = local.turns.filter(t => t.status === 'done' && t.answer.trim() && t.prompt.trim());
  let i = 0;
  while (remote && turns[i] && turns[i].runId === remote.turns[i]?.runId && turns[i].prompt === remote.turns[i].prompt && turns[i].answer === remote.turns[i].answer) i++;
  async function copy() {
    setBusy(true);
    try {
      const r = await window.amadeus.account({ action: 'data', owner, request: { op: 'download', id } });
      if (r.sync?.owner !== owner || !r.data?.imported) throw Error();
      await open(r.data.imported); close();
    } catch { setMessage('Не удалось открыть копию.'); } finally { setBusy(false); }
  }
  return <Dialog open id="compare-chat" labelledBy="compare-title" onCancel={() => { if (!busy) close(); }}>
    <h2 id="compare-title">Сравнение истории</h2>
    {message && <p role="status">{message}</p>}
    {remote && <><p>Совпадает пар по тексту и запуску: {i}. На устройстве: {turns.length}, в аккаунте: {remote.turns.length}.</p>
      {[turns, remote.turns].map((list, n) => <details key={n} open><summary>{n ? 'В аккаунте' : 'На устройстве'}</summary>
        <div style={{ maxHeight: '22vh', overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {list.slice(i).map(t => <p key={t.runId}><b>{t.prompt}</b><br/>{t.answer}</p>)}
        </div></details>)}
      <p>Локальная история останется. Новая копия получит последнюю версию из аккаунта. Обе связаны с одним облачным чатом.</p>
      <button disabled={busy} onClick={() => void copy()}>Открыть облачную отдельно</button></>}
    <button disabled={busy} onClick={close}>Закрыть</button>
  </Dialog>;
}
