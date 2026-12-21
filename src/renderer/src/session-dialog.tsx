import type { Session } from '../../shared/workspace';
import { Dialog } from './dialog';

export function SessionDialog({ action, session, busy, error, onClose, onConfirm }: {
  action?: 'rename' | 'delete';
  session?: Session;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: (title: string) => Promise<boolean>;
}) {
  const open = Boolean(action && session);

  return (
    <Dialog id="session-dialog" labelledBy="session-dialog-title" open={open} onCancel={() => { if (!busy) onClose(); }}>
      {open && <form className="session-dialog-form" onSubmit={(event) => {
        event.preventDefault();
        const title = String(new FormData(event.currentTarget).get('title') ?? '').trim();
        if (busy || (action === 'rename' && !title)) return;
        void onConfirm(title).then((done) => { if (done) onClose(); });
      }}>
        <h2 id="session-dialog-title">{action === 'rename' ? 'Переименовать сессию' : 'Удалить сессию?'}</h2>
        {action === 'rename' ? (
          <label>Название<input name="title" required maxLength={120} defaultValue={session?.title} /></label>
        ) : <p>Сессия «{session?.title}» и её сообщения будут удалены. Файлы проекта останутся на месте.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="appearance-actions">
          <button type="button" disabled={busy} onClick={onClose}>Отмена</button>
          <button type="submit" className="accent-button" disabled={busy}>{action === 'rename' ? 'Сохранить' : 'Удалить'}</button>
        </div>
      </form>}
    </Dialog>
  );
}
