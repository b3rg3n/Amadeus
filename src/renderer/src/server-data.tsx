import { useState } from 'react';
import { pageSize, type AccountData, type DataCommand, type ProfileFields, type Row, type Target } from '../../shared/account-data';
import { RecordForm } from './server-record';

type Send = (request: DataCommand) => Promise<AccountData | undefined>;
type Page = { target: Target; title: string; offset: number; items: Row[]; locked: boolean };
const tabs = { sessions: 'Чаты', providers: 'Провайдеры' } as const;

import { relevantFacts, type FactFilter } from '../../shared/fact-selection';

type SelectionProps = { selection?: { filter: FactFilter; enabled: boolean; update: (next: FactFilter) => void } };

import { combinedValue, similarFacts } from '../../shared/fact-duplicates';

type Organization = AccountData['organization'];
type Options = Extract<DataCommand, { op: 'profile' }>['organization'];
function FactEditor({ facts, selection, organization }: Pick<ProfileFields, 'facts'> & SelectionProps & { organization: Organization }) {
  const [category, setCategory] = useState('');
  const [compare, setCompare] = useState(false);
  const [track, setTrack] = useState(organization?.track ?? false);
  const [search, setSearch] = useState('');
  const [example, setExample] = useState('');
  const query = search.toLowerCase().trim();
  const pins = selection?.filter.pins ?? [];
  const preview = selection?.enabled && example.trim() ? relevantFacts(JSON.stringify(Object.fromEntries(
    Object.entries(facts).filter(([, value]) => value.trim()))), example, selection.filter) : '';
  const [rows, setRows] = useState(() => {
    const labels = new Map(organization?.categories);
    return Object.entries(facts).map(([key, value], id) => ({ key, value, id, label: labels.get(key) ?? '' }));
  });
  const labels = [...new Set(rows.map(r => r.label.trim()).filter(Boolean))].sort();
  const pairs = compare ? similarFacts(rows) : [];
  function change(id: number, field: 'key' | 'value' | 'label', text: string) {
    setRows(prev => prev.map(r => r.id === id ? { ...r, [field]: text } : r));
  }
  return <>
    <h4>Память · {rows.length} из 500</h4>
    <p>Добавляй факты вручную. Изменения и удаления вступят в силу после сохранения профиля на сервере.</p>
    {selection && <>
      <label><input type="checkbox" checked={selection.filter.selective}
        onChange={e => selection.update({ ...selection.filter, selective: e.target.checked })} /> Экономный режим: только закреплённые факты и совпадения по словам</label>
      <p>Фильтр и закрепления по названию действуют сразу, только на этом устройстве. Приоритет у закреплённых, общий лимит — 8192 символа. Подбор по словам может пропустить нужное. Фоновый анализ не меняется.</p>
      {pins.length > 0 && <details><summary>Закреплено: {pins.length}</summary>
        {pins.map(key => <button key={key} type="button" onClick={() => selection.update({ ...selection.filter, pins: pins.filter(k => k !== key) })}>Открепить: {key}</button>)}
      </details>}
      {selection.enabled ? <details><summary>Проверить подбор без отправки</summary>
        <label>Пример сообщения для сохранённого профиля<textarea rows={2} value={example} onChange={e => setExample(e.target.value)} /></label>
        {example.trim() && <p style={{ overflowWrap: 'anywhere' }}>{preview ? `${preview.length} символов · ${preview}` : 'Ни один факт не выбран.'}</p>}
      </details> : <p>Передача памяти выключена.</p>}
    </>}
    <label>Поиск по названию и значению<input type="search" value={search} onChange={e => setSearch(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} /></label>
    {organization ? <>
      <label>Категория на этом устройстве<select value={category} onChange={e => setCategory(e.target.value)}>
        <option value="">Все категории</option>
        {labels.map(label => <option key={label}>{label}</option>)}
      </select></label>
      <datalist id="fact-labels">{labels.map(label => <option key={label} value={label} />)}</datalist>
      <details><summary>История изменений · {organization.history.length}</summary>
        <label><input type="checkbox" name="trackFacts" checked={track} onChange={e => setTrack(e.target.checked)} /> Записывать изменения на этом устройстве</label>
        <p>После сохранения профиля: до 100 изменений, включая удалённые значения, в зашифрованном виде. Дата — когда приложение заметило изменение. Отключение с сохранением очистит журнал.</p>
        {organization.history.length > 0 && <label><input type="checkbox" name="clearFacts" /> Очистить журнал при сохранении</label>}
        {organization.history.map(({ date, key, before, after }, i) => <details key={i} style={{ overflowWrap: 'anywhere' }}>
          <summary>{new Date(date).toLocaleString()} · {key}</summary>
          <p>Было: {before ?? 'нет записи'}</p><p>Стало: {after ?? 'удалено'}</p>
        </details>)}
      </details>
    </> : <p>Локальные категории и журнал недоступны. Проверь защищённое хранилище.</p>}
    <details open={compare} onToggle={e => setCompare(e.currentTarget.open)}><summary>Похожие факты во всём профиле</summary>
      <p>До 20 пар по похожим названиям или одинаковым длинным значениям. Останутся название и категория первой записи. Закрепления по старым названиям не меняются.</p>
      {compare && !pairs.length && <p>Совпадений нет.</p>}
      {pairs.map(([first, second]) => {
        const [a, b] = pins.includes(second.key) && !pins.includes(first.key) ? [second, first] : [first, second];
        return <Merge key={JSON.stringify([a, b])} a={a} b={b} apply={value => {
          setRows(rows.filter(r => r.id !== b.id).map(r => r.id === a.id ? { ...r, value } : r));
          setSearch(''); setCategory(''); setCompare(false);
        }} />;
      })}
    </details>
    {rows.map(row => <div key={row.id} style={row.key.trim() && ((category && labels.includes(category) && category !== row.label.trim()) || !`${row.key} ${row.value}`.toLowerCase().includes(query)) ? { display: 'none' } : undefined}
      onChange={() => { if (query) setSearch(''); }}>
      <label>Что запомнить<input name="factKey" required maxLength={256} placeholder="Город" value={row.key} onChange={e => change(row.id, 'key', e.target.value)} /></label>
      <label>Значение<textarea name="factValue" rows={2} maxLength={8192} placeholder="Москва" value={row.value} onChange={e => change(row.id, 'value', e.target.value)} /></label>
      {organization && <label>Категория<input name="factLabel" list="fact-labels" maxLength={48} placeholder="Без категории" value={row.label} onChange={e => { setCategory(''); change(row.id, 'label', e.target.value); }} /></label>}
      {selection && Object.hasOwn(facts, row.key) && <button type="button" onClick={() => selection.update({ ...selection.filter,
        pins: pins.includes(row.key) ? pins.filter(k => k !== row.key) : [...pins, row.key] })}>{pins.includes(row.key) ? 'Открепить' : 'Закрепить'}</button>}
      <button type="button" onClick={() => setRows(rows.filter(item => item.id !== row.id))}>Удалить факт</button>
    </div>)}
    <button type="button" disabled={rows.length >= 500} onClick={() => { setSearch(''); setRows([...rows,
      { key: '', value: '', label: category, id: (rows.at(-1)?.id ?? -1) + 1 }]); }}>+ Добавить факт</button>
  </>;
}

type Entry = { key: string; value: string };
function Merge({ a, b, apply }: { a: Entry; b: Entry; apply: (text: string) => void }) {
  const [value, setValue] = useState(() => combinedValue(a, b));
  return <details style={{ overflowWrap: 'anywhere' }}>
    <summary>{a.key} + {b.key}</summary>
    <p>{a.key}: {a.value}</p><p>{b.key}: {b.value}</p>
    <label>Итог для «{a.key}» · {value.length}/8192<textarea rows={4} value={value} onChange={e => setValue(e.target.value)} /></label>
    <button type="button" disabled={!value.trim() || value.length > 8192} onClick={() => apply(value)}>Объединить в черновике профиля</button>
  </details>;
}

export type TransferProps = {
  current?: import('../../shared/workspace').Session;
  onImport: (session: import('../../shared/workspace').Session) => Promise<boolean>;
};

export function ServerData({ send, current, onImport, selection }: TransferProps & SelectionProps & { send: Send }) {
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
  const [organization, setOrganization] = useState<Organization>();
  const [generation, setGeneration] = useState(0);
  async function openProfile(body?: ProfileFields, options?: Options) {
    setNotice('');
    const result = await send({ op: 'profile', body, organization: options });
    if (result?.profile) {
      setPage(undefined);
      setEdit(undefined);
      setProfile(result.profile);
      setGeneration(n => n + 1);
      setOrganization(result.organization);
      if (body) setNotice(options && !result.organization ? 'Профиль сохранён, но локальные категории и журнал обновить не удалось.' : 'Профиль сохранён.');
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
  return <details className="server-data">
    <summary>Данные на сервере</summary>
    {current && <>
      <p>На сервер отправятся название и запросы и ответы, включая ошибки и отмены, всех провайдеров с ID запуска, модели и провайдера. Вложения отправляются по разрешениям в аккаунте. Сводки журнала — по разрешению. В ответах могут быть фрагменты файлов.</p>
      <button disabled={current.turns.some(t => t.status === 'running')} onClick={async () => {
        setNotice('');
        const result = await send({ op: 'upload', id: current.id });
        if (result?.uploaded) await load({ kind: 'sessions' }, 0, '',
          `Сохранено пар: ${result.uploaded}. Пропущено: ${result.skipped}. Повторная отправка добавляет только новые пары.`);
      }}>Сохранить текст «{current.title}» на сервере</button>
    </>}
      <button onClick={() => openProfile()}>Профиль и память</button>
      {(Object.keys(tabs) as (keyof typeof tabs)[]).map(k =>
        <button key={k} onClick={() => load({ kind: k })}>{tabs[k]}</button>)}
    <p role="status">{notice}</p>
    {profile && <form key={generation} onSubmit={e => {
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
      const labels = values.getAll('factLabel');
      void openProfile({ name: get('name'), avatar: profile.avatar, systemPrompt: get('prompt'), facts }, organization ? {
        track: values.has('trackFacts'), clear: values.has('clearFacts'),
        categories: keys.map((key, i) => [key, String(labels[i] ?? '')]),
      } : undefined);
    }}>
      <label>Имя<input name="name" required maxLength={80} defaultValue={profile.name} /></label>
      <label>Системный промпт<textarea name="prompt" rows={5} maxLength={65536} defaultValue={profile.systemPrompt} /></label>
      <FactEditor selection={selection} facts={profile.facts} organization={organization} />
      <button>Сохранить профиль на сервере</button>
    </form>}
    {page && kind && <>
      <h4>{kind === 'messages' ? page.title : tabs[kind]}</h4>
      {kind === 'messages' && <><button onClick={() => load({ kind: 'sessions' }, chatOffset)}>← К чатам</button>
        <p>История с начала чата. Запись сообщения не вызывает модель.</p></>}
      {kind === 'providers' && <p>Ключи на сервере нельзя использовать для локальных запросов.</p>}
      {!page.locked && !edit && <button onClick={() => { setRemove(undefined); setEdit('new'); }}>Добавить</button>}
      {edit && <RecordForm target={page.target} row={edit === 'new' ? undefined : edit}
        save={mutate} cancel={() => setEdit(undefined)} />}
      {!edit && <>
        {!page.items.length && <p>{'Нет записей на этой странице.'}</p>}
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
