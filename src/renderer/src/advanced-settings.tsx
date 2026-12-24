import { useState } from 'react';
import { DEFAULT_LIMITS, maximum, runLimitsSchema, type RunLimits } from '../../shared/run-limits';

const labels = {
  responseSeconds: 'Ожидание ответа модели, сек',
  backgroundSeconds: 'Генерация названия сессии, сек',
  modelRequests: 'Запросы к модели',
  toolCalls: 'Вызовы инструментов',
};

export function AdvancedSettings({ value, busy, save }: {
  value: RunLimits; busy: boolean; save: (limits: RunLimits) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Record<keyof RunLimits, string | number>>(value);
  const [error, setError] = useState('');
  function field(key: keyof RunLimits) {
    return <label className="limit-field">
      <span>{labels[key]} <small>(1–{maximum[key]})</small></span>
      <input type="number" min={1} max={maximum[key]} step={1} required disabled={busy} value={draft[key]}
        onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
    </label>;
  }
  return <form className="limit-settings" onSubmit={async event => {
    event.preventDefault();
    const parsed = runLimitsSchema.safeParse(Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Number(v)])));
    if (!parsed.success) return setError('Введите целые числа в указанных пределах.');
    setError('');
    try { await save(parsed.data); } catch { setError('Не удалось сохранить настройки.'); }
  }}>
    <strong>Тайм-ауты запросов</strong>
    {field('responseSeconds')}{field('backgroundSeconds')}
    <strong>Лимиты на одно сообщение</strong>
    {field('modelRequests')}{field('toolCalls')}
    <small>Для продолжения после вызова инструментов нужен ещё один запрос к модели. При лимите 1 инструменты агента не выполняются.</small>
    {error && <div role="alert">{error}</div>}
    <div className="limit-actions">
      <button type="button" disabled={busy} onClick={() => { setDraft(DEFAULT_LIMITS); setError(''); }}>По умолчанию</button>
      <button type="submit" className="primary" disabled={busy}>Сохранить</button>
    </div>
  </form>;
}
