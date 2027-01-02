import { useState } from 'react';
import { category, filters, searchList, type Filter } from './integration-list';

function Badge({ name }: { name: string }) {
  const hue = Array.from(name).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 0);
  const initials = name.match(/[\p{Lu}\d]/gu)?.slice(0, 2).join('') || Array.from(name).slice(0, 2).join('').toUpperCase();
  return <span aria-hidden="true" className="integration-badge" style={{ background: `hsl(${hue} 52% 32%)` }}>{initials}</span>;
}
import type { ConnectionProfile } from '../../shared/connections';
import { saveCompatibleSchema } from '../../shared/compatible-provider';
import { ApiKeyRow } from './api-key-row';

const labels = {
  none: 'Ключ не сохранён.', encrypted: 'Ключ хранится на устройстве в зашифрованном виде.',
  memory: 'Ключ хранится только до закрытия приложения.', unavailable: 'Ключ недоступен. Его можно заменить или удалить.',
};

const shortStatus = { none: 'Без ключа', encrypted: 'Ключ зашифрован', memory: 'Ключ до закрытия', unavailable: 'Ключ недоступен' };
const isNew = (row: ConnectionProfile) => row.fields === 'openai' && !row.id;
const heading = (row: ConnectionProfile) => isNew(row) ? '＋ Добавить OpenAI-совместимый API'
  : row.fields === 'local' ? 'LM Studio' : row.name;

type BackupGroup = { status: string; content: React.ReactNode; names: string[] };
export function ConnectionList({ rows, renderLocal, backups, unlinked = [] }: {
  rows: ConnectionProfile[];
  renderLocal: (row: ConnectionProfile) => React.ReactNode;
  backups?: (row: ConnectionProfile) => BackupGroup | undefined;
  unlinked?: { id: string; name: string; content: React.ReactNode }[];
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [alphabetical, setAlphabetical] = useState(false);
  const create = rows.find(isNew);
  const localCards = rows.filter(row => !isNew(row)).map(row => {
    const group = backups?.(row);
    const kind = category(row);
    const status = row.unavailable ? 'Недоступно' : row.fields === 'local' ? filters[kind]
      : row.fields === 'openai' && row.storage === 'none' ? 'Настроено без ключа' : shortStatus[row.storage];
    return {
      key: row.slot, kind, name: row.fields === 'local' && row.name !== 'LM Studio' ? `LM Studio · ${row.name}` : heading(row),
      terms: [row.name, row.baseURL, ...(group?.names ?? [])],
      status: [row.fields !== 'key' && row.baseURL, status, group?.status].filter(Boolean).join(' · '),
      content: <>
        {group && <h4>На устройстве</h4>}
        {renderLocal(row)}
        {group && <details className="connection-backups"><summary>Резервные копии</summary>{group.content}</details>}
      </>,
    };
  });
  const cloudCards = unlinked.map(item => ({ ...item, key: `cloud:${item.id}`, kind: 'cloud' as const, terms: [], status: filters.cloud }));
  const { cards, counts } = searchList([...localCards, ...cloudCards], search, filter, alphabetical);
  return <>
    <div className="integration-toolbar">
      <input type="search" className="connection-search" aria-label="Поиск подключений" placeholder="Название или адрес API" value={search} onChange={event => setSearch(event.target.value)} />
      <select aria-label="Сортировка интеграций" value={alphabetical ? 'name' : 'default'} onChange={event => setAlphabetical(event.target.value === 'name')}>
        <option value="default">По умолчанию</option><option value="name">По названию</option>
      </select>
    </div>
    <div className="integration-filters" role="group" aria-label="Фильтр интеграций">
      {(Object.keys(filters) as Filter[]).map(key => (key !== 'cloud' || backups) &&
        <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{filters[key]} · {counts[key]}</button>)}
    </div>
    {create && <details className="connection-editor integration-add"><summary>{heading(create)}</summary>{renderLocal(create)}</details>}
    {!counts[filter] && <p role="status">Нет подходящих интеграций.{' '}
      {(search || filter !== 'all') && <button type="button" onClick={() => { setSearch(''); setFilter('all'); }}>Сбросить фильтры</button>}</p>}
    {cards.map(card => <details className="connection-editor integration-card" key={card.key} hidden={!card.visible}>
      <summary><Badge name={card.name} /><span>{card.name}<span className="connection-status">{card.status}</span></span></summary>
      {card.content}
    </details>)}
  </>;
}

export function ConnectionSettings({ row, disabled, setBusy, onSaved }: {
  row: ConnectionProfile; disabled: boolean; setBusy: (busy: boolean) => void;
  onSaved: (profile: ConnectionProfile, removed: boolean) => Promise<void>;
}) {
  const [busy, pending] = useState(false);
  const [error, report] = useState('');
  const local = row.fields === 'local';
  const editable = row.fields !== 'key';
  const title = heading(row);
  const hasKey = row.storage !== 'none';
  async function save(form: HTMLFormElement, remove = false, deleteProfile = false) {
    if (disabled || busy || row.unavailable) return;
    const data = new FormData(form);
    const key = remove ? null : String(data.get('key') ?? '').trim();
    const fields = editable ? { previousId: row.id, name: String(data.get('name')), baseURL: String(data.get('baseURL')) }
      : {};
    if (editable && !remove) {
      const parsed = saveCompatibleSchema.safeParse({ name: fields.name, baseURL: fields.baseURL,
        apiType: local ? 'lm-studio' : 'openai', useKey: hasKey || !!key, key: key || undefined });
      if (!parsed.success) return report(parsed.error.issues.find(i => i.path[0] === 'baseURL')?.message ?? 'Проверьте название и ключ.');
      if (hasKey && !key && (row.storage === 'unavailable' || parsed.data.baseURL !== row.baseURL)) return report('Введите ключ для этого адреса.');
    }
    pending(true);
    setBusy(true);
    report('');
    try {
      const next = await window.amadeus.saveConnection({ slot: row.slot, key, deleteProfile, ...fields });
      form.reset();
      await onSaved(next, remove);
    } catch (error) { report(String(error).includes('Адрес уже добавлен') ? 'Этот адрес уже добавлен. Измените существующее подключение.' : 'Не удалось изменить подключение. Проверьте настройки и ключ.'); }
    finally { pending(false); setBusy(false); }
  }
  return <form className="session-dialog-form" onSubmit={event => { event.preventDefault(); void save(event.currentTarget); }}>
      <fieldset className="compatible-fields" disabled={disabled || busy || row.unavailable}>
        {editable && <>
          <label>Название<input name="name" required maxLength={80} defaultValue={row.id ? row.name : ''} placeholder={row.name} /></label>
          <label>Базовый URL<input name="baseURL" required maxLength={2048} defaultValue={row.baseURL} placeholder="https://api.example.com/v1" /></label>
        </>}
        {local ? <button type="submit">Сохранить LM Studio</button> :
          <ApiKeyRow name={title} optional={editable} busy={busy} hasKey={hasKey} onRemove={form => void save(form, true)} />}
        {row.fields === 'openai' && row.id && <button type="button" onClick={event => {
          if (window.confirm(`Удалить подключение «${row.name}» и его локальный ключ? Облачные копии останутся.`)) {
            void save(event.currentTarget.form!, true, true);
          }
        }}>Удалить подключение</button>}
        {editable ? <>
          <p>{local ? 'Появятся только загруженные чат-модели.' : 'Укажи адрес API без /chat/completions. Если списка моделей нет, введи ID вручную.'}</p>
          {hasKey && <p>Оставьте поле пустым, чтобы сохранить ключ для прежнего адреса.</p>}

        </> : <p>Адрес API: <code>{row.baseURL}</code></p>}
        {row.slot === 'opencode-go' && <p>Для задач программирования в режимах «Агент» и «План». Amadeus не входит в список проверенных клиентов. Автозаголовки и анализ памяти отключены. Ключ проверяется при генерации.</p>}
        {row.slot === 'zai-coding' && <p role="alert">Amadeus не входит в список поддерживаемых клиентов Coding Plan. Используйте только с разрешения Z.AI. Автоперехода на платный API нет.</p>}
        {row.slot === 'zai' && <p>Оплата по тарифам API, не из подписки Coding Plan.</p>}
        {(row.slot === 'zai' || row.slot === 'zai-coding') && <p>Список GLM встроенный. Доступ к модели и ключ проверяются при запросе.</p>}
        {row.unavailable ? <p role="alert">Не удалось прочитать настройки подключения.</p> : !local && <p role="status">{labels[row.storage]}</p>}
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </form>;
}
