import { useEffect, useRef, useState } from 'react';
import { pageSize, type AccountData, type DataCommand, type ProfileFields, type Row, type Target } from '../../shared/account-data';
import { RecordForm } from './server-record';

type Send = (request: DataCommand) => Promise<AccountData | undefined>;
type Page = { target: Target; title: string; offset: number; items: Row[]; locked: boolean };
const tabs = { sessions: 'Чаты', providers: 'Провайдеры', artifacts: 'Артефакты' } as const;

function FactEditor({ facts }: Pick<ProfileFields, 'facts'>) {
  const [rows, setRows] = useState(() => Object.entries(facts).map(([key, value], id) => ({ key, value, id })));
  return <>
    <h4>Память · {rows.length} из 500</h4>
    <p>Добавляй факты вручную. Изменения и удаления вступят в силу после сохранения профиля на сервере.</p>
    {rows.map(row => <div key={row.id}>
      <label>Что запомнить<input name="factKey" required maxLength={256} placeholder="Город" defaultValue={row.key} /></label>
      <label>Значение<textarea name="factValue" rows={2} maxLength={8192} placeholder="Москва" defaultValue={row.value} /></label>
      <button type="button" onClick={() => setRows(rows.filter(item => item.id !== row.id))}>Удалить факт</button>
    </div>)}
    <button type="button" disabled={rows.length >= 500} onClick={() => setRows([...rows,
      { key: '', value: '', id: (rows.at(-1)?.id ?? -1) + 1 }])}>+ Добавить факт</button>
  </>;
}

export type TransferProps = {
  current?: import('../../shared/workspace').Session;
  onImport: (session: import('../../shared/workspace').Session) => Promise<boolean>;
};

export function CloudChats({ onLogin, onImport, onClose }: Pick<TransferProps, 'onImport'> & {
  onLogin: () => void; onClose: () => void;
}) {
  const [busy, setBusy] = useState('Загрузка чатов…');
  const [error, setError] = useState('');
  const [login, setLogin] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const send: Send = async request => {
    setBusy(request.op === 'download' ? 'Скачивание чата…' : 'Загрузка…');
    setError('');
    try {
      const result = await window.amadeus.account({ action: 'data', request });
      if (!mounted.current) return;
      if (!result.signedIn) setLogin(true);
      if (!result.data) setError(result.message || 'Не удалось получить данные с сервера.');
      return result.data;
    } catch {
      setError('Ошибка связи с приложением.');
    } finally { setBusy(''); }
  };

  return <fieldset disabled={!!busy} className="settings-api-card account-card">
    <p role="status">{busy || error}</p>
    {login ? <button onClick={onLogin}>Войти в аккаунт</button> :
      <ServerData cloudChats send={send} onImport={async session => {
        const opened = await onImport(session);
        if (opened && mounted.current) onClose();
        return opened;
      }} />}
  </fieldset>;
}

export function ServerData({ send, current, cloudChats, onImport }: TransferProps & { send: Send; cloudChats?: boolean }) {
  const [profile, setProfile] = useState<ProfileFields>();
  const [page, setPage] = useState<Page>();
  const [edit, setEdit] = useState<Row | 'new'>();
  const [remove, setRemove] = useState<string>();
  const [notice, setNotice] = useState('');
  const [chatOffset, setChatOffset] = useState(0);

  async function load(target: Target, offset = 0, title = '', status = '', locked = false) {
    setNotice(status);
    const result = await send({ op: 'list', target, offset });
    if (!result?.items) return;
    setEdit(undefined);
    setRemove(undefined);
    setProfile(undefined);
    setPage({ target, title, offset, locked, items: result.items });
  }
  async function openProfile(body?: ProfileFields) {
    setNotice('');
    const result = await send({ op: 'profile', body });
    if (result?.profile) {
      setPage(undefined);
      setEdit(undefined);
      setProfile(result.profile);
      if (body) setNotice('Профиль сохранён.');
    }
  }
  async function mutate(command: DataCommand) {
    setNotice('');
    if (!page || !await send(command)) return;
    setEdit(undefined);
    setRemove(undefined);
    const deleted = command.op === 'delete';
    const offset = deleted && page.items.length === 1 ? Math.max(0, page.offset - pageSize) : page.offset;
    await load(page.target, offset, page.title, deleted ? 'Запись удалена.' : 'Сохранено на сервере.');
  }
  const kind = page?.target.kind;
  useEffect(() => {
    if (cloudChats) void load({ kind: 'sessions' });
  }, [cloudChats]);

  const Container = cloudChats ? 'div' : 'details';
  return <Container className="server-data">
    {!cloudChats && <summary>Данные на сервере</summary>}
    {current && <>
      <p>На сервер отправятся название и запросы и ответы, включая ошибки и отмены, всех провайдеров с ID запуска, модели и провайдера. Вложения отправляются по разрешениям в аккаунте. Сводки журнала — по разрешению. В ответах могут быть фрагменты файлов.</p>
      <button disabled={current.turns.some(t => t.status === 'running')} onClick={async () => {
        setNotice('');
        const result = await send({ op: 'upload', id: current.id });
        if (result?.uploaded) await load({ kind: 'sessions' }, 0, '',
          `Сохранено пар: ${result.uploaded}. Пропущено: ${result.skipped}. Повторная отправка добавляет только новые пары.`);
      }}>Сохранить текст «{current.title}» на сервере</button>
    </>}
    {cloudChats ? kind !== 'messages' && <button onClick={() => load({ kind: 'sessions' })}>Обновить список</button> : <>
      <button onClick={() => openProfile()}>Профиль и память</button>
      {(Object.keys(tabs) as (keyof typeof tabs)[]).map(k =>
        <button key={k} onClick={() => load({ kind: k })}>{tabs[k]}</button>)}
    </>}
    <p role="status">{notice}</p>
    {profile && <form key={JSON.stringify(profile)} onSubmit={e => {
      e.preventDefault();
      const values = new FormData(e.currentTarget);
      const get = (name: string) => String(values.get(name));
      const keys = values.getAll('factKey').map(key => String(key).trim());
      const entries = values.getAll('factValue');
      if (keys.some(key => !key || key === '__proto__') || new Set(keys).size !== keys.length) {
        setNotice('У каждого факта должно быть своё непустое название. Название __proto__ недоступно.');
        return;
      }
      const facts = Object.fromEntries(keys.map((key, i) => [key, String(entries[i])]));
      void openProfile({ name: get('name'), avatar: profile.avatar, systemPrompt: get('prompt'), facts });
    }}>
      <label>Имя<input name="name" required maxLength={80} defaultValue={profile.name} /></label>
      <label>Системный промпт<textarea name="prompt" rows={5} maxLength={65536} defaultValue={profile.systemPrompt} /></label>
      <FactEditor facts={profile.facts} />
      <button>Сохранить профиль на сервере</button>
    </form>}
    {page && kind && <>
      <h4>{kind === 'messages' ? page.title : tabs[kind]}</h4>
      {kind === 'messages' && <><button onClick={() => load({ kind: 'sessions' }, chatOffset)}>← К чатам</button>
        <p>История с начала чата. Запись сообщения не вызывает модель.</p></>}
      {kind === 'artifacts' && <p>Только метаданные. Путь не открывает файл, видимость не предоставляет доступ.</p>}
      {kind === 'providers' && <p>Ключи на сервере нельзя использовать для локальных запросов.</p>}
      {!cloudChats && !page.locked && !edit && <button onClick={() => { setRemove(undefined); setEdit('new'); }}>Добавить</button>}
      {edit && <RecordForm target={page.target} row={edit === 'new' ? undefined : edit}
        save={mutate} cancel={() => setEdit(undefined)} />}
      {!edit && <>
        {!page.items.length && <p>{cloudChats && kind === 'sessions' && !page.offset ? 'На сервере пока нет чатов.' : 'Нет записей на этой странице.'}</p>}
        {page.items.map(row => <article key={row.id}>
          {'title' in row && <button onClick={() => {
            setChatOffset(page.offset);
            void load({ kind: 'messages', sessionId: row.id }, 0, row.title, '', !!row.syncKey);
          }}>{row.title} · {new Date(row.updatedAt).toLocaleString()}</button>}
          {'title' in row && row.syncKey && <button onClick={async () => {
            setNotice('');
            const result = await send({ op: 'download', id: row.id });
            if (result?.imported) setNotice(await onImport(result.imported)
              ? 'Копия сохранена. Закрой окно, чтобы продолжить в «Локальном чате».'
              : 'Копия сохранена в «Локальном чате». Выбери её в списке сессий.');
          }}>Открыть новой локальной копией</button>}
          {'message' in row && <><b>{row.role === 'assistant' ? 'Ассистент' : row.role === 'user' ? 'Вы' : row.userName}</b> · {new Date(row.timestamp).toLocaleString()}<p style={{ whiteSpace: 'pre-wrap' }}>{row.message}</p></>}
          {'hasKey' in row && <p>{row.name} · {row.hasKey ? 'ключ сохранён' : 'без ключа'}</p>}
          {'path' in row && <p>{row.name} · {row.path} · видимость {row.visibility}</p>}
          {!cloudChats && !page.locked && (remove === row.id ? <div>Удалить с сервера{kind === 'sessions' ? ' вместе со всеми сообщениями' : ''}?
            <button onClick={() => mutate({ op: 'delete', target: page.target, id: row.id })}>Да, удалить</button>
            <button onClick={() => setRemove(undefined)}>Отмена</button></div> : <div>
            <button onClick={() => { setRemove(undefined); setEdit(row); }}>Изменить</button>
            <button onClick={() => setRemove(row.id)}>Удалить</button></div>)}
        </article>)}
        <button disabled={!page.offset} onClick={() => load(page.target, page.offset - pageSize, page.title, '', page.locked)}>Назад</button>
        <span>Стр. {1 + page.offset / pageSize}</span>
        <button disabled={page.items.length < pageSize} onClick={() => load(page.target, page.offset + pageSize, page.title, '', page.locked)}>Далее</button>
      </>}
    </>}
  </Container>;
}
