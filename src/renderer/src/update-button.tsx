import { useEffect, useState } from 'react';
import type { UpdateState } from '../../shared/amadeus';

export function UpdateButton({ label }: { label: string }) {
  const [state, set] = useState<UpdateState>({ phase: 'disabled' });
  useEffect(() => {
    let pending = true;
    const unsubscribe = window.amadeus.onUpdate(next => { pending = false; set(next); });
    void window.amadeus.update('status').then(next => { if (pending) set(next); }, () => {});
    return () => { pending = false; unsubscribe(); };
  }, []);
  const { phase, version, progress } = state;
  if (phase === 'disabled') return <small>{label}</small>;
  const action = phase === 'available' ? 'download' : phase === 'ready' ? 'install' : 'check';
  const text = {
    idle: `${label} · Проверить`, checking: 'Проверяю обновления…', latest: `${label} · Актуальна`,
    available: `↓ Скачать ${version}`, downloading: progress == null ? 'Загрузка…' : `Загрузка · ${progress}%`,
    ready: `Установить ${version}…`, error: 'Ошибка обновления · Повторить',
  }[phase];
  return <button type="button" className="update-button" data-highlight={action !== 'check' || undefined}
    title={action === 'check' ? `${label} — проверить обновления на GitHub` : text}
    disabled={phase === 'checking' || phase === 'downloading'} aria-live="polite"
    onClick={() => { void window.amadeus.update(action).catch(() => set({ phase: 'error' })); }}>{text}</button>;
}
