import { useEffect, useState } from 'react';
import type { PlusVibeModelsResult } from '../../shared/plusvibe';

const errorMessages: Record<Extract<PlusVibeModelsResult, { ok: false }>['reason'], string> = {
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
  onReadyChange: (ready: boolean) => void;
  disabled: boolean;
}

export function ModelPicker({ selectedId, onSelect, onReadyChange, disabled }: ModelPickerProps) {
  const [result, setResult] = useState<PlusVibeModelsResult>();
  const [refreshCount, setRefreshCount] = useState(0);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let ignore = false;
    function finish(next: PlusVibeModelsResult) {
      if (ignore) return;
      setResult(next);
      if (!next.ok || !next.modelIds.includes(selectedId)) onSelect('');
      onReadyChange(next.ok && next.modelIds.length > 0);
    }
    void window.amadeus.listPlusVibeModels().then(finish, () => finish({ ok: false, reason: 'unavailable' }));
    return () => { ignore = true; };
  }, [refreshCount]);

  const models = result?.ok ? result.modelIds : [];
  const filter = query.trim().toLowerCase();
  const matches = models.filter((id) => id.toLowerCase().includes(filter));
  let status = '';
  if (!result) status = 'Загружаем модели…';
  else if (!result.ok) status = errorMessages[result.reason];
  else if (!models.length) status = 'Нет доступных чат-моделей.';
  else if (!matches.length) status = 'По этому ID ничего не найдено.';

  return (
    <div className="model-picker">
      <div className="model-picker-controls">
        <input
          type="search"
          aria-label="Поиск модели по ID"
          placeholder="Найти модель по ID"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <select aria-label="Модель" value={selectedId} disabled={disabled || !models.length} onChange={(event) => onSelect(event.currentTarget.value)}>
          <option value="" disabled>Выберите модель</option>
          {selectedId && models.includes(selectedId) && !matches.includes(selectedId) && (
            <option value={selectedId} hidden>{selectedId}</option>
          )}
          {matches.map((id) => <option key={id} value={id}>{id}</option>)}
        </select>
        <button type="button" disabled={disabled || !result} onClick={() => {
          onReadyChange(false);
          setResult(undefined);
          setRefreshCount((count) => count + 1);
        }}>Обновить модели</button>
      </div>
      <p role="status">{status}</p>
    </div>
  );
}
