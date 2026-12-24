import { useEffect, useState } from 'react';
import { type ModelCatalogResult } from '../../shared/model-catalog';
import type { CompatibleProfile } from '../../shared/compatible-provider';

const errorMessages: Record<Extract<ModelCatalogResult, { ok: false }>['reason'], string> = {
  'no-key': 'Добавьте API-ключ в разделе «Подключение PlusVibeAPI».',
  unauthorized: 'PlusVibeAPI не принял ключ. Проверьте или замените его.',
  forbidden: 'У этого ключа нет доступа к списку моделей.',
  'rate-limited': 'Слишком много запросов. Подождите и обновите список.',
  network: 'Не удалось связаться с PlusVibeAPI. Проверьте подключение к сети.',
  unavailable: 'PlusVibeAPI не вернул список моделей. Попробуйте обновить его.',
};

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
  else if (!result.ok) status = local ? 'LM Studio недоступна. Проверьте сервер и авторизацию, затем обновите список.' : profile ? (result.reason === 'no-key' ? 'Введите ключ в настройках профиля.' : 'Список моделей недоступен. Введите ID вручную.') : errorMessages[result.reason];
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
