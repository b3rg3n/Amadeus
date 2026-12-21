import { useState } from 'react';
import { saveCompatibleSchema, type CompatibleProfile } from '../../shared/compatible-provider';

export function CompatibleSettings({ profile, onSaved, onClose, busy, setBusy }: {
  profile?: CompatibleProfile;
  onSaved: (profile: CompatibleProfile) => void;
  onClose: () => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [useKey, setUseKey] = useState(profile?.useKey ?? true);
  const [error, setError] = useState('');

  return (
    <form className="session-dialog-form" onSubmit={async (event) => {
      event.preventDefault();
      if (busy) return;
      const form = new FormData(event.currentTarget);
      const key = useKey ? String(form.get('key')).trim() : '';
      const parsed = saveCompatibleSchema.safeParse({ name: form.get('name'), baseURL: form.get('baseURL'), useKey, key: key || undefined });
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
      } catch {
        setError('Не удалось сохранить профиль.');
      } finally {
        setBusy(false);
      }
    }}>
      <h2 id="compatible-title">OpenAI-совместимый API</h2>
      <label>Название<input name="name" required maxLength={80} defaultValue={profile?.name} disabled={busy} /></label>
      <label>Базовый URL<input name="baseURL" required maxLength={2048} defaultValue={profile?.baseURL} placeholder="http://127.0.0.1:11434/v1" disabled={busy} /></label>
      <label className="compatible-auth"><input type="checkbox" checked={useKey} disabled={busy} onChange={(event) => setUseKey(event.currentTarget.checked)} /> Использовать API-ключ</label>
      {useKey && <label>API-ключ<input type="password" name="key" autoComplete="off" maxLength={4096} disabled={busy} placeholder={profile?.hasKey ? 'Оставьте пустым, чтобы сохранить ключ' : undefined} /></label>}
      {profile?.temporaryKey && <p>Ключ хранится только до закрытия приложения.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="appearance-actions">
        <button type="button" disabled={busy} onClick={onClose}>Отмена</button>
        <button className="accent-button" type="submit" disabled={busy}>Сохранить</button>
      </div>
    </form>
  );
}
