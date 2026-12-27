import { useState } from 'react';
import type { ConnectionProfile } from '../../shared/connections';
import { saveCompatibleSchema } from '../../shared/compatible-provider';
import { ApiKeyRow } from './api-key-row';

const labels = {
  none: 'Ключ не сохранён.', encrypted: 'Ключ хранится на устройстве в зашифрованном виде.',
  memory: 'Ключ хранится только до закрытия приложения.', unavailable: 'Ключ недоступен. Его можно заменить или удалить.',
};

export function ConnectionSettings({ row, disabled, setBusy, onSaved }: {
  row: ConnectionProfile; disabled: boolean; setBusy: (busy: boolean) => void;
  onSaved: (profile: ConnectionProfile, removed: boolean) => Promise<void>;
}) {
  const [busy, pending] = useState(false);
  const [error, report] = useState('');
  const local = row.fields === 'local';
  const editable = row.fields !== 'key';
  const title = local ? 'LM Studio' : editable ? row.id ? row.name : '＋ Добавить OpenAI-совместимый API' : row.name;
  const hasKey = row.storage !== 'none';
  async function save(form: HTMLFormElement, remove = false, deleteProfile = false) {
    if (disabled || busy || row.unavailable) return;
    const data = new FormData(form);
    const key = remove ? null : String(data.get('key') ?? '').trim();
    const fields = editable ? { previousId: row.id, name: String(data.get('name')), baseURL: String(data.get('baseURL')) }
      : {};
    if (editable && !remove) {
      const parsed = saveCompatibleSchema.safeParse({ name: fields.name, baseURL: fields.baseURL,
        apiType: local ? 'lm-studio' : 'openai', useKey: hasKey || !!key, key: key || undefined });
      if (!parsed.success) return report(parsed.error.issues.find(i => i.path[0] === 'baseURL')?.message ?? 'Проверьте название и ключ.');
      if (hasKey && !key && (row.storage === 'unavailable' || parsed.data.baseURL !== row.baseURL)) return report('Введите ключ для этого адреса.');
    }
    pending(true);
    setBusy(true);
    report('');
    try {
      const next = await window.amadeus.saveConnection({ slot: row.slot, key, deleteProfile, ...fields });
      form.reset();
      await onSaved(next, remove);
    } catch (error) { report(String(error).includes('Адрес уже добавлен') ? 'Этот адрес уже добавлен. Измените существующее подключение.' : 'Не удалось изменить подключение. Проверьте настройки и ключ.'); }
    finally { pending(false); setBusy(false); }
  }
  return <details className="connection-editor">
    <summary>{title} · {row.unavailable ? 'Недоступно' : local ? row.baseURL : labels[row.storage]}</summary>
    <form className="session-dialog-form" onSubmit={event => { event.preventDefault(); void save(event.currentTarget); }}>
      <fieldset className="compatible-fields" disabled={disabled || busy || row.unavailable}>
        {editable && <>
          <label>Название<input name="name" required maxLength={80} defaultValue={row.id ? row.name : ''} placeholder={row.name} /></label>
          <label>Базовый URL<input name="baseURL" required maxLength={2048} defaultValue={row.baseURL} placeholder="https://api.example.com/v1" /></label>
        </>}
        {local ? <button type="submit">Сохранить LM Studio</button> :
          <ApiKeyRow name={title} optional={editable} busy={busy} hasKey={hasKey} onRemove={form => void save(form, true)} />}
        {row.fields === 'openai' && row.id && <button type="button" onClick={event => {
          if (window.confirm(`Удалить подключение «${row.name}» и его локальный ключ? Облачные копии останутся.`)) {
            void save(event.currentTarget.form!, true, true);
          }
        }}>Удалить подключение</button>}
        {editable ? <>
          <p>{local ? 'Появятся только загруженные чат-модели.' : 'Укажи адрес API без /chat/completions. Если списка моделей нет, введи ID вручную.'}</p>
          {hasKey && <p>Оставьте поле пустым, чтобы сохранить ключ для прежнего адреса.</p>}

        </> : <p>Адрес API: <code>{row.baseURL}</code></p>}
        {row.slot === 'zai-coding' && <p role="alert">Amadeus не входит в список поддерживаемых клиентов Coding Plan. Используйте только с разрешения Z.AI. Автоперехода на платный API нет.</p>}
        {row.slot === 'zai' && <p>Оплата по тарифам API, не из подписки Coding Plan.</p>}
        {(row.slot === 'zai' || row.slot === 'zai-coding') && <p>Список GLM встроенный. Доступ к модели и ключ проверяются при запросе.</p>}
        {row.unavailable ? <p role="alert">Не удалось прочитать настройки подключения.</p> : !local && <p role="status">{labels[row.storage]}</p>}
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </form>
  </details>;
}
