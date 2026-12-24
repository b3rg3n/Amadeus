import { providerMessages } from '../../shared/provider-errors';
import { useEffect, useState } from 'react';
import { type ModelCatalogResult } from '../../shared/model-catalog';
import type { ConnectionProfile } from '../../shared/connections';

interface ModelPickerProps {
  selectedId: string;
  defaultId: string;
  onToggleDefault: () => void;
  onSelect: (id: string) => void;
  onCatalogChange: (catalog?: ModelCatalogResult) => void;
  disabled: boolean;
  profile: ConnectionProfile;
}

export function ModelPicker({ selectedId, defaultId, onToggleDefault, onSelect, onCatalogChange, disabled, profile }: ModelPickerProps) {
  const [saveError, setSaveError] = useState(false);
  const starred = !!defaultId && selectedId.trim() === defaultId;
  const label = starred ? `Снять выбор по умолчанию для ${profile.name}` : `Сделать модель основной для ${profile.name}`;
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

  const models = result?.ok ? result.models : [];
  const local = profile.fields === 'local' && !profile.replace;
  const manual = profile.manualModel && !models.length;
  let status = '';
  if (!result) status = 'Загружаем модели…';
  else if (!result.ok) status = providerMessages[result.reason] + (manual && result.reason === 'unavailable' ? ' Введите ID модели вручную.' : '');
  else if (!models.length) status = local ? 'Нет загруженных чат-моделей. Загрузите модель в LM Studio и обновите список.' : manual ? 'Список пуст. Введите ID модели вручную.' : 'Нет доступных чат-моделей.';

  return (
    <div className="model-picker">
      <div className="model-picker-controls">
        {manual ? (
          <input aria-label="ID модели" placeholder="Введите ID модели" maxLength={1024} value={selectedId}
            disabled={disabled} onChange={(event) => onSelect(event.currentTarget.value)} />
        ) : (
          <select aria-label="Модель"
            title={selectedId || 'Выберите модель'} value={selectedId} disabled={disabled || !models.length} onChange={(event) => onSelect(event.currentTarget.value)}>
            <option value="" disabled>Выберите модель</option>
            {models.map(({ id, name }) => <option key={id} title={name} value={id}>{id === defaultId && !starred ? '★ ' : ''}{id}</option>)}
          </select>
        )}
        {!local && <button type="button" className="model-star" aria-pressed={starred} aria-label={label}
          title={label} disabled={disabled || !selectedId.trim()} onClick={() => {
            try { onToggleDefault(); setSaveError(false); }
            catch { setSaveError(true); }
          }}>{starred ? '★' : '☆'}</button>}
      </div>
      <p role="status">{saveError ? 'Не удалось сохранить модель по умолчанию.' : status}</p>
    </div>
  );
}
