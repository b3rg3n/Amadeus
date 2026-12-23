import { ApiKeyRow } from './api-key-row';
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
    <form className="session-dialog-form" onSubmit={save}>
      <fieldset className="compatible-fields" disabled={disabled || busy || (!connection && !error)}>
        <ApiKeyRow name={PLUSVIBE_PROFILE.name} hasKey={!!connection && connection.keyStorage !== 'none'}
          inputRef={keyInput} maxLength={MAX_API_KEY_LENGTH}
          onRemove={() => void updateKey(() => window.amadeus.removePlusVibeKey(), 'Не удалось удалить ключ.')} />
      </fieldset>
      <p>Адрес API: <code>{PLUSVIBE_PROFILE.baseURL}</code></p>
      <p role="status">{connection ? storageLabels[connection.keyStorage] : !error && 'Проверяем состояние ключа…'}</p>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
