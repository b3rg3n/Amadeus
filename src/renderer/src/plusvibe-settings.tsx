import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MAX_API_KEY_LENGTH, PLUSVIBE_PROFILE, type PlusVibeConnection } from '../../shared/plusvibe';

const storageLabels: Record<PlusVibeConnection['keyStorage'], string> = {
  none: 'Ключ не сохранён.',
  encrypted: 'Ключ сохранён в зашифрованном виде на этом устройстве.',
  memory: 'Шифрование недоступно. Ключ хранится только до закрытия приложения.',
  unavailable: 'Сохранённый ключ недоступен. Его можно заменить или удалить.',
};

interface PlusVibeSettingsProps {
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onKeyChange: () => void;
}

export function PlusVibeSettings({ disabled, onBusyChange, onKeyChange }: PlusVibeSettingsProps) {
  const [connection, setConnection] = useState<PlusVibeConnection>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const keyInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void window.amadeus.loadPlusVibeConnection().then(setConnection, () => {
      setError('Не удалось прочитать состояние ключа.');
    });
  }, []);

  async function updateKey(action: () => Promise<PlusVibeConnection>, errorMessage: string) {
    setBusy(true);
    onBusyChange(true);
    setError('');
    try {
      setConnection(await action());
      if (keyInput.current) keyInput.current.value = '';
      onKeyChange();
    } catch {
      setError(errorMessage);
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = keyInput.current?.value.trim();
    if (disabled || busy || !key) return;
    void updateKey(() => window.amadeus.savePlusVibeKey(key), 'Не удалось сохранить ключ. Проверьте введённое значение.');
  }

  return (
    <div className="plusvibe-settings">
      <h3>{PLUSVIBE_PROFILE.name}</h3>
      <p>Адрес API: <code>{PLUSVIBE_PROFILE.baseURL}</code></p>
      <p role="status">{connection ? storageLabels[connection.keyStorage] : !error && 'Проверяем состояние ключа…'}</p>
      <form onSubmit={save}>
        <fieldset disabled={disabled || busy || (!connection && !error)}>
          <legend className="visually-hidden">Ключ подключения</legend>
          <label htmlFor="plusvibe-api-key">API-ключ</label>
          <input
            ref={keyInput}
            id="plusvibe-api-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={MAX_API_KEY_LENGTH}
            required
          />
          <div className="appearance-actions">
            <button className="accent-button" type="submit">{connection?.profile.hasKey ? 'Заменить ключ' : 'Сохранить ключ'}</button>
            <button
              type="button"
              disabled={connection?.keyStorage === 'none'}
              onClick={() => void updateKey(() => window.amadeus.removePlusVibeKey(), 'Не удалось удалить ключ.')}
            >Удалить ключ</button>
          </div>
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
