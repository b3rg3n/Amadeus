import { useEffect, useState } from 'react';
import { pageSize, type DataCommand, type Row } from '../../shared/account-data';
import type { ConnectionProfile } from '../../shared/connections';
import { RecordForm } from './server-record';

type Provider = Extract<Row, { hasKey: boolean }>;
const target = { kind: 'providers' } as const;
const labels = { plusvibe: 'PlusVibeAPI', polza: 'Polza.ai' };

export function CloudProviders({ owner, rows, disabled }: { owner: string; rows: ConnectionProfile[]; disabled: boolean }) {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [offset, setOffset] = useState(0);
  const [edit, setEdit] = useState<Provider | 'new'>();
  const [catalog, setCatalog] = useState<{ name: string; models: string[] }>();
  const [filter, setFilter] = useState('');
  const [remove, setRemove] = useState<string>();

  async function run(request: DataCommand, name = '') {
    setBusy(true);
    setNotice('');
    setCatalog(undefined);
    setFilter('');
    setRemove(undefined);
    try {
      const result = await window.amadeus.account({ action: 'data', request, owner });
      if (!result.data || result.sync?.owner !== owner) {
        setNotice(result.message || 'Аккаунт изменился. Открой настройки заново.');
        return;
      }
      if (request.op === 'list') {
        setProviders((result.data.items ?? []).filter((p): p is Provider => 'hasKey' in p));
        setOffset(request.offset);
      } else if (request.op === 'inspect') {
        if (result.data.models) setCatalog({ name, models: result.data.models });
        if (result.data.rub !== undefined) setNotice(`${name} · Баланс: ${result.data.rub} ₽`);
      } else {
        setEdit(undefined);
        await run({ op: 'list', target, offset: request.op === 'delete' && providers.length === 1 ? Math.max(0, offset - pageSize) : offset });
      }
    } catch { setNotice('Не удалось связаться с Amadeus.'); }
    finally { setBusy(false); }
  }
  const load = (start: number) => run({ op: 'list', target, offset: start });
  useEffect(() => { void load(0); }, [owner]);
  const words = filter.trim().toLowerCase().split(/\s+/);
  return <fieldset className="server-data" disabled={busy || disabled} style={{ minWidth: 0 }}>
    <legend>Облачные подключения</legend>
    <p>Ключ хранится в Amadeus. Доступны каталог и баланс. Генерация пока идёт с устройства.</p>
    {notice && <p role="status">{notice}</p>}
    {busy && <p>Загрузка…</p>}
    {edit ? <RecordForm target={target} row={edit === 'new' ? undefined : edit} save={request => run(request)} cancel={() => setEdit(undefined)} /> : <>
      <button type="button" onClick={() => setEdit('new')}>+ Добавить в облако</button>
      <button type="button" onClick={() => load(offset)}>Обновить</button>
      {rows.map(({ slot, storage }) => (slot === 'polza' || slot === 'plusvibe') && (storage === 'encrypted' || storage === 'memory') &&
        <button type="button" key={slot} onClick={() => run({ op: 'copy-key', owner, service: slot })}>Скопировать ключ {labels[slot]} в облако…</button>)}
      {providers.map(row => <article key={row.id}>
        <p><b>{row.name}</b> · {row.service ? labels[row.service] : 'только хранение'} · {row.hasKey ? 'ключ сохранён' : 'нет ключа'}</p>
        {row.service && row.hasKey && <>
          <button type="button" onClick={() => run({ op: 'inspect', resource: 'models', id: row.id }, row.name)}>Проверить и загрузить модели</button>
          <button type="button" onClick={() => run({ op: 'inspect', resource: 'balance', id: row.id }, row.name)}>Баланс</button>
        </>}
        <button type="button" onClick={() => setEdit(row)}>Изменить</button>
        {remove === row.id ? <><button type="button" onClick={() => run({ op: 'delete', target, id: row.id })}>Да, удалить с сервера</button>
          <button type="button" onClick={() => setRemove(undefined)}>Отмена</button></> : <button type="button" onClick={() => setRemove(row.id)}>Удалить…</button>}
      </article>)}
      {(offset > 0 || providers.length === pageSize) && <>
        <button type="button" disabled={!offset} onClick={() => load(offset - pageSize)}>Назад</button>
        <button type="button" disabled={providers.length < pageSize} onClick={() => load(offset + pageSize)}>Далее</button>
      </>}
      {catalog && <><p>{catalog.name} · Получено моделей: {catalog.models.length}</p>
        <input type="search" placeholder="Поиск по ID модели" value={filter} onChange={e => setFilter(e.target.value)} />
        <div style={{ maxHeight: 180, overflow: 'auto', overflowWrap: 'anywhere' }}>
          {catalog.models.filter(id => words.every(word => id.toLowerCase().includes(word))).map(id => <div key={id}>{id}</div>)}
        </div></>}
    </>}
  </fieldset>;
}
