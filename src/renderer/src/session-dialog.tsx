import type { Session } from '../../shared/workspace';
import { Dialog } from './dialog';

export type CloudTitle = { owner: string; id: string; expectedTitle: string };

export function SessionDialog({ action, session, cloud, busy, error, onClose, onConfirm }: {
  cloud?: CloudTitle;
  action?: 'rename' | 'delete';
  session?: Session;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: (title: string, both: boolean) => Promise<boolean>;
}) {
  const open = Boolean(action && session);

  return (
    <Dialog id="session-dialog" labelledBy="session-dialog-title" open={open} onCancel={() => { if (!busy) onClose(); }}>
      {open && <form className="session-dialog-form" onSubmit={(event) => {
        event.preventDefault();
        const title = String(new FormData(event.currentTarget).get('title') ?? '').trim();
        if (busy || (action === 'rename' && !title)) return;
        void onConfirm(title, new FormData(event.currentTarget).has('both')).then((done) => { if (done) onClose(); });
      }}>
        <h2 id="session-dialog-title">{action === 'rename' ? 'Переименовать сессию' : 'Удалить сессию?'}</h2>
        {action === 'rename' ? (
          <><label>Название<input name="title" required maxLength={120} defaultValue={session?.title} /></label>
          {cloud ? <>
            <p>В аккаунте: {cloud.expectedTitle}</p>
            {cloud.expectedTitle !== session?.title && <button type="button" disabled={busy} onClick={event => {
              const field = event.currentTarget.form?.elements.namedItem('title');
              if (field instanceof HTMLInputElement) field.value = cloud.expectedTitle;
            }}>Подставить название из аккаунта</button>}
            <label><input type="checkbox" name="both" defaultChecked={cloud.expectedTitle === session?.title} /> Изменить также в аккаунте</label>
          </> : <p>Изменится только название на этом устройстве.</p>}</>
        ) : <p>Сессия «{session?.title}» и её сообщения будут удалены только с устройства. Облачная копия, если есть, останется в «Облачных чатах». Локальные вложения и журнал агента из неё не восстановятся.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="appearance-actions">
          <button type="button" disabled={busy} onClick={onClose}>Отмена</button>
          <button type="submit" className="accent-button" disabled={busy}>{action === 'rename' ? 'Сохранить' : 'Удалить'}</button>
        </div>
      </form>}
    </Dialog>
  );
}
