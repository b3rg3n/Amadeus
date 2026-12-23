import { useState } from 'react';
import type { CompatibleProfile } from '../../shared/compatible-provider';

export function PolzaSettings({ profile, disabled, setBusy, onSaved }: {
  profile: CompatibleProfile;
  disabled: boolean;
  setBusy: (busy: boolean) => void;
  onSaved: (profile: CompatibleProfile) => void;
}) {
  const [error, setError] = useState('');
  async function update(form: HTMLFormElement, key: string | null) {
    if (disabled) return;
    setBusy(true);
    setError('');
    try {
      onSaved(await window.amadeus.polzaProfile(key));
      form.reset();
    } catch {
      setError('Не удалось изменить ключ Polza.ai. Проверьте формат ключа.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="session-dialog-form" onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      void update(form, String(new FormData(form).get('key')).trim());
    }}>
      <h3>Polza.ai</h3>
      <fieldset className="compatible-fields" disabled={disabled}>
        <p role="status">{profile.temporaryKey ? 'Ключ хранится до закрытия приложения.' : profile.hasKey ? 'Ключ сохранён.' : 'Добавьте ключ Polza.ai.'}</p>
        <label>API-ключ<input required type="password" name="key" autoComplete="off" maxLength={4096} /></label>
        {error && <p role="alert">{error}</p>}
        <div className="appearance-actions">
          <button className="accent-button" type="submit">{profile.hasKey ? 'Заменить' : 'Сохранить и выбрать'}</button>
          {profile.hasKey && <button type="button" onClick={(event) => void update(event.currentTarget.form!, null)}>Удалить</button>}
        </div>
      </fieldset>
    </form>
  );
}
