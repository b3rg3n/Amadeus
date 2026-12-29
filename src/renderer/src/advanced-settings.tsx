import { NumberField } from './number-field';
import { useState } from 'react';
import { generationSchema, type GenerationOptions } from '../../shared/settings';
import { DEFAULT_LIMITS, maximum, runLimitsSchema, type RunLimits } from '../../shared/run-limits';

const labels = {
  budgetRub: 'Агент: порог задачи, ₽', rateRub: 'Агент: ₽ за миллион токенов',
  contextTokens: 'Агент: оценка входа на запрос', taskTokens: 'Агент: токены за задачу',
  responseSeconds: 'Ожидание ответа модели, сек',
  backgroundSeconds: 'Генерация названия сессии, сек',
  modelRequests: 'Запросы к модели',
  toolCalls: 'Вызовы инструментов',
};

type ModelTarget = { key: string; name: string; options?: GenerationOptions; reasoning?: boolean };

function GenerationFields({ target }: { target: ModelTarget }) {
  const [wholeResponse, setWholeResponse] = useState(!!target.options?.wholeResponse);
  const [temperature, setTemperature] = useState(String(target.options?.temperature ?? ''));
  const [effort, setEffort] = useState<string>(target.options?.reasoning_effort ?? '');
  return <>
    <small style={{ overflowWrap: 'anywhere' }}>{target.name} · только на этом устройстве, для чата и агента</small>
    <NumberField label="Температура (0–2)" name="temperature" min={0} max={2} increment={0.1}
      placeholder="Авто" value={temperature} onValue={setTemperature} />
    <small>Ниже — более предсказуемые ответы, выше — больше разнообразия. Пусто — выбор модели.</small>
    <label className="limit-field">Уровень рассуждения
      <select name="reasoning_effort" value={effort} onChange={e => setEffort(e.target.value)}>
        <option value="">По умолчанию</option>
        <option value="low">Низкий</option><option value="medium">Средний</option><option value="high">Высокий</option>
      </select>
    </label>
    <small>{target.reasoning === false ? 'По данным каталога, модель не поддерживает рассуждения. ' : ''}Высокий уровень может увеличить время и стоимость ответа. Некоторые модели не принимают эти параметры вместе или по отдельности.</small>
    <label><input type="checkbox" name="wholeResponse" checked={wholeResponse} onChange={e => setWholeResponse(e.target.checked)} /> Получать ответ целиком</label>
    <small>Попробуйте, если вместо букв появляются символы �. Текст появится после завершения генерации.</small>
    <button type="button" onClick={() => { setTemperature(''); setEffort(''); setWholeResponse(false); }}>Сбросить параметры модели</button>
  </>;
}

export function AdvancedSettings({ aiTitles, subagentsEnabled, full, shared, value, busy, save, target }: {
  target?: ModelTarget;
  aiTitles: boolean; subagentsEnabled: boolean; full?: boolean; shared: boolean; value: RunLimits; busy: boolean; save: (limits: RunLimits, sharedHistory: boolean, fullHistory: boolean, aiTitles: boolean, subagentsEnabled: boolean, options?: GenerationOptions) => Promise<void>;
}) {
  const [complete, setComplete] = useState(!!full);
  const [sharing, setSharing] = useState(shared);
  const [draft, setDraft] = useState<Partial<Record<keyof RunLimits, string | number>>>(value);
  const [error, setError] = useState('');
  function field(key: keyof RunLimits) {
    return <NumberField label={labels[key]} hint={`(1–${maximum[key]})`} min={1} max={maximum[key]}
      required={key !== 'contextTokens' && key !== 'taskTokens' && key !== 'budgetRub' && key !== 'rateRub'}
      placeholder="Без лимита" disabled={busy} value={draft[key] ?? ''}
      onValue={next => setDraft({ ...draft, [key]: next })} />;
  }
  return <form className="limit-settings" onSubmit={async event => {
    event.preventDefault();
    const parsed = runLimitsSchema.safeParse(Object.fromEntries(Object.entries(draft).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)])));
    if (!parsed.success) return setError('Введите целые числа в указанных пределах. Для бюджета укажи ставку.');
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const temperature = form.get('temperature');
    const options = generationSchema.safeParse({
      wholeResponse: form.has('wholeResponse') || undefined,
      temperature: temperature ? Number(temperature) : undefined,
      reasoning_effort: form.get('reasoning_effort') || undefined,
    });
    if (!options.success) return setError('Проверь температуру и уровень рассуждения.');
    setError('');
    try { await save(parsed.data, sharing, complete, form.has('aiTitles'), form.has('subagentsEnabled'), target ? options.data : undefined); } catch { setError('Не удалось сохранить настройки.'); }
  }}>
    <section className="pref-group">
      <h3>Генерация ответа</h3>
      {target ? <fieldset disabled={busy} style={{ display: 'grid', gap: 10, border: 0, padding: 0, minWidth: 0 }}>
        <GenerationFields key={target.key} target={target} />
      </fieldset> : <small>Выбери модель в чате, чтобы настроить генерацию.</small>}
      <label><input type="checkbox" name="aiTitles" defaultChecked={aiTitles} disabled={busy} /> Создавать названия чатов с помощью ИИ</label>
      <small>После первого ответа отправляется отдельный запрос, который может стоить денег. Если отключить, останется начало сообщения. Умная память настраивается отдельно.</small>
      <label><input type="checkbox" name="subagentsEnabled" defaultChecked={subagentsEnabled} disabled={busy} /> Разрешить субагентов (параллельное исследование и ревью)</label>
      <small>Модель сможет запускать до 4 изолированных read-only субагентов одновременно (explorer, research, reviewer, general) без правок файлов и команд терминала. Их токены учитываются в общих лимитах задачи.</small>
    </section>
    <section className="pref-group">
      <h3>Тайм-ауты запросов</h3>
      {field('responseSeconds')}{field('backgroundSeconds')}
    </section>
    <section className="pref-group">
      <h3>Лимиты на одно сообщение</h3>
      {field('modelRequests')}{field('toolCalls')}
      {field('contextTokens')}{field('taskTokens')}
      <small>Пусто — без ограничения. Перед следующим запросом проверяется примерный вход и сумма с предыдущими раундами. Ответ может превысить порог. Это не денежный лимит. Изображения и файлы в оценке могут сильно завышать расход.</small>
      <small>Для продолжения после вызова инструментов нужен ещё один запрос к модели. При лимите 1 инструменты агента не выполняются.</small>
    </section>
    <section className="pref-group">
      <h3>Оценка бюджета агента</h3>
      {field('rateRub')}{field('budgetRub')}
      <small>Одна ставка для всех моделей, входа и выхода без скидок. Для порога нужна ставка. Проверка перед каждым запросом, не гарантия максимального списания. Пусто — выключено.</small>
    </section>
    <section className="pref-group">
      <h3>История чатов</h3>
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
    </section>
    {error && <div role="alert">{error}</div>}
    <div className="limit-actions">
      <button type="button" disabled={busy} onClick={() => { setDraft(DEFAULT_LIMITS); setSharing(false); setComplete(false); setError(''); }}>Сбросить лимиты и настройки истории</button>
      <button type="submit" className="accent-button" disabled={busy}>Сохранить</button>
    </div>
  </form>;
}
