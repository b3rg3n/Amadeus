import { useEffect, useState } from 'react';
import { Dialog } from './dialog';

export function CommitButton({ projectId, repo, picker }: { projectId: string; repo: string; picker: (busy:boolean)=>React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(false), 3000);
    return () => window.clearTimeout(timer);
  }, [done]);
  const [push, setPush] = useState(false);
  async function submit(title: string, withPush: boolean) {
    if (busy) return;
    if (!title.trim()) return setError('Введите название коммита.');
    setBusy(true);
    setPush(withPush);
    setError('');
    try {
      await window.amadeus.commitProject(projectId, repo, title, withPush);
      setOpen(false);
      setDone(true);
    } catch (e) {
      setError(String(e).replace(/^Error: Error invoking remote method 'git:commit': Error: /, ''));
    } finally { setBusy(false); }
  }
  return <>
    <button type="button" className="header-ghost-button" title="Создать Git-коммит с отправкой или без неё" onClick={() => { setOpen(true); setDone(false); setError(''); }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M3 12h6m6 0h6" />
      </svg>
      <span>{done ? (push ? 'Отправлено' : 'Готово') : 'Коммит'}</span>
    </button>
    <Dialog id="commit-dialog" labelledBy="commit-title" open={open} onCancel={() => { if (!busy) setOpen(false); }}>
      {open && <form className="session-dialog-form" onSubmit={event => {
        event.preventDefault();
        const button = (event.nativeEvent as SubmitEvent).submitter;
        void submit(String(new FormData(event.currentTarget).get('title') ?? ''), button?.getAttribute('value') === 'push');
      }}>
        <h2 id="commit-title">Создать коммит</h2>
        {picker(busy)}
        <label>Название<input name="title" required autoFocus maxLength={256} disabled={busy} /></label>
        <small>Все изменения на диске (git add .) и уже добавленные в индекс. Несохранённые правки не войдут. Enter — коммит без отправки.</small>
        {error && <p role="alert">{error}</p>}
        <div className="appearance-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" disabled={busy} onClick={() => setOpen(false)}>Отмена</button>
          <button type="submit" className="accent-button" disabled={busy}>{busy && !push ? 'Создание…' : 'Коммит'}</button>
          <button type="submit" value="push" disabled={!repo || busy}>{busy && push ? 'Выполнение…' : 'Коммит и Push'}</button>
        </div>
      </form>}
    </Dialog>
  </>;
}
