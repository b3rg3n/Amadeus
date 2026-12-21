import { useEffect, useState } from 'react';
import type { PlusVibeModelsResult } from '../../shared/plusvibe';
import type { PlusVibePricing } from '../../shared/plusvibe-pricing';
import { findModelPrice } from './model-price';
import type { CompatibleProfile } from '../../shared/compatible-provider';

const priceFormat = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 15 });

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
  onCatalogChange: (catalog?: PlusVibeModelsResult) => void;
  disabled: boolean;
  profile?: CompatibleProfile;
}

export function ModelPicker({ selectedId, onSelect, onCatalogChange, disabled, profile }: ModelPickerProps) {
  const [result, setResult] = useState<PlusVibeModelsResult>();
  const [pricing, setPricing] = useState<PlusVibePricing | null>();
  const [refreshCount, setRefreshCount] = useState(0);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let ignore = false;
    function finish(next: PlusVibeModelsResult) {
      if (ignore) return;
      setResult(next);
      onCatalogChange(next);
    }
    const request = profile ? window.amadeus.listCompatibleModels(profile.id) : window.amadeus.listPlusVibeModels();
    void request.then(finish, () => finish({ ok: false, reason: 'unavailable' }));
    function finishPricing(next?: PlusVibePricing) {
      if (!ignore) setPricing(next ?? null);
    }
    if (!profile) void window.amadeus.listPlusVibePricing().then(finishPricing, () => finishPricing());
    return () => { ignore = true; };
  }, [refreshCount]);

  const models = result?.ok ? result.modelIds : [];
  const local = profile?.apiType === 'lm-studio';
  const manual = profile && !local && !models.length;
  const filter = query.trim().toLowerCase();
  const matches = models.filter((id) => id.toLowerCase().includes(filter));
  const price = pricing && selectedId ? findModelPrice(pricing, selectedId) : undefined;
  const variantLabel = selectedId.includes(':') ? price?.providerAlias ?? selectedId
    : price?.providerAlias ? `по умолчанию (${price.providerAlias})` : 'по умолчанию';
  let status = '';
  if (!result) status = 'Загружаем модели…';
  else if (!result.ok) status = local ? 'LM Studio недоступна. Проверьте сервер и авторизацию, затем обновите список.' : profile ? (result.reason === 'no-key' ? 'Введите ключ в настройках профиля.' : 'Список моделей недоступен. Введите ID вручную.') : errorMessages[result.reason];
  else if (!models.length) status = local ? 'Нет загруженных чат-моделей. Загрузите модель в LM Studio и обновите список.' : profile ? 'Список пуст. Введите ID модели вручную.' : 'Нет доступных чат-моделей.';
  else if (!matches.length) status = 'По этому ID ничего не найдено.';

  return (
    <div className="model-picker">
      <div className="model-picker-controls">
        {manual ? (
          <input aria-label="ID модели" placeholder="Введите ID модели" maxLength={1024} value={selectedId}
            disabled={disabled} onChange={(event) => onSelect(event.currentTarget.value)} />
        ) : <>
          <input type="search" aria-label="Поиск модели по ID" placeholder="Найти модель по ID" value={query}
            onChange={(event) => setQuery(event.currentTarget.value)} />
          <select aria-label="Модель" aria-describedby={!profile && selectedId ? 'model-price' : undefined}
            value={selectedId} disabled={disabled || !models.length} onChange={(event) => onSelect(event.currentTarget.value)}>
            <option value="" disabled>Выберите модель</option>
            {selectedId && models.includes(selectedId) && !matches.includes(selectedId) && (
              <option value={selectedId} hidden>{selectedId}</option>
            )}
            {matches.map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </>}
        <button type="button" disabled={disabled || !result} onClick={() => {
          onCatalogChange();
          setResult(undefined);
          setPricing(undefined);
          setRefreshCount((count) => count + 1);
        }}>Обновить модели</button>
      </div>
      <p role="status">{status}</p>
      {!profile && selectedId && <p id="model-price" role="status">
        {pricing && price ? <>
          Ориентир за 1 млн токенов ({pricing.currency}): вход {priceFormat.format(price.inputPerMillion)}, выход {priceFormat.format(price.outputPerMillion)}.
          {' '}Вариант: {variantLabel}.
          {' '}Фактические списания — в «Расходах».
        </> : pricing === undefined ? 'Загружаем тариф…' : 'Тариф недоступен.'}
      </p>}
    </div>
  );
}
