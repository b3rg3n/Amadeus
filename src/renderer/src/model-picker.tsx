import { providerMessages } from '../../shared/provider-errors';
import { useEffect, useState } from 'react';
import { type ModelCatalogResult } from '../../shared/model-catalog';
import type { CompatibleProfile } from '../../shared/compatible-provider';

interface ModelPickerProps {
  selectedId: string;
  onSelect: (id: string) => void;
  onCatalogChange: (catalog?: ModelCatalogResult) => void;
  disabled: boolean;
  profile?: CompatibleProfile;
}

export function ModelPicker({ selectedId, onSelect, onCatalogChange, disabled, profile }: ModelPickerProps) {
  const [result, setResult] = useState<ModelCatalogResult>();

  useEffect(() => {
    let ignore = false;
    function finish(next: ModelCatalogResult) {
      if (ignore) return;
      setResult(next);
      onCatalogChange(next);
    }
    const request = profile ? window.amadeus.listCompatibleModels(profile.id) : window.amadeus.listPlusVibeModels();
    void request.then(finish, () => finish({ ok: false, reason: 'unavailable' }));
    return () => { ignore = true; };
  }, []);

  const models = result?.ok ? result.models : [];
  const local = profile?.apiType === 'lm-studio';
  const manual = profile && !local && !models.length;
  let status = '';
  if (!result) status = 'Загружаем модели…';
  else if (!result.ok) status = providerMessages[result.reason] + (manual && result.reason === 'unavailable' ? ' Введите ID модели вручную.' : '');
  else if (!models.length) status = local ? 'Нет загруженных чат-моделей. Загрузите модель в LM Studio и обновите список.' : profile ? 'Список пуст. Введите ID модели вручную.' : 'Нет доступных чат-моделей.';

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
            {models.map(({ id, name }) => <option key={id} title={name} value={id}>{id}</option>)}
          </select>
        )}
      </div>
      <p role="status">{status}</p>
    </div>
  );
}
