import { providerMessages } from '../../shared/provider-errors';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { favoritesFirst, filterModels } from './model-default';
import { type ModelCatalogResult } from '../../shared/model-catalog';
import type { ConnectionProfile } from '../../shared/connections';

interface ModelPickerProps {
  selectedId: string;
  favorites: string[];
  onFavorite: (id: string) => void;
  onSelect: (id: string) => void;
  onCatalogChange: (catalog?: ModelCatalogResult) => void;
  disabled: boolean;
  profile?: ConnectionProfile;
  connections: ConnectionProfile[];
  selectProvider(row: ConnectionProfile): Promise<void>;
  providerError: string;
  revision: number;
  switching: boolean;
}

export function ModelPicker({ selectedId, favorites, onFavorite, onSelect, onCatalogChange, disabled, profile,
  connections, selectProvider, providerError, revision, switching }: ModelPickerProps) {
  const [saveError, setSaveError] = useState(false);
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  function star(id: string) {
    const active = favorites.includes(id);
    const label = active ? `Убрать ${id} из избранного` : `Добавить ${id} в избранное`;
    return <button type="button" className="model-star" aria-pressed={active} aria-label={label}
      title={label} disabled={disabled || !id} onClick={() => {
        try { onFavorite(id); setSaveError(false); }
        catch { setSaveError(true); }
      }}>{active ? '★' : '☆'}</button>;
  }
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<ModelCatalogResult>();

  useEffect(() => {
    let ignore = false;
    function finish(next: ModelCatalogResult) {
      if (ignore) return;
      setResult(next);
      onCatalogChange(next);
    }
    setResult(undefined);
    setSaveError(false);
    setQuery('');
    if (!profile?.id) return;
    void window.amadeus.providerModels(profile.id).then(finish, () => finish({ ok: false, reason: 'unavailable' }));
    return () => { ignore = true; };
  }, [profile?.id, revision, refresh]);

  const models = useMemo(() => result?.ok ? favoritesFirst(result.models, favorites) : [], [result, favorites]);
  useEffect(() => { if (disabled && !switching) menu.current?.hidePopover(); }, [disabled, switching]);
  const [query, setQuery] = useState('');
  const results = useRef<HTMLDivElement>(null);
  const visible = useMemo(() => filterModels(models, query), [models, query]);
  const local = profile?.fields === 'local';
  const customId = profile?.fields === 'openai' && query.trim().length <= 1024 && !models.some(m => m.id === query.trim()) ? query.trim() : '';
  const manual = profile?.manualModel && !models.length;
  let status = '';
  if (!profile?.id) status = 'Выберите провайдера или добавьте подключение в настройках.';
  else if (!result) status = 'Загружаем модели…';
  else if (!result.ok) status = providerMessages[result.reason] + (manual && result.reason === 'unavailable' ? ' Введите ID модели вручную.' : '');
  else if (!models.length) status = local ? 'Нет загруженных чат-моделей. Загрузите модель в LM Studio и обновите список.' : manual ? 'Список пуст. Введите ID модели вручную.' : 'Нет доступных чат-моделей.';

  const triggerLabel = !profile?.id ? 'Выберите провайдера' : selectedId || (!result ? 'Загрузка…' : !result.ok ? 'Нет подключения' : !models.length ? 'Нет моделей' : 'Выберите модель');

  return (
    <div className="model-picker">
      <div className="model-picker-controls">
        <button type="button" className="model-trigger" popoverTarget={menuId} aria-label={`Модель: ${selectedId || 'не выбрана'}`}
          title={selectedId || status || 'Выберите модель'} disabled={disabled || switching}>
          <span>{triggerLabel}</span>
        </button>
        <div ref={menu} id={menuId} className="model-options" popover="auto"
          onToggle={event => {
            setOpen(event.currentTarget.matches(':popover-open'));
            setQuery('');
          }} onKeyDown={event => {
            if (event.target instanceof HTMLSelectElement) return;
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.model-choice'));
            const index = items.indexOf(event.target as HTMLButtonElement);
            if (index === 0 && event.key === 'ArrowUp') event.currentTarget.querySelector('input')?.focus();
            else items[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
          }}>
          <div className="model-provider-row">
            <select aria-label="Провайдер API" value={profile?.slot ?? ''} disabled={disabled || switching}
              onChange={e => {
                const next = connections.find(row => row.slot === e.target.value);
                if (next) void selectProvider(next);
              }}>
              {!profile && <option disabled value="">Выберите подключение</option>}
              {connections.map(row => row.id && <option key={row.slot} value={row.slot} disabled={row.unavailable}>{row.name}</option>)}
            </select>
            <button type="button" title="Обновить модели" aria-label="Обновить модели" disabled={disabled || switching || !profile?.id || !result}
              onClick={() => { onCatalogChange(undefined); setRefresh(n => n + 1); }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 3v6h-6M3 21v-6h6M21 9a9 9 0 0 0-17-1M3 15a9 9 0 0 0 17 1" />
              </svg>
            </button>
          </div>
          {open && <>
            {providerError && <small role="alert">{providerError}</small>}
            {status && <small>{status}</small>}
            {manual && result ? <div className="model-provider-row">
              <input aria-label="ID модели" placeholder="Введите ID модели" maxLength={1024} value={selectedId}
                disabled={disabled || switching} onChange={event => onSelect(event.currentTarget.value)} />
              {!local && star(selectedId.trim())}
            </div> : <input type="search" autoFocus aria-label="Поиск модели" placeholder="Поиск по названию или ID…"
              value={query} onChange={event => {
                setQuery(event.currentTarget.value);
                if (results.current) results.current.scrollTop = 0;
              }} onKeyDown={event => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.stopPropagation();
                if (query.trim() && !visible.length) results.current?.querySelector<HTMLButtonElement>('.model-choice')?.click();
                else if (query.trim()) results.current?.querySelector<HTMLButtonElement>('.model-row .model-choice')?.click();
              }} />}
            <div className="model-results" ref={results}>
              {customId && <button type="button" className="model-choice" disabled={disabled || switching}
                onClick={() => { menu.current?.hidePopover(); onSelect(customId); }}>Использовать ID: {customId}</button>}
              {!status && !customId && !visible.length && <div role="status">Модели не найдены</div>}
              {visible.map(({ id, name }) => <div key={id} className="model-row">
                <button type="button" className="model-choice" title={name || id} aria-pressed={id === selectedId}
                  disabled={disabled || switching} onClick={() => { menu.current?.hidePopover(); onSelect(id); }}>
                  {id === selectedId ? '✓ ' : ''}{id}
                </button>
                {star(id)}
              </div>)}
            </div>
          </>}
        </div>
      </div>
      <p role="status" className={saveError ? 'model-picker-error' : 'visually-hidden'}>{saveError ? 'Не удалось сохранить избранное.' : status}</p>
    </div>
  );
}
