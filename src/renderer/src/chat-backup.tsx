import { useState } from 'react';

export function ChatBackup({ disabled, reload }: { disabled: boolean; reload: () => unknown }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function run(action: 'export' | 'restore') {
    setBusy(true);
    setMessage('');
    try {
      const result = await window.amadeus.chatBackup(action);
      if (result?.reload) await reload();
      setMessage(result?.message ?? '');
    } catch { setMessage('Не удалось завершить операцию с копией.'); }
    finally { setBusy(false); }
  }
  return <fieldset className="pref-group backup-group" disabled={disabled || busy}>
    <legend>Копия локальных переписок</legend>
    <p>История чатов хранится на этом устройстве без шифрования.</p>
    <button type="button" onClick={() => void run('export')}>Сохранить в файл</button>{' '}
    <button type="button" onClick={() => void run('restore')}>Восстановить…</button>
    {message && <p role="status">{message}</p>}
  </fieldset>;
}
