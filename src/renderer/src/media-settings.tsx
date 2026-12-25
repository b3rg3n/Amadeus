import { useEffect, useState } from 'react';
import type { AccountCommand, AccountState } from '../../shared/account';
import { pageSize, type AccountData, type MediaConsent } from '../../shared/account-data';

const size = (n: number) => n < 1024 ? `${n} Б` : n < 1048576 ? `${Math.ceil(n / 1024)} КиБ` : `${+(n / 1048576).toFixed(2)} МиБ`;
const labels = { images: 'Изображения', documents: 'Документы и прочие файлы', audio: 'Аудио', journal: 'Сводки журнала агента' };

export function MediaSettings({ owner, consent, run, current }: {
  owner: string; consent: MediaConsent; current?: string;
  run(command: AccountCommand): Promise<AccountData | undefined>;
}) {
  const [page, setPage] = useState<AccountData>();
  const [offset, setOffset] = useState(0);
  const [confirm, setConfirm] = useState<string>();
  const [status, setStatus] = useState('');
  const [progress, setProgress] = useState<AccountState['mediaProgress']>();
  const q = page?.mediaQuota;
  useEffect(() => {
    let active = true;
    const timer = setInterval(async () => {
      const state = await window.amadeus.account({ action: 'media-progress', owner }).catch(() => undefined);
      if (active) setProgress(state?.mediaProgress);
    }, 700);
    return () => { active = false; clearInterval(timer); };
  }, [owner]);
  async function load(start: number) {
    setConfirm(undefined);
    const next = await run({ action: 'data', owner, request: { op: 'media-list', owner, offset: start } });
    setPage(next);
    setOffset(start);
  }
  async function remove(id: string) {
    setConfirm(undefined);
    const result = await run({ action: 'data', owner, request: { op: 'media-delete', owner, id } });
    if (result) await load(page?.mediaItems?.length === 1 ? Math.max(0, offset - pageSize) : offset);
  }
  async function retry(id: string) {
    setStatus('Сохранение чата…');
    const result = await run({ action: 'data', owner, request: { op: 'upload', id } });
    setStatus(result?.uploaded ? `Чат сохранён. Загружено файлов: ${result.uploadedMedia ?? 0}` : 'Чат не сохранён. Проверь сообщение об ошибке.');
    if (result?.uploaded) await load(0);
  }
  return <>
    {progress && <p role="status">Передача файла {progress.current} из {progress.total} <progress max={progress.total} value={progress.current - 1} /></p>}
    <details onToggle={e => { if (e.currentTarget.open) void load(0); }}>
      <summary>Облачное хранилище · вложения и журнал</summary>
      <p>При следующем сохранении чата, включая автоматическое, в аккаунт уйдут разрешённые файлы из всей его истории. Отключение не удаляет ранее отправленные файлы. До 20 файлов на сообщение.</p>
      <p>Сводки всех запусков агента, включая остановленные, в сохраняемом чате: до 256 вызовов на ответ, время, статус, поиск и токены. Без команд, аргументов и вывода. Отключение не удаляет сохранённые сводки.</p>
      {(Object.keys(labels) as (keyof MediaConsent)[]).map(key => <label key={key} className="sync-toggle">
        <input type="checkbox" checked={!!consent[key]} onChange={e => void run({ action: 'media-consent', owner, consent: { ...consent, [key]: e.currentTarget.checked } })} /> {labels[key]}
      </label>)}
      {current && <button type="button" onClick={() => void retry(current)}>Повторить сохранение текущего чата с выбранными данными</button>}
      {status && <p role="status">{status}</p>}
      {q && <p>{size(q.usedBytes)} из {size(q.quotaBytes)} · файлов: {q.count} · до {size(q.fileLimitBytes)} на файл<br/>
        <progress value={q.usedBytes} max={q.quotaBytes} /></p>}
      <button type="button" onClick={() => void load(0)}>Обновить список файлов</button>
      <div style={{maxHeight: 230, overflowY: 'auto', overflowWrap: 'anywhere'}}>
        {page?.mediaItems?.map(item => <p key={item.id}>{item.name} · {size(item.size)} · {new Date(item.createdAt).toLocaleString()} {!item.messageId && '· не привязан'}{' '}
          {confirm === item.id ? <>Удалить из аккаунта без возможности скачать снова? Локальные копии останутся.{' '}
            <button type="button" onClick={() => void remove(item.id)}>Удалить из облака</button>
            <button type="button" onClick={() => setConfirm(undefined)}>Отмена</button></> :
            <button type="button" onClick={() => setConfirm(item.id)}>Удалить…</button>}
        </p>)}
      </div>
      {offset > 0 && <button type="button" onClick={() => void load(offset - pageSize)}>Назад</button>}
      {q && offset + pageSize < q.count && <button type="button" onClick={() => void load(offset + pageSize)}>Далее</button>}
    </details>
  </>;
}
