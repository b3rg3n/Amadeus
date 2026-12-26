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
  const retryDownload = phase === 'error' && !!version;
  const action = phase === 'available' || retryDownload ? 'download' : phase === 'ready' ? 'install' : 'check';
  const [problem, hint] = {
    network: ['Нет связи', 'Не удалось связаться с GitHub. Проверь подключение к интернету.'],
    missing: ['Нет файла', 'Файлы релиза пока недоступны на GitHub. Попробуй позже.'],
    integrity: ['Файл повреждён', 'Контрольная сумма не совпала. Установка заблокирована.'],
    space: ['Мало места', 'Освободи место на диске для загрузки обновления.'],
    access: ['Нет доступа', 'Проверь права на запись в папку обновлений.'],
    unknown: ['Сбой обновления', 'Не удалось обновить Amadeus. Попробуй ещё раз.'],
  }[state.reason ?? 'unknown'];
  const text = {
    idle: `${label} · Проверить`, checking: 'Проверяю обновления…', latest: `${label} · Актуальна`,
    available: `↓ Скачать ${version}`, downloading: progress == null ? 'Загрузка…' : `Загрузка · ${progress}%`,
    ready: `Установить ${version}…`, error: `${problem} · ${retryDownload ? 'Скачать снова' : 'Проверить'}`,
  }[phase];
  return <button type="button" className="update-button" data-highlight={action !== 'check' || undefined}
    title={phase === 'error' ? `${hint} ${retryDownload ? `Повторить загрузку ${version}` : 'Проверить обновления'}`
      : action === 'check' ? `${label} — проверить обновления на GitHub` : text}
    disabled={phase === 'checking' || phase === 'downloading'} aria-live="polite"
    onClick={() => { void window.amadeus.update(action).catch(() => set({ phase: 'error' })); }}>{text}</button>;
}
