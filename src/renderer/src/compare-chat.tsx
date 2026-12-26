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
  const [confirmation, setConfirmation] = useState<string>();
  const canReplace = !!remote?.revision && remote.syncKey === (local.syncKey ?? local.id) &&
    remote.turns.at(-1)?.outcome !== 'pending' && local.turns.length > 0 && !local.turns.some(t => t.status === 'running');
  async function replace() {
    if (!canReplace || !remote?.revision || confirmation !== local.updatedAt || busy) return;
    setBusy(true);
    try {
      const result = await window.amadeus.account({ action: 'data', owner, request: {
        op: 'replace-cloud', id: local.id, owner, syncKey: remote.syncKey, revision: remote.revision, updatedAt: confirmation,
      } });
      if (result.data?.uploaded && result.sync?.owner === owner) close();
      else setMessage(result.message || 'Проверь облачную версию перед повторной отправкой.');
    } catch { setMessage('Не получено подтверждение. Проверь облачную версию.'); }
    finally { setBusy(false); setConfirmation(undefined); }
  }
  useEffect(() => {
    let cancelled = false;
    void window.amadeus.account({ action: 'data', owner, request: { op: 'compare', owner, id } }).then(r => {
      if (cancelled) return;
      if (!r.data?.comparison || r.sync?.owner !== owner) return setMessage('Не удалось получить историю.');
      setRemote(r.data.comparison); setMessage('');
    }).catch(() => setMessage('Нет связи с сервером.'));
    return () => { cancelled = true; };
  }, [owner, id]);
  const turns = local.turns.filter(t => t.status !== 'running');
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
      {remote.updatedAt && <p>Изменено на устройстве: {new Date(local.updatedAt).toLocaleString()}. В облаке: {new Date(remote.updatedAt).toLocaleString()}.</p>}
      {canReplace && confirmation === local.updatedAt ? <>
        <p>Заменить «{remote.title}» в облаке локальной историей «{local.title}»? Отправятся все пары, включая ошибки и отмены. Вложения и журнал — по настройкам аккаунта.</p>
        <p>Старая версия останется в аккаунте как «Резервная копия · {remote.title}». Копии общих файлов займут место в хранилище.</p>
        <button className="confirm-replace" disabled={busy} onClick={() => void replace()}>{busy ? 'Сохранение…' : 'Создать копию и перезаписать'}</button>
        <button disabled={busy} onClick={() => setConfirmation(undefined)}>Назад</button>
      </> : <>
        <p>Если открыть облачную версию отдельно, обе локальные копии будут связаны с одним чатом в облаке.</p>
        {canReplace && <button disabled={busy} onClick={() => setConfirmation(local.updatedAt)}>Перезаписать облачную версию…</button>}
        <button disabled={busy} onClick={() => void copy()}>Открыть облачную отдельно</button>
      </>}</>}
    <button disabled={busy} onClick={close}>Закрыть</button>
  </Dialog>;
}
