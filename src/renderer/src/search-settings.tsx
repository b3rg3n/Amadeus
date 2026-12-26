import { useState } from 'react';
import { DEFAULT_SEARCH, limitsKey, SEARCH_MAX } from '../../shared/search-settings';
import type { ConnectionProfile } from '../../shared/connections';
import { allowedSearch, permissionKey, searchEngineSchema, type SearchPreferences } from '../../shared/search-settings';

export function SearchSettings({ rows, value, change, disabled }: {
  rows: ConnectionProfile[]; value: SearchPreferences; change: (next: SearchPreferences) => void; disabled: boolean;
}) {
  const [error, setError] = useState(false);
  const { engine, permissions } = value;
  function save(next: SearchPreferences) {
    try {
      if (next.engine !== engine) localStorage.setItem('amadeus.search.engine', next.engine);
      else if (engine !== 'off' && next.limits !== value.limits) localStorage.setItem(limitsKey(engine), JSON.stringify(next.limits[engine]));
      else localStorage.setItem('amadeus.search', JSON.stringify(next.permissions));
      setError(false);
    } catch { setError(true); }
    change(next);
  }
  const keyState = rows.find(row => row.slot === 'plusvibe')?.storage;
  return <div className="pref-group search-options">
    <h3>Веб-поиск в режимах «Чат» и «Агент»</h3>
    <label>Поисковый движок
      <select disabled={disabled} value={engine} onChange={event => save({ ...value,
        engine: searchEngineSchema.safeParse(event.target.value).data ?? 'off' })}>
        <option value="off">Отключён для всех подключений</option>
        <option value="provider">По настройкам провайдера</option>
        <option value="plusvibe">PlusVibeAPI — внешний поиск</option>
        <option value="amadeus">Amadeus Search — SearXNG</option>
        <option value="duckduckgo">DuckDuckGo — без ключа (экспериментально)</option>
      </select>
    </label>
    {engine !== 'off' && <>
      <div className="pref-fields">
      {(['queries', 'results'] as const).map(field => {
        const limits = value.limits[engine] ?? DEFAULT_SEARCH;
        return <label key={field}>
          {field === 'queries' ? 'Поисков на сообщение' : 'Результатов на поиск'}
          <select disabled={disabled} value={limits[field]} onChange={event => save({ ...value,
            limits: { ...value.limits, [engine]: { ...limits, [field]: Number(event.target.value) } } })}>
            {Array.from({ length: SEARCH_MAX[field] }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
          </select>
        </label>;
      })}
      </div>
      <p>Модель решает, когда искать. Лимиты сохраняются отдельно для каждого варианта поиска. Сервис может вернуть меньше результатов.</p>
      {engine === 'amadeus'
        ? <p>Нужен вход в Amadeus. Поисковая фраза даже из локального чата передаётся через сервер Amadeus в Bing и DuckDuckGo. До 20 запросов в минуту.</p>
        : engine === 'duckduckgo'
        ? <p>Поисковая фраза отправляется с этого компьютера в DuckDuckGo, в том числе из локального чата. HTML-поиск может потребовать проверку в браузере.</p>
        : <p>Поиск может быть платным.</p>}
      {engine === 'plusvibe' && <p>Поисковая фраза передаётся в PlusVibeAPI, в том числе из локального чата.
        {keyState !== 'memory' && keyState !== 'encrypted' && ' Нужен ключ PlusVibeAPI в разделе «API и модели».'}</p>}
      <h3>Разрешить поиск для подключений</h3>
      {rows.map(row => {
        const id = row.id;
        if (!id || (engine === 'provider' && !row.search)) return null;
        return <div key={id}>
          <label><input type="checkbox" disabled={disabled || row.unavailable} checked={!!allowedSearch(value, row)}
            onChange={event => save({ ...value, permissions: { ...permissions,
              [permissionKey(engine, id)]: event.target.checked ? 'auto' : 'off' } })} />
            {row.name} → {engine === 'provider' ? row.search?.name : engine === 'duckduckgo' ? 'DuckDuckGo' : engine === 'amadeus' ? 'Amadeus Search' : 'PlusVibeAPI'}</label>
          {engine === 'provider' && row.search?.hint && <p>{row.search.hint}</p>}
        </div>;
      })}
    </>}
    <p>Чтение прямых ссылок не зависит от поиска.</p>
    {error && <p role="alert">Не удалось сохранить настройку. Она действует только до перезапуска.</p>}
  </div>;
}
