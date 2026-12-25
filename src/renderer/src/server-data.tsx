import { useState } from 'react';
import { pageSize, type AccountData, type DataCommand, type ProfileFields, type Row, type Target } from '../../shared/account-data';
import { RecordForm } from './server-record';

type Send = (request: DataCommand) => Promise<AccountData | undefined>;
type Page = { target: Target; title: string; offset: number; items: Row[]; locked: boolean };
const tabs = { sessions: 'Чаты', providers: 'Провайдеры', artifacts: 'Артефакты' } as const;

export type TransferProps = {
  cloudChats: boolean;
  current?: import('../../shared/workspace').Session;
  onImport: (session: import('../../shared/workspace').Session) => Promise<boolean>;
};
export function ServerData({ send, current, cloudChats, onImport }: TransferProps & { send: Send }) {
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
  return <details className="server-data" open={cloudChats || undefined}>
    <summary>Данные на сервере</summary>
    {current && <>
      <p>На сервер отправятся название и завершённые текстовые пары всех провайдеров с ID запуска, модели и провайдера. Вложения и журнал инструментов останутся здесь. В ответах могут быть фрагменты файлов.</p>
      <button disabled={current.turns.some(t => t.status === 'running')} onClick={async () => {
        setNotice('');
        const result = await send({ op: 'upload', id: current.id });
        if (result?.uploaded) await load({ kind: 'sessions' }, 0, '',
          `Сохранено пар: ${result.uploaded}. Пропущено: ${result.skipped}. Повторная отправка добавляет только новые пары.`);
      }}>Сохранить текст «{current.title}» на сервере</button>
    </>}
    <button onClick={() => openProfile()}>Профиль</button>
    {(Object.keys(tabs) as (keyof typeof tabs)[]).map(k =>
      <button key={k} onClick={() => load({ kind: k })}>{tabs[k]}</button>)}
    <p role="status">{notice}</p>
    {profile && <form key={JSON.stringify(profile)} onSubmit={e => {
      e.preventDefault();
      const values = new FormData(e.currentTarget);
      const get = (name: string) => String(values.get(name));
      try {
        void openProfile({ name: get('name'), avatar: get('avatar'), systemPrompt: get('prompt'), facts: JSON.parse(get('facts')) });
      } catch { setNotice('Проверь формат JSON в фактах.'); }
    }}>
      <label>Имя<input name="name" required maxLength={80} defaultValue={profile.name} /></label>
      <label>Аватар<input name="avatar" maxLength={2048} defaultValue={profile.avatar} /></label>
      <label>Системный промпт<textarea name="prompt" rows={5} maxLength={65536} defaultValue={profile.systemPrompt} /></label>
      <label>Факты · JSON, например {'{"city":"Москва"}'}<textarea name="facts" rows={4} required defaultValue={JSON.stringify(profile.facts, null, 2)} /></label>
      <button>Сохранить профиль на сервере</button>
    </form>}
    {page && kind && <>
      <h4>{kind === 'messages' ? page.title : tabs[kind]}</h4>
      {kind === 'messages' && <><button onClick={() => load({ kind: 'sessions' }, chatOffset)}>← К чатам</button>
        <p>История с начала чата. Запись сообщения не вызывает модель.</p></>}
      {kind === 'artifacts' && <p>Только метаданные. Путь не открывает файл, видимость не предоставляет доступ.</p>}
      {kind === 'providers' && <p>Ключи на сервере нельзя использовать для локальных запросов.</p>}
      {!page.locked && !edit && <button onClick={() => { setRemove(undefined); setEdit('new'); }}>Добавить</button>}
      {edit && <RecordForm target={page.target} row={edit === 'new' ? undefined : edit}
        save={mutate} cancel={() => setEdit(undefined)} />}
      {!edit && <>
        {!page.items.length && <p>Нет записей на этой странице.</p>}
        {page.items.map(row => <article key={row.id}>
          {'title' in row && <button onClick={() => {
            setChatOffset(page.offset);
            void load({ kind: 'messages', sessionId: row.id }, 0, row.title, '', !!row.syncKey);
          }}>{row.title} · {new Date(row.updatedAt).toLocaleString()}</button>}
          {'title' in row && row.syncKey && <button onClick={async () => {
            setNotice('');
            const result = await send({ op: 'download', id: row.id });
            if (result?.imported) setNotice(await onImport(result.imported)
              ? 'Копия сохранена. Закрой настройки, чтобы продолжить в «Локальном чате».'
              : 'Копия сохранена в «Локальном чате». Выбери её в списке сессий.');
          }}>Открыть новой локальной копией</button>}
          {'message' in row && <><b>{row.role === 'assistant' ? 'Ассистент' : row.role === 'user' ? 'Вы' : row.userName}</b> · {new Date(row.timestamp).toLocaleString()}<p style={{ whiteSpace: 'pre-wrap' }}>{row.message}</p></>}
          {'hasKey' in row && <p>{row.name} · {row.hasKey ? 'ключ сохранён' : 'без ключа'}</p>}
          {'path' in row && <p>{row.name} · {row.path} · видимость {row.visibility}</p>}
          {!page.locked && (remove === row.id ? <div>Удалить с сервера{kind === 'sessions' ? ' вместе со всеми сообщениями' : ''}?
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
  </details>;
}
