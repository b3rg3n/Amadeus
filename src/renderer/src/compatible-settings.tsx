import { useState } from 'react';
import { LM_STUDIO_BASE_URL, saveCompatibleSchema, type CompatibleProfile } from '../../shared/compatible-provider';

export function CompatibleSettings({ profile, onSaved, busy, disabled, setBusy }: {
  profile?: CompatibleProfile;
  onSaved: (profile: CompatibleProfile) => void;
  busy: boolean;
  disabled: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [apiType, setApiType] = useState(profile?.apiType ?? (profile ? 'openai' : 'lm-studio'));
  const [name, setName] = useState(profile?.name ?? 'LM Studio');
  const [baseURL, setBaseURL] = useState(profile?.baseURL ?? LM_STUDIO_BASE_URL);
  const [useKey, setUseKey] = useState(profile?.useKey ?? false);
  const [error, setError] = useState('');

  return (
    <form className="session-dialog-form" onSubmit={async (event) => {
      event.preventDefault();
      if (disabled) return;
      const formElement = event.currentTarget;
      const form = new FormData(formElement);
      const key = useKey ? String(form.get('key')).trim() : '';
      const parsed = saveCompatibleSchema.safeParse({ name, baseURL, apiType, useKey, key: key || undefined });
      if (!parsed.success) {
        setError(parsed.error.issues.find((issue) => issue.path[0] === 'baseURL')?.message ?? 'Проверьте имя профиля и формат ключа.');
        return;
      }
      if (useKey && !key && (!profile?.hasKey || profile.baseURL !== parsed.data.baseURL)) {
        setError('Введите ключ для этого адреса.');
        return;
      }
      setError('');
      setBusy(true);
      try {
        onSaved(await window.amadeus.saveCompatibleProfile(parsed.data));
        formElement.reset();
      } catch {
        setError('Не удалось сохранить профиль.');
      } finally {
        setBusy(false);
      }
    }}>
      <h3>LM Studio / Другой API</h3>
      <fieldset className="compatible-fields" disabled={disabled}>
      <legend className="visually-hidden">Параметры подключения</legend>
      <label>Тип подключения<select value={apiType} onChange={(event) => {
        const next = event.currentTarget.value === 'lm-studio' ? 'lm-studio' : 'openai';
        setApiType(next);
        setName(next === 'lm-studio' ? 'LM Studio' : profile?.apiType !== 'lm-studio' ? profile?.name ?? '' : '');
        setBaseURL(next === 'lm-studio' ? LM_STUDIO_BASE_URL : profile?.apiType !== 'lm-studio' ? profile?.baseURL ?? '' : '');
        setUseKey(next === 'openai');
        setError('');
      }}><option value="lm-studio">LM Studio</option><option value="openai">Другой OpenAI-совместимый API</option></select></label>
      <label>Название<input name="name" required maxLength={80} value={name} onChange={(event) => setName(event.currentTarget.value)} /></label>
      <label>Базовый URL<input name="baseURL" required maxLength={2048} value={baseURL} onChange={(event) => setBaseURL(event.currentTarget.value)} placeholder={LM_STUDIO_BASE_URL} /></label>
      {apiType === 'lm-studio' && <p>Запустите локальный сервер LM Studio. В списке появятся только загруженные чат-модели. Проверочные генерации не выполняются.</p>}
      <label className="compatible-auth"><input type="checkbox" checked={useKey} onChange={(event) => setUseKey(event.currentTarget.checked)} /> Использовать API-ключ</label>
      {useKey && <label>API-ключ<input type="password" name="key" autoComplete="off" maxLength={4096} placeholder={profile?.hasKey ? 'Оставьте пустым, чтобы сохранить ключ' : undefined} /></label>}
      {profile?.temporaryKey && <p>Ключ хранится только до закрытия приложения.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="appearance-actions">
        <button className="accent-button" type="submit">{busy ? 'Сохранение…' : 'Сохранить профиль'}</button>
      </div>
      </fieldset>
    </form>
  );
}
