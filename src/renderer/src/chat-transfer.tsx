import { useEffect, useState } from 'react';
import type { ChatTransfer } from '../../shared/account';

export function useTransfers(owner: string | undefined, refresh: () => void, checked?: number) {
  const [events, setEvents] = useState(new Map<string, ChatTransfer & { at: number }>());
  useEffect(() => {
    setEvents(new Map());
    if (!owner) return;
    let timer: number | undefined;
    const off = window.amadeus.onChatTransfer(event => {
      if (event.owner !== owner) return;
      const update = { ...event, at: Date.now() };
      setEvents(prev => new Map(prev).set(event.id, update));
      // Coalesce batch saves. A pull already has the server revision.
      if (event.direction === 'upload' && typeof event.progress !== 'number') {
        window.clearTimeout(timer);
        timer = window.setTimeout(refresh, 350);
      }
    });
    return () => { off(); window.clearTimeout(timer); };
  }, [owner, refresh]);
  useEffect(() => {
    if (checked) setEvents(prev => new Map([...prev].filter(([, e]) => e.progress !== 'done' || e.at >= checked)));
  }, [checked]);
  return (id: string) => {
    const event = events.get(id);
    return event?.owner === owner ? event : undefined;
  };
}

export function ChatIndicator({ event, waiting, download, error }: {
  event?: ChatTransfer; waiting?: boolean; download?: boolean; error?: string;
}) {
  const value = event?.progress;
  if (value === 'done') return null;
  const active = typeof value === 'number';
  const failed = !active && (value === 'error' || !!error);
  if (!active && !failed && !waiting && !download) return null;
  const label = failed ? error || 'Ошибка синхронизации' : !active ? download ? 'Нажми на чат для загрузки из облака' : 'В очереди на отправку'
    : event?.direction === 'pull' ? 'Загрузка из облака' : 'Отправка в облако';
  return <svg className={`chat-indicator ${failed ? 'failed' : active ? 'syncing' : ''}`}
    width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" role="img" aria-label={label}>
    <title>{label}</title>
    {failed ? <path d="M4 4L12 12M12 4L4 12" /> : !active ? download
      ? <path d="M8 2v8m-4-4 4 4 4-4M3 13h10" />
      : <><circle cx="8" cy="8" r="6" /><path d="M8 4v4l3 1.5" /></> : <>
      <circle cx="8" cy="8" r="6" opacity="0.32" />
      <circle cx="8" cy="8" r="6" pathLength="100" strokeDasharray="100" transform="rotate(-90 8 8)"
        strokeDashoffset={active ? 100 * (1 - value) : 92} />
    </>}
  </svg>;
}
