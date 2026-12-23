import { ApiKeyRow } from './api-key-row';
import { useState } from 'react';
import { LM_STUDIO_BASE_URL, saveCompatibleSchema, type CompatibleProfile } from '../../shared/compatible-provider';

export function CompatibleSettings({ profile, onSaved, busy, disabled, setBusy }: {
  profile?: CompatibleProfile;
  onSaved: (profile: CompatibleProfile) => void;
  busy: boolean;
  disabled: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const local = profile?.apiType === 'lm-studio' ? profile : undefined;
  const [name, setName] = useState(local?.name ?? 'LM Studio');
  const [baseURL, setBaseURL] = useState(local?.baseURL ?? LM_STUDIO_BASE_URL);
  const [error, setError] = useState('');

  async function save(form: HTMLFormElement, remove = false) {
    if (disabled) return;
    const key = remove ? '' : String(new FormData(form).get('key')).trim();
    const useKey = !remove && Boolean(key || local?.useKey);
    const parsed = saveCompatibleSchema.safeParse({
      name: remove ? local?.name : name, baseURL: remove ? local?.baseURL : baseURL,
      apiType: 'lm-studio', useKey, key: key || undefined,
    });
    if (!parsed.success) {
      setError(parsed.error.issues.find((issue) => issue.path[0] === 'baseURL')?.message ?? 'Проверьте имя профиля и формат ключа.');
      return;
    }
    if (useKey && !key && (!local?.hasKey || local.baseURL !== parsed.data.baseURL)) {
      setError('Введите ключ для этого адреса.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      onSaved(await window.amadeus.saveCompatibleProfile(parsed.data));
      form.reset();
    } catch {
      setError('Не удалось сохранить профиль.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="session-dialog-form" onSubmit={event => {
      event.preventDefault();
      void save(event.currentTarget);
    }}>
      <fieldset className="compatible-fields" disabled={disabled}>
        <ApiKeyRow name="LM Studio" optional busy={busy} hasKey={!!local?.useKey}
          onRemove={form => void save(form, true)} />
        <label>Название<input name="name" required maxLength={80} value={name} onChange={(event) => setName(event.currentTarget.value)} /></label>
        <label>Базовый URL<input name="baseURL" required maxLength={2048} value={baseURL} onChange={(event) => setBaseURL(event.currentTarget.value)} placeholder={LM_STUDIO_BASE_URL} /></label>
        {profile && !local && <p role="alert">Сохранение заменит профиль «{profile.name}» и его ключ.</p>}
        <p>Запустите локальный сервер LM Studio. В списке появятся только загруженные чат-модели. Проверочные генерации не выполняются.</p>
        {local?.useKey && <p>Оставьте поле пустым, чтобы сохранить текущий ключ.</p>}
        {local?.temporaryKey && <p>Ключ хранится только до закрытия приложения.</p>}
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </form>
  );
}
