import { useState } from 'react';
import { DEFAULT_LIMITS, maximum, runLimitsSchema, type RunLimits } from '../../shared/run-limits';

const labels = {
  budgetRub: 'Агент: порог задачи, ₽', rateRub: 'Агент: ₽ за миллион токенов',
  contextTokens: 'Агент: оценка входа на запрос', taskTokens: 'Агент: токены за задачу',
  responseSeconds: 'Ожидание ответа модели, сек',
  backgroundSeconds: 'Генерация названия сессии, сек',
  modelRequests: 'Запросы к модели',
  toolCalls: 'Вызовы инструментов',
};

export function AdvancedSettings({ full, shared, value, busy, save }: {
  full?: boolean; shared: boolean; value: RunLimits; busy: boolean; save: (limits: RunLimits, sharedHistory: boolean, fullHistory: boolean) => Promise<void>;
}) {
  const [complete, setComplete] = useState(!!full);
  const [sharing, setSharing] = useState(shared);
  const [draft, setDraft] = useState<Partial<Record<keyof RunLimits, string | number>>>(value);
  const [error, setError] = useState('');
  function field(key: keyof RunLimits) {
    return <label className="limit-field">
      <span>{labels[key]} <small>(1–{maximum[key]})</small></span>
      <input type="number" min={1} max={maximum[key]} step={1} required={key !== 'contextTokens' && key !== 'taskTokens' && key !== 'budgetRub' && key !== 'rateRub'} placeholder="Без лимита" disabled={busy} value={draft[key] ?? ''}
        onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
    </label>;
  }
  return <form className="limit-settings" onSubmit={async event => {
    event.preventDefault();
    const parsed = runLimitsSchema.safeParse(Object.fromEntries(Object.entries(draft).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)])));
    if (!parsed.success) return setError('Введите целые числа в указанных пределах. Для бюджета укажи ставку.');
    setError('');
    try { await save(parsed.data, sharing, complete); } catch { setError('Не удалось сохранить настройки.'); }
  }}>
    <strong>Тайм-ауты запросов</strong>
    {field('responseSeconds')}{field('backgroundSeconds')}
    <strong>Лимиты на одно сообщение</strong>
    {field('modelRequests')}{field('toolCalls')}
    {field('contextTokens')}{field('taskTokens')}
    <small>Пусто — без ограничения. Перед следующим запросом проверяется примерный вход и сумма с предыдущими раундами. Ответ может превысить порог. Это не денежный лимит. Изображения и файлы в оценке могут сильно завышать расход.</small>
    <strong>Оценка бюджета агента</strong>
    {field('rateRub')}{field('budgetRub')}
    <small>Одна ставка для всех моделей, входа и выхода без скидок. Для порога нужна ставка. Проверка перед каждым запросом, не гарантия максимального списания. Пусто — выключено.</small>
    <small>Для продолжения после вызова инструментов нужен ещё один запрос к модели. При лимите 1 инструменты агента не выполняются.</small>
    <label><input type="checkbox" checked={!complete} disabled={busy} onChange={e => setComplete(!e.target.checked)} /> Сокращать длинную историю в чате и агенте</label>
    <small>Вместо старых сообщений модель получает выдержки без вложений. Часть пар пропускается. Последние 2–10 пар передаются полностью. Отключи для работы с давними деталями. На диске история не меняется.</small>
    <label className="limit-field">
      История между провайдерами
      <select disabled={busy} value={sharing ? 'shared' : 'isolated'} onChange={e => setSharing(e.target.value === 'shared')}>
        <option value="isolated">Изолированная</option>
        <option value="shared">Общая для всех подключений</option>
      </select>
    </label>
    <small>Настройка для всех сессий. При отправке сообщения в общем режиме выбранный провайдер получит историю текущей сессии с вложениями, в том числе из LM Studio. Отключение не отзывает уже переданные данные.</small>
    {sharing && !shared && <label><input type="checkbox" required disabled={busy} /> Разрешаю передавать историю и вложения между провайдерами, включая облачные.</label>}
    {error && <div role="alert">{error}</div>}
    <div className="limit-actions">
      <button type="button" disabled={busy} onClick={() => { setDraft(DEFAULT_LIMITS); setSharing(false); setComplete(false); setError(''); }}>По умолчанию</button>
      <button type="submit" className="primary" disabled={busy}>Сохранить</button>
    </div>
  </form>;
}
