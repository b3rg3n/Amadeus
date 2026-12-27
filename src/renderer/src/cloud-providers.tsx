import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { modelStatus, pullModels, sameModels } from './model-sync';
import { cloudService, serviceLabel, pageSize, type DataCommand, type Row } from '../../shared/account-data';
import type { ConnectionProfile } from '../../shared/connections';
import { RecordForm } from './server-record';
import { ConnectionList } from './connection-settings';

type Provider = Extract<Row, { hasKey: boolean }>;
const target = { kind: 'providers' } as const;
const binding = (row: ConnectionProfile) => row.cloudId ?? cloudService.safeParse(row.slot).data;

import { readFavorites } from './model-default';
import { modelLink, setModelLink, syncEvent, uploading } from './model-sync';

export function CloudProviders({ renderLocal, owner, rows, disabled, onRestored, backgrounds, onApply }: {
  renderLocal: (row: ConnectionProfile) => React.ReactNode;
  owner: string; rows: ConnectionProfile[]; disabled: boolean; onRestored: (slot: string) => Promise<void>;
  backgrounds: Record<string, string>; onApply: (id: string, stars: string[], background?: string | null) => Promise<void>;
}) {
  const current = useRef<{ backgrounds: typeof backgrounds; disabled: boolean; onApply: typeof onApply } | null>(null);
  useLayoutEffect(() => {
    current.current = { backgrounds, disabled, onApply };
    return () => { current.current = null; };
  }, [backgrounds, disabled, onApply]);
  const [restore, setRestore] = useState<string>();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [offset, setOffset] = useState(0);
  const [edit, setEdit] = useState<Provider | 'new'>();
  const [remove, setRemove] = useState<string>();

  async function run(request: DataCommand) {
    setBusy(true);
    setRestore(undefined);
    if (request.op === 'list') setLoaded(false);
    setNotice('');
    setRemove(undefined);
    try {
      const result = await window.amadeus.account({ action: 'data', request, owner });
      if (!result.data || result.sync?.owner !== owner) {
        setNotice(result.message || 'Аккаунт изменился. Открой настройки заново.');
        return;
      }
      if (request.op === 'restore-key') {
        setNotice(`Ключ ${serviceLabel(request.service)} сохранён на этом устройстве.`);
        await onRestored(rows.find(r => binding(r) === request.service)?.slot ?? request.service).catch(() => setNotice('Ключ сохранён. Перезапусти приложение для обновления списка.'));
      } else if (request.op === 'list') {
        setProviders((result.data.items ?? []).filter((p): p is Provider => 'hasKey' in p));
        setOffset(request.offset);
        setLoaded(true);
      } else {
        setEdit(undefined);
        await run({ op: 'list', target, offset: request.op === 'delete' && providers.length === 1 ? Math.max(0, offset - pageSize) : offset });
      }
    } catch { setNotice('Не удалось связаться с Amadeus.'); }
    finally { setBusy(false); }
  }
  function modelSettings(row: Provider) {
    const service = row.service;
    const id = rows.find(r => binding(r) === service)?.id;
    if (!service || !id) return null;
    const favorites = readFavorites(id);
    const backgroundModel = backgrounds[id] ?? null;
    const describe = (ids: string[], bg?: string | null) =>
      `★ ${ids.join(', ') || 'нет'} · Фоновая: ${bg || 'как основная'}`;
    const same = row.favorites && JSON.stringify(row.favorites) === JSON.stringify(favorites)
      && (row.backgroundModel ?? null) === backgroundModel;
    const link = modelLink(owner, id);
    const linked = link?.id === row.id && link.service === service;
    const active = linked && !link.paused && same && row.preferencesVersion === link.preferencesVersion;
    const snapshot = row.favorites && row.preferencesVersion ? { id: row.id, service,
      favorites: row.favorites, backgroundModel: row.backgroundModel ?? null, preferencesVersion: row.preferencesVersion } : undefined;
    const state = linked && snapshot ? modelStatus(link, { favorites, backgroundModel }, snapshot) : undefined;
    const status = state === 'conflict' ? 'конфликт изменений' : state === 'remote' ? 'изменены в аккаунте'
      : state === 'local' ? 'изменены на устройстве' : 'нужна сверка';
    return <details style={{ overflowWrap: 'anywhere' }}>
      <summary>Настройки моделей{linked ? uploading(owner, id) ? ' · отправка…' : active ? ' · автосохранение' : ` · ${status}` : same ? ' · совпадают' : ''}</summary>
      {state === 'conflict' && <p role="alert">Изменились обе копии. Выбери, какую оставить: замена затронет и избранное, и фоновую модель.</p>}
      <p>Автосохранение отправляет изменения звёздочек и фоновой модели с этого устройства. Для включения сначала выровняй настройки вручную. Ключ не передаётся.</p>
      {linked && !active && <p>Обнови список, сравни настройки и включи автосохранение заново.</p>}
      {linked && <button type="button" onClick={() => setModelLink(owner, id)}>Отключить автосохранение</button>}
      {!active && same && row.preferencesVersion && <button type="button" onClick={() => {
        if (!row.preferencesVersion || !window.confirm(`Автоматически сохранять настройки ${serviceLabel(service)} в «${row.name}»? Это заменит прежнюю привязку для этого сервиса.`)) return;
        setModelLink(owner, id, { id: row.id, service, preferencesVersion: row.preferencesVersion, favorites, backgroundModel });
      }}>Включить автосохранение…</button>}
      <p>На устройстве: {describe(favorites, backgroundModel)}</p>
      <p>В аккаунте: {row.favorites ? describe(row.favorites, row.backgroundModel) : 'не сохранены'}</p>
      <p>Для новых чатов используется первая доступная модель из избранного. Ключ и выбор в существующих сессиях не переносятся.</p>
      {!same && <>
        {favorites.length > 500 ? <p>Максимум 500 избранных моделей.</p> :
          <button type="button" onClick={async () => {
            if (!window.confirm(`Заменить настройки моделей в аккаунте для «${row.name}» настройками ${serviceLabel(service)} с устройства?`)) return;
            await run({ op: 'model-preferences', owner, id: row.id, service, favorites, backgroundModel,
              preferencesVersion: row.preferencesVersion ?? null });
          }}>Сохранить в аккаунт…</button>}
        {snapshot && <button type="button" disabled={uploading(owner, id)} onClick={async () => {
          if (!window.confirm(`Заменить локальное избранное и фоновую модель ${serviceLabel(service)} показанной копией «${row.name}»? Настройки останутся на устройстве после выхода.`)) return;
          setBusy(true);
          try {
            const ok = await pullModels(owner, id, offset, snapshot, () => !!current.current && !current.current.disabled
              && sameModels({ favorites, backgroundModel }, { favorites: readFavorites(id), backgroundModel: current.current.backgrounds[id] ?? null }),
              () => current.current!.onApply(id, snapshot.favorites, snapshot.backgroundModel));
            setNotice(ok ? 'Настройки моделей применены.' : 'Не удалось подтвердить актуальность копий. Обнови список и сравни настройки заново.');
          } catch { setNotice('Не удалось проверить или сохранить настройки моделей.'); }
          finally { setBusy(false); }
        }}>Применить на устройстве…</button>}
      </>}
    </details>;
  }
  const load = (start: number) => run({ op: 'list', target, offset: start });
  useEffect(() => { void load(0); }, [owner]);
  const [, redraw] = useState(0);
  useEffect(() => {
    const refresh = (event: Event) => {
      redraw(n => n + 1);
      if (event instanceof CustomEvent && event.detail?.owner === owner) {
        const saved: Provider = event.detail.saved;
        setProviders(list => list.map(row => row.id === saved.id ? saved : row));
      }
    };
    window.addEventListener(syncEvent, refresh);
    return () => window.removeEventListener(syncEvent, refresh);
  }, [owner]);
  function record(row: Provider, canCopy = false) {
    const service = row.service;
    return <article key={row.id}>
        <p><b>{row.name}</b> · {row.service ? serviceLabel(row.service) : 'только хранение'} · {row.hasKey ? 'ключ сохранён' : 'нет ключа'}</p>
        <small>{row.id}</small>
        {modelSettings(row)}
        {service && canCopy && <button type="button" onClick={() => run({ op: 'copy-key', owner, service,
          replace: { id: row.id, name: row.name } })}>Обновить копию с устройства…</button>}
        {row.service && row.hasKey && rows.some(r => binding(r) === row.service) && (restore === row.id ? <form onSubmit={event => {
          event.preventDefault();
          const password = String(new FormData(event.currentTarget).get('password') ?? '');
          event.currentTarget.reset();
          setRestore(undefined);
          if (row.service) void run({ op: 'restore-key', id: row.id, service: row.service, owner, password });
        }}>
          <label>Пароль аккаунта Amadeus<input name="password" type="password" autoComplete="off" required maxLength={256} /></label>
          <button type="submit">Получить ключ для {serviceLabel(row.service)}</button>
          <button type="button" onClick={() => setRestore(undefined)}>Отмена</button>
        </form> : <button type="button" onClick={() => { setRemove(undefined); setRestore(row.id); }}>Восстановить на устройстве…</button>)}
        <button type="button" onClick={() => setEdit(row)}>Изменить</button>
        {remove === row.id ? <><button type="button" onClick={() => run({ op: 'delete', target, id: row.id })}>Да, удалить с сервера</button>
          <button type="button" onClick={() => setRemove(undefined)}>Отмена</button></> : <button type="button" onClick={() => setRemove(row.id)}>Удалить…</button>}
      </article>;
  }
  const sending = rows.some(r => r.id && uploading(owner, r.id));
  return <fieldset className="server-data" disabled={busy || disabled || sending} style={{ minWidth: 0 }}>
    <legend>Подключения и резервные копии</legend>
    {notice && <p role="status">{notice}</p>}
    {busy && <p>Загрузка…</p>}
    {edit ? <RecordForm target={target} row={edit === 'new' ? undefined : edit} save={request => run(request)} cancel={() => setEdit(undefined)} /> : <>
    <details className="cloud-tools">
      <summary>Управление облачными копиями{(offset > 0 || providers.length === pageSize) && ` · Страница ${1 + offset / pageSize}`}</summary>
    {loaded && rows.map(r => {
      const local = r.id;
      if (!local) return null;
      const link = modelLink(owner, local);
      if (!link || providers.some(p => p.id === link.id && p.service === link.service)) return null;
      return <p key={r.id}>{serviceLabel(link.service)}: привязанная запись не на этой странице или удалена. <button type="button" onClick={() => setModelLink(owner, local)}>Отвязать</button></p>;
    })}
    <p>Запросы к моделям идут напрямую с устройства. Восстановленные ключи остаются на нём даже после выхода из аккаунта. Для восстановления OpenAI API сначала сохрани тот же базовый URL без ключа. Для старых копий без сервиса укажи сервис и ключ заново.</p>
      <button type="button" onClick={() => setEdit('new')}>+ Добавить в облако</button>
      <button type="button" onClick={() => load(offset)}>Обновить список</button>
      {(offset > 0 || providers.length === pageSize) && <>
        <button type="button" disabled={!offset} onClick={() => load(offset - pageSize)}>Назад</button>
        <button type="button" disabled={providers.length < pageSize} onClick={() => load(offset + pageSize)}>Далее</button>
      </>}
    </details>
    <ConnectionList rows={rows} renderLocal={renderLocal}
      unlinked={loaded ? providers.filter(p => !p.service || !rows.some(r => binding(r) === p.service))
        .map(p => ({ id: p.id, name: p.name, content: record(p) })) : []}
      backups={row => {
        const slot = binding(row);
        if (!slot) return;
        const canCopy = row.storage === 'encrypted' || row.storage === 'memory';
        const copies = loaded ? providers.filter(p => p.service === slot) : [];
        const count = copies.filter(p => p.hasKey).length;
        const partial = offset > 0 || providers.length === pageSize;
        return {
          status: loaded ? `Копий ключа${partial ? ' на странице' : ''}: ${count}` : 'Копии: —',
          names: copies.map(p => p.name),
          content: <>
            {!loaded ? <p>Статус копий неизвестен.</p> : <>
              {!copies.length && <p>{partial ? 'На этой странице копий нет.' : 'Копий пока нет.'}</p>}
              {count > 0 && <p>{canCopy ? 'Ключи не сравниваются. После замены обнови нужную копию вручную.'
                : 'Можно восстановить ключ из аккаунта.'}</p>}
              {canCopy && <button type="button" onClick={() => run({ op: 'copy-key', owner, service: slot })}>
                Создать новую копию…</button>}
              {copies.map(p => record(p, canCopy))}
            </>}
          </>,
        };
      }} />
    </>}
  </fieldset>;
}
