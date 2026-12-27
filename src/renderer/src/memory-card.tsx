import { useEffect, useState } from 'react';
import type { Suggestion } from '../../shared/account';

export function MemoryCards({ owner, sessionId }: { owner: string; sessionId?: string }) {
  const [items, setItems] = useState<Suggestion[]>([]);
  useEffect(() => window.amadeus.onSuggestion(item => {
    if (item.owner === owner) setItems(queue => [...queue, item].slice(-20));
  }), [owner]);
  const item = items.find(i => i.sessionId === sessionId);
  if (!item) return null;
  return <Card key={JSON.stringify(item)} item={item} close={() => setItems(queue => queue.filter(i => i !== item))} />;
}

function Card({ item, close }: { item: Suggestion; close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function remember() {
    setBusy(true);
    try {
      const result = await window.amadeus.account({ action: 'remember', ...item });
      if (result.remembered) close();
      else setError(result.message || 'Не удалось сохранить факт. Проверь аккаунт.');
    } catch { setError('Ошибка связи с приложением.'); }
    finally { setBusy(false); }
  }
  return <section className="composer-banner memory-card" aria-live="polite">
    <div className="composer-banner-text">
      <b>{item.previous === undefined ? 'Запомнить?' : 'Обновить память?'}</b> {item.key}:{' '}
      {item.previous !== undefined && <><s>{item.previous}</s> → </>}{item.value}
      {error && <p role="alert">{error}</p>}
    </div>
    <div className="composer-banner-actions">
      <button type="button" disabled={busy} onClick={() => void remember()}>Запомнить</button>
      <button type="button" disabled={busy} onClick={close}>Игнорировать</button>
    </div>
  </section>;
}
