import { ApiKeyRow } from './api-key-row';
﻿import { useState } from 'react';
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
      <fieldset className="compatible-fields" disabled={disabled}>
        <ApiKeyRow name={profile.name} hasKey={profile.hasKey}
          onRemove={form => void update(form, null)} />
        <p>Адрес API: <code>{profile.baseURL}</code></p>
        <p role="status">{profile.temporaryKey ? 'Ключ хранится до закрытия приложения.' : profile.hasKey ? 'Ключ сохранён.' : 'Добавьте ключ Polza.ai.'}</p>
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </form>
  );
}
