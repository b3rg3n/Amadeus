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
  profile: ConnectionProfile;
}

export function ModelPicker({ selectedId, favorites, onFavorite, onSelect, onCatalogChange, disabled, profile }: ModelPickerProps) {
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
  const [result, setResult] = useState<ModelCatalogResult>();

  useEffect(() => {
    let ignore = false;
    function finish(next: ModelCatalogResult) {
      if (ignore) return;
      setResult(next);
      onCatalogChange(next);
    }
    if (!profile.id) return;
    void window.amadeus.providerModels(profile.id).then(finish, () => finish({ ok: false, reason: 'unavailable' }));
    return () => { ignore = true; };
  }, []);

  const models = useMemo(() => result?.ok ? favoritesFirst(result.models, favorites) : [], [result, favorites]);
  useEffect(() => { if (disabled) menu.current?.hidePopover(); }, [disabled]);
  const [query, setQuery] = useState('');
  const results = useRef<HTMLDivElement>(null);
  const visible = useMemo(() => filterModels(models, query), [models, query]);
  const local = profile.fields === 'local';
  const customId = profile.fields === 'openai' && query.trim().length <= 1024 && !models.some(m => m.id === query.trim()) ? query.trim() : '';
  const manual = profile.manualModel && !models.length;
  let status = '';
  if (!result) status = 'Загружаем модели…';
  else if (!result.ok) status = providerMessages[result.reason] + (manual && result.reason === 'unavailable' ? ' Введите ID модели вручную.' : '');
  else if (!models.length) status = local ? 'Нет загруженных чат-моделей. Загрузите модель в LM Studio и обновите список.' : manual ? 'Список пуст. Введите ID модели вручную.' : 'Нет доступных чат-моделей.';

  const triggerLabel = selectedId || (!result ? 'Загрузка…' : !result.ok ? 'Нет подключения' : !models.length ? 'Нет моделей' : 'Выберите модель');

  return (
    <div className="model-picker">
      <div className="model-picker-controls">
        {manual ? (
          <input aria-label="ID модели" placeholder="Введите ID модели" maxLength={1024} value={selectedId}
            title={status || undefined} disabled={disabled} onChange={(event) => onSelect(event.currentTarget.value)} />
        ) : (
          <button type="button" className="model-trigger" popoverTarget={menuId} aria-label={`Модель: ${selectedId || 'не выбрана'}`}
            title={selectedId || status || 'Выберите модель'} disabled={disabled || !models.length}>
            <span>{triggerLabel}</span>
          </button>
        )}
        {manual && !local && star(selectedId.trim())}
        {!manual && <div ref={menu} id={menuId} className="model-options" popover="auto"
          onToggle={event => {
            setOpen(event.currentTarget.matches(':popover-open'));
            setQuery('');
          }} onKeyDown={event => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.model-choice'));
            const index = items.indexOf(event.target as HTMLButtonElement);
            if (index === 0 && event.key === 'ArrowUp') event.currentTarget.querySelector('input')?.focus();
            else items[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
          }}>
          {open && <>
            <input type="search" autoFocus aria-label="Поиск модели" placeholder="Поиск по названию или ID…"
              value={query} onChange={event => {
                setQuery(event.currentTarget.value);
                if (results.current) results.current.scrollTop = 0;
              }} onKeyDown={event => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.stopPropagation();
                if (query.trim() && !visible.length) results.current?.querySelector<HTMLButtonElement>('.model-choice')?.click();
                else if (query.trim()) results.current?.querySelector<HTMLButtonElement>('.model-row .model-choice')?.click();
              }} />
            <div className="model-results" ref={results}>
              {customId && <button type="button" className="model-choice" disabled={disabled}
                onClick={() => { menu.current?.hidePopover(); onSelect(customId); }}>Использовать ID: {customId}</button>}
              {!customId && !visible.length && <div role="status">Модели не найдены</div>}
              {visible.map(({ id, name }) => <div key={id} className="model-row">
                <button type="button" className="model-choice" title={name || id} aria-pressed={id === selectedId}
                  disabled={disabled} onClick={() => { menu.current?.hidePopover(); onSelect(id); }}>
                  {id === selectedId ? '✓ ' : ''}{id}
                </button>
                {star(id)}
              </div>)}
            </div>
          </>}
        </div>}
      </div>
      <p role="status" className={saveError ? 'model-picker-error' : 'visually-hidden'}>{saveError ? 'Не удалось сохранить избранное.' : status}</p>
    </div>
  );
}
