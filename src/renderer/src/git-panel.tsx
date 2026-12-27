import { CommitButton } from './commit-button';
import { useEffect, useState } from 'react';
import { Dialog } from './dialog';
import './git-panel.css';

type Info = Awaited<ReturnType<typeof window.amadeus.gitInfo>>;
type Runs = Awaited<ReturnType<typeof window.amadeus.gitRuns>>;
const message = (e: unknown) => String(e).replace(/^Error: Error invoking remote method 'git:[^']+': Error: /, '');

function RunList({ id, repo, branch, revision }: { id: string; repo: string; branch: string; revision: number }) {
  const [runs, setRuns] = useState<Runs>();
  const [error, setError] = useState('');
  const [time, setTime] = useState('');
  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function poll() {
      try {
        const rows = await window.amadeus.gitRuns(id, repo, branch);
        if (stopped) return;
        setError('');
        setRuns(rows);
        setTime(new Date().toLocaleTimeString());
        timer = window.setTimeout(poll, 65000);
      } catch (e) { if (!stopped) setError(message(e)); }
    }
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [id, repo, branch, revision]);
  if (error) return <p role="alert">{error}</p>;
  if (!runs) return <small>Загрузка запусков…</small>;
  return <>
    <small>Проверено в {time} · автообновление раз в 65 с</small>
    {!runs.length && <p>Запусков для этой ветки нет.</p>}
    {runs.some(r => r.status === 'Возможно, зависло') && <small>Сервер не обновлял активный запуск больше 45 минут. Долгая задача может работать штатно.</small>}
    <div className="git-runs">
      {runs.map(r => <button key={r.id} type="button" title="Открыть в браузере" onClick={() => void window.amadeus.openMessageLink(r.url).catch(e => setError(message(e)))}>
        <span>{r.name} ↗<small>#{r.id} · {r.ref} · {r.sha} · {new Date(r.updated).toLocaleString()}</small></span>
        <strong data-state={r.status}>{r.status}</strong>
      </button>)}
    </div>
  </>;
}

export function GitPanel({ id, locked, commit }: { commit: boolean; id: string; locked: boolean }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<Info>();
  const [preview, setPreview] = useState('');
  const [all, setAll] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  const storageKey = `git.repository:${id}`;
  const [repo, select] = useState('');
  const [names, setNames] = useState<string[]>();
  const [scanError, setScanError] = useState('');
  useEffect(() => {
    let cancelled = false;
    void window.amadeus.repositories(id).then(list => {
      if (cancelled) return;
      const saved = localStorage.getItem(storageKey) || '';
      const next = list.includes(saved) ? saved : list[0] || '';
      setNames(list);
      setScanError('');
      if (repo !== next) { setInfo(undefined); setError(''); setPreview(''); setAll(true); select(next); }
    }).catch(e => { if (!cancelled) setScanError(message(e)); });
    return () => { cancelled = true; };
  }, [id, storageKey, revision, open, repo]);
  function picker(disabled: boolean) {
    if (scanError) return <p role="alert">{scanError}</p>;
    if (!names?.length) return <small>{names ? 'В проекте и дочерних папках нет Git-репозиториев.' : 'Поиск репозиториев…'}</small>;
    return <label className="git-line">Репозиторий
      <select value={repo} disabled={disabled} onChange={e => {
        localStorage.setItem(storageKey, e.target.value);
        setInfo(undefined); setError(''); setPreview(''); setAll(true); select(e.target.value);
      }}>{names.map(name => <option key={name} value={name}>{name === '.' ? 'Папка проекта' : name}</option>)}</select>
    </label>;
  }
  useEffect(() => {
    let stopped = false;
    if (!repo) return;
    void window.amadeus.gitInfo(id, repo).then(data => {
      if (!stopped) { setInfo(data); setError(''); }
    }, e => {
      if (!stopped) { setInfo(undefined); setError(message(e)); }
    });
    return () => { stopped = true; };
  }, [id, repo, open, revision]);
  const branch = info?.branches.includes(preview) ? preview : info?.current || info?.branches[0] || '';
  async function change() {
    setBusy(true);
    setError('');
    try {
      setInfo(await window.amadeus.gitSwitch(id, repo, branch));
      setPreview('');
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="header-ghost-button git-trigger" title={`Git · ${repo} · ${info?.current || 'Ветки и CI'}`} onClick={() => { setPreview(''); setOpen(true); }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="6" cy="5" r="3"/><circle cx="6" cy="19" r="3"/><circle cx="18" cy="5" r="3"/><path d="M6 8v8m12-8c0 6-12 3-12 8"/>
      </svg><span>{info?.current || 'Git'}</span>
    </button>
    <Dialog id="git-panel" labelledBy="git-heading" open={open} onCancel={() => !busy && setOpen(false)}>
      {open && <div className="session-dialog-form">
        <div className="git-line"><h2 id="git-heading">Ветки и CI</h2>
          <button disabled={busy} onClick={() => refresh(n => n + 1)}>Обновить</button>
          <button disabled={busy} onClick={() => setOpen(false)}>Закрыть</button>
        </div>
        {picker(busy)}
        {error && <p role="alert">{error}</p>}
        {info && <>
          <small>Рабочая ветка: {info.current || 'HEAD вне ветки'} · список из локального Git (без fetch)</small>
          {!!branch && <div className="git-line">
            <select aria-label="Ветка для просмотра CI" value={branch} disabled={busy} onChange={e => { setPreview(e.target.value); setAll(false); setError(''); }}>
              {info.branches.map(b => <option key={b} value={b}>{b}{info.local.includes(b) || b === info.current ? '' : ' (origin)'}</option>)}
            </select>
            {branch !== info.current && <button disabled={locked || busy} onClick={change}>{busy ? 'Переключение…' : 'Переключить проект'}</button>}
          </div>}
          {branch && branch !== info.current && <small>Просмотр CI не меняет файлы. Переключение обновит файлы проекта{!info.local.includes(branch) ? ' и создаст локальную ветку из origin' : ''}. {locked && 'Дождитесь завершения операции.'}</small>}
          {!info.repo ? <small>Для CI нужен origin на github.com или gitlab.com.</small> : <>
            <b>{info.repo.github ? 'GitHub Actions' : 'GitLab Pipelines'} · {info.repo.path}</b>
            <div className="git-line"><select aria-label="Фильтр CI" value={all ? 'all' : 'selected'} onChange={e => setAll(e.target.value === 'all')}>
              <option value="all">Все ветки и теги</option>
              {branch && <option value="selected">Только {branch}</option>}
            </select></div>
            <RunList repo={repo} key={`${repo}:${info.repo.path}:${all ? '' : branch}`} id={id} branch={all ? '' : branch} revision={revision} />
          </>}
        </>}
      </div>}
    </Dialog>
    {commit && <CommitButton projectId={id} repo={repo} picker={picker} />}
  </>;
}
